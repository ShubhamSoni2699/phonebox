using System.Net;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Threading.Channels;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using PhoneBox.Agent;
using Xunit;

namespace PhoneBox.Agent.Tests;

[Collection("Approval request expiry")] // Shares PhoneLastSeen with the other approval-card tests.
public sealed class ClaudeCodeBrainTests : IDisposable
{
    private readonly string _dir = Directory.CreateTempSubdirectory("phonebox-claude-test-").FullName;
    private readonly McpToken _token = new();
    private AssistantPaths Paths => new(Path.Combine(_dir, "work"), Path.Combine(_dir, "mcp.json"));
    private ConfigStore Config => new(Path.Combine(_dir, "config.json"));
    private static readonly Guid Conversation = Guid.NewGuid();
    private static readonly TimeSpan TestTimeout = TimeSpan.FromSeconds(5);

    public ClaudeCodeBrainTests() => File.WriteAllText(Config.Path, """{"assistant":{"enabled":true}}""");

    [Fact]
    public void ArgsMatchTheSpec()
    {
        const string rules = "You are PhoneBox, the voice assistant on the owner's desk phone. Your replies are spoken aloud: use one or two " +
            "short sentences in plain words, with no lists, markdown, code or links. Use the phonebox tools to act and to look " +
            "things up. Never say that an action ran unless a tool result says so. If a tool is denied, say so in one sentence " +
            "and stop. If the request is unclear, ask one short question. For coding or other long work, call start_ai_task and " +
            "say that it started.";
        string[] prefix = [
            "-p", "--input-format", "stream-json", "--output-format", "stream-json", "--include-partial-messages", "--verbose",
            "--strict-mcp-config", "--mcp-config", Paths.McpJson, "--tools", "", "--allowedTools", "mcp__phonebox__*",
            "--permission-prompt-tool", "mcp__phonebox__approve", "--permission-mode", "default",
            "--no-session-persistence", "--disable-slash-commands",
            // The owner's user settings stay out: their allow rules would run an owner server's tools with no approval
            "--setting-sources", "project,local", "--settings", """{"disableAllHooks":true}""",
            "--append-system-prompt", rules,
        ];

        Assert.Equal([.. prefix, "--effort", "low"], ClaudeCodeBrain.Args(new AssistantConfig(), Paths));
        Assert.Equal([.. prefix, "--model", "claude-haiku-5-5", "--effort", "low"],
            ClaudeCodeBrain.Args(new AssistantConfig { CliModel = "claude-haiku-5-5" }, Paths));
    }

    [Theory]
    [InlineData(AssistantFixtures.ResultErrorLine, "Not logged in · Please run /login")]
    [InlineData("""{"type":"result","is_error":true,"result":" Claude Code rejected the request. "}""", "Claude Code rejected the request")]
    public async Task ErrorResultIsNotReady(string line, string message)
    {
        await using var brain = Brain(_ => new FakeClaude(line));
        await brain.WarmAsync();
        Assert.Equal(new BrainStatus(true, "Claude Code 2.1.337 ready"), brain.Status);

        Assert.Equal(new BrainFailed("not-ready", message), Assert.Single(await Ask(brain)));
        Assert.Equal(new BrainStatus(false, message), brain.Status);
    }

    [Fact]
    public async Task ErrorStatusIsLimitedToTwoHundredCharacters()
    {
        string problem = new('x', 250);
        var line = JsonSerializer.Serialize(new { type = "result", is_error = true, result = problem + "." });
        await using var brain = Brain(_ => new FakeClaude(line));

        Assert.Equal(new BrainFailed("not-ready", problem[..200]), Assert.Single(await Ask(brain)));
        Assert.Equal(new BrainStatus(false, problem[..200]), brain.Status);
    }

    [Fact]
    public async Task OneProcessServesOneConversation()
    {
        var starts = new List<FakeClaude>();
        await using var brain = Brain(starts);
        await brain.WarmAsync();

        Assert.IsType<BrainDone>(Assert.Single(await Ask(brain)));
        Assert.IsType<BrainDone>(Assert.Single(await Ask(brain)));
        Assert.Equal(new[] { StreamJson.UserLine("synthetic request"), StreamJson.UserLine("synthetic request") },
            Assert.Single(starts).Writes);
    }

    [Fact]
    public async Task WarmUpRespectsSettingsChanges()
    {
        var starts = new List<FakeClaude>();
        var config = Config;
        Assert.Null(config.Save("{}"));
        await using var brain = Brain(starts, config: config);

        await brain.WarmAsync();
        Assert.Empty(starts);
        Assert.Null(config.Save("""{"assistant":{"enabled":true,"brain":"rules"}}"""));
        await brain.WarmAsync();
        Assert.Empty(starts);

        Assert.Null(config.Save("""{"assistant":{"enabled":true,"brain":"claude-code"}}"""));
        await brain.WarmAsync();

        Assert.Single(starts);
        Assert.True(brain.Status.Ready);
    }

    [Theory]
    [InlineData("""{"assistant":{"enabled":false}}""", true)]
    [InlineData("""{"assistant":{"enabled":true,"brain":"rules"}}""", true)]
    [InlineData("""{"assistant":{"enabled":false}}""", false)]
    public async Task OffSettingsCloseChildAndRejectAsk(string settings, bool warm)
    {
        var starts = new List<FakeClaude>();
        var config = Config;
        await using var brain = Brain(starts, config: config);
        Assert.IsType<BrainDone>(Assert.Single(await Ask(brain)));
        var first = Assert.Single(starts);

        Assert.Null(config.Save(settings));
        if (warm)
        {
            await brain.WarmAsync();
            Assert.True(first.Stopped.Task.IsCompletedSuccessfully);
        }

        Assert.Equal("not-ready", Assert.IsType<BrainFailed>(Assert.Single(await Ask(brain))).Code);
        Assert.Single(starts);
        Assert.Single(first.Writes);
        Assert.True(first.Stopped.Task.IsCompletedSuccessfully);

        Assert.Null(config.Save("""{"assistant":{"enabled":true}}"""));
        await brain.WarmAsync();
        Assert.Equal(2, starts.Count);
        Assert.Empty(starts[1].Writes);
        Assert.IsType<BrainDone>(Assert.Single(await Ask(brain)));
    }

    [Theory]
    [InlineData("claude-haiku-5-5", "low", true)]
    [InlineData("", "high", false)]
    public async Task ChangedLaunchOptionsRetireTheExistingChild(string model, string effort, bool warm)
    {
        var launches = new List<IReadOnlyList<string>>();
        var first = SuccessfulProcess();
        var config = Config;
        await using var brain = Brain(count => count == 0 ? first : SuccessfulProcess(), config: config, recordArgs: launches.Add);
        await Ask(brain);

        Assert.Null(config.Save(JsonSerializer.Serialize(new { assistant = new { enabled = true, cliModel = model, effort } })));
        if (warm)
        {
            await brain.WarmAsync();
            Assert.Equal(2, launches.Count);
        }
        Assert.IsType<BrainDone>(Assert.Single(await Ask(brain)));

        Assert.Equal(2, launches.Count);
        Assert.True(first.Stopped.Task.IsCompletedSuccessfully);
        string[] suffix = model.Length == 0 ? ["--effort", effort] : ["--model", model, "--effort", effort];
        Assert.Equal(suffix, launches[1].TakeLast(suffix.Length));
    }

    [Fact]
    public async Task DisableInvalidatesAnActiveTurnEvenWithAQueuedReenable()
    {
        var first = new FakeClaude(AssistantFixtures.TextDeltaLines[0]);
        var config = Config;
        await using var brain = Brain(count => count == 0 ? first : SuccessfulProcess(), config: config);
        await using var turn = brain.AskAsync("synthetic request", Conversation, CancellationToken.None).GetAsyncEnumerator();
        Assert.True(await turn.MoveNextAsync());

        Assert.Null(config.Save("{}"));
        var disabled = brain.WarmAsync();
        Assert.Null(config.Save("""{"assistant":{"enabled":true}}"""));
        var enabled = brain.WarmAsync();
        first.Reply(AssistantFixtures.ResultSuccessLine);

        try { await Assert.ThrowsAnyAsync<OperationCanceledException>(() => turn.MoveNextAsync().AsTask().WaitAsync(TestTimeout)); }
        finally { await turn.DisposeAsync(); }
        await Task.WhenAll(disabled, enabled).WaitAsync(TestTimeout);

        Assert.True(first.Stopped.Task.IsCompletedSuccessfully);
        Assert.IsType<BrainDone>(Assert.Single(await Ask(brain)));
    }

    [Fact]
    public async Task FailedReapPreventsReuseAndReplacementUntilRetried()
    {
        var first = SuccessfulProcess();
        var starts = 0;
        await using var brain = Brain(_ => starts++ == 0 ? first : SuccessfulProcess());
        await Ask(brain);
        first.ReapFailures = 2;

        Assert.IsType<BrainFailed>(Assert.Single(await Ask(brain, Guid.NewGuid())));
        Assert.IsType<BrainFailed>(Assert.Single(await Ask(brain)));
        Assert.False(first.HasExited);
        Assert.Single(first.Writes);
        Assert.Equal(1, starts);

        Assert.IsType<BrainDone>(Assert.Single(await Ask(brain)));
        Assert.True(first.Stopped.Task.IsCompletedSuccessfully);
        Assert.Equal(2, starts);
    }

    [Fact]
    public async Task AskRetriesAfterANotReadyResult()
    {
        await using var brain = Brain(count => count == 0 ? new FakeClaude(AssistantFixtures.ResultErrorLine) : SuccessfulProcess());
        Assert.IsType<BrainFailed>(Assert.Single(await Ask(brain)));
        Assert.False(brain.Status.Ready);

        Assert.IsType<BrainDone>(Assert.Single(await Ask(brain)));
        Assert.True(brain.Status.Ready);
    }

    [Fact]
    public async Task ANewConversationRestartsAUsedProcess()
    {
        var starts = new List<FakeClaude>();
        await using var brain = Brain(starts);

        await Ask(brain);
        await Ask(brain, Guid.NewGuid());

        Assert.Equal(2, starts.Count);
        Assert.True(starts[0].Stopped.Task.IsCompletedSuccessfully);
        Assert.False(starts[1].Stopped.Task.IsCompleted);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task IdleProcessIsReplacedAfterTheFollowUpTime(bool hasTurn)
    {
        var clock = new ManualClock();
        var old = SuccessfulProcess();
        var warmed = new TaskCompletionSource<FakeClaude>(TaskCreationOptions.RunContinuationsAsynchronously);
        await using var brain = Brain(count =>
        {
            if (count == 0) return old;
            var replacement = SuccessfulProcess();
            warmed.TrySetResult(replacement);
            return replacement;
        }, clock);
        if (hasTurn) await Ask(brain);
        else await brain.WarmAsync();

        var idleTime = TimeSpan.FromSeconds(Config.Get().Assistant.FollowUpSeconds);
        Assert.Equal(idleTime, clock.DueTime);
        clock.Advance(idleTime);
        await old.Stopped.Task.WaitAsync(TestTimeout);
        var next = await warmed.Task.WaitAsync(TestTimeout);
        await brain.WarmAsync();

        Assert.Empty(next.Writes);
        Assert.Equal(1, clock.TimerCount);
        Assert.IsType<BrainDone>(Assert.Single(await Ask(brain)));
        Assert.Single(next.Writes);
    }

    [Fact]
    public async Task CrashedProcessRestartsOnNextTurn()
    {
        var first = new FakeClaude();
        await using var brain = Brain(count => count == 0 ? first : SuccessfulProcess());

        var turn = Ask(brain);
        await first.Written.Task.WaitAsync(TestTimeout);
        first.Exit();

        Assert.Equal(new BrainFailed("crashed", "Claude Code stopped. Try again."), Assert.Single(await turn));
        Assert.True(first.Stopped.Task.IsCompletedSuccessfully);
        Assert.IsType<BrainDone>(Assert.Single(await Ask(brain)));
    }

    [Fact]
    public async Task CancelEndsTheTurn()
    {
        var first = new FakeClaude(AssistantFixtures.TextDeltaLines[0]);
        var next = SuccessfulProcess();
        var warmed = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        await using var brain = Brain(count =>
        {
            if (count == 0) return first;
            warmed.TrySetResult();
            return next;
        });
        using var stop = new CancellationTokenSource();
        await using var replies = brain.AskAsync("synthetic request", Conversation, stop.Token).GetAsyncEnumerator();
        Assert.True(await replies.MoveNextAsync());
        Assert.IsType<BrainText>(replies.Current);
        var pending = replies.MoveNextAsync().AsTask();

        await stop.CancelAsync();
        first.Reply(AssistantFixtures.ResultSuccessLine);

        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => pending.WaitAsync(TestTimeout));
        Assert.True(first.Stopped.Task.IsCompletedSuccessfully);
        await warmed.Task.WaitAsync(TestTimeout);
        Assert.Empty(next.Writes);
        Assert.IsType<BrainDone>(Assert.Single(await Ask(brain, Guid.NewGuid())));
        Assert.Single(next.Writes);
    }

    [Fact]
    public async Task CanceledTurnDoesNotWaitForWarmProbeAndShutdownPreventsLaunch()
    {
        var first = new FakeClaude();
        var warming = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var probe = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var locateCalls = 0;
        var starts = 0;

        async Task<ClaudeInstall?> Locate(CancellationToken ct)
        {
            if (++locateCalls > 1)
            {
                warming.TrySetResult();
                await probe.Task.WaitAsync(ct);
            }
            return new("claude", "2.1.337");
        }

        await using var brain = new ClaudeCodeBrain((_, _) =>
        {
            starts++;
            return first;
        }, Locate, Paths, Config, _token, TimeProvider.System, NullLogger<ClaudeCodeBrain>.Instance);
        using var ct = new CancellationTokenSource();
        var turn = Ask(brain, ct: ct.Token);
        await first.Written.Task.WaitAsync(TestTimeout);

        await ct.CancelAsync();
        await warming.Task.WaitAsync(TestTimeout);
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => turn.WaitAsync(TestTimeout));

        await brain.DisposeAsync().AsTask().WaitAsync(TestTimeout);
        probe.TrySetResult();
        Assert.Equal(1, starts);
    }

    [Fact]
    public async Task ShutdownCancelsReadAndDisposesTheChild()
    {
        var fake = new FakeClaude();
        var brain = Brain(count => count == 0 ? fake : throw new InvalidOperationException("Unexpected shutdown replacement."));
        var turn = Ask(brain);
        await fake.Written.Task.WaitAsync(TestTimeout);

        await brain.DisposeAsync().AsTask().WaitAsync(TestTimeout);

        Assert.True(fake.Stopped.Task.IsCompletedSuccessfully);
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => turn);
    }

    [Fact]
    public async Task MissingClaudeIsNotReady()
    {
        await using var brain = new ClaudeCodeBrain((_, _) => throw new InvalidOperationException("unexpected start"),
            _ => Task.FromResult<ClaudeInstall?>(null), Paths, Config, _token, TimeProvider.System, NullLogger<ClaudeCodeBrain>.Instance);

        await brain.WarmAsync();

        var expected = new BrainStatus(false, "Claude Code is not installed on this laptop");
        Assert.Equal(expected, brain.Status);
        Assert.Equal(new BrainFailed("not-ready", expected.Text), Assert.Single(await Ask(brain)));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task McpJsonIsPrivate(bool replace)
    {
        if (!OperatingSystem.IsLinux()) return;
        if (replace)
        {
            File.WriteAllText(Paths.McpJson, "{}");
            File.SetUnixFileMode(Paths.McpJson, UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.OtherRead);
        }

        FakeClaude Start(int _)
        {
            if (OperatingSystem.IsLinux())
                Assert.Equal(UnixFileMode.UserRead | UnixFileMode.UserWrite, File.GetUnixFileMode(Paths.McpJson));
            var server = JsonNode.Parse(File.ReadAllText(Paths.McpJson))!["mcpServers"]!["phonebox"]!;
            Assert.Equal("http", server["type"]!.GetValue<string>());
            Assert.Equal("http://127.0.0.1:18765/mcp/phonebox", server["url"]!.GetValue<string>());
            Assert.True($"Bearer {_token.Value}" == (string?)server["headers"]!["Authorization"]);
            return SuccessfulProcess();
        }
        await using var brain = Brain(Start, port: 18765);

        Assert.IsType<BrainDone>(Assert.Single(await Ask(brain)));
    }

    [Theory]
    [InlineData("PermissionRequest")]
    [InlineData("Stop")]
    public async Task HookFromTheAssistantFolderMakesNoCard(string hook) =>
        Assert.False(await HookMakesCard(hook, Paths.WorkDir + Path.DirectorySeparatorChar, Paths));

    [Theory]
    [InlineData("PermissionRequest", "development", false)]
    [InlineData("Stop", "development", false)]
    [InlineData("PermissionRequest", "unrelated", true)]
    [InlineData("Stop", "invalid-port", true)]
    [InlineData("PermissionRequest", "noncanonical-port", true)]
    [InlineData("Stop", "nested", true)]
    public async Task OnlyAppOwnedWorkDirectoriesSuppressHooks(string hook, string folder, bool makesCard)
    {
        var receiving = AssistantPaths.ForPort(8765);
        var development = AssistantPaths.ForPort(18765);
        var root = Path.GetDirectoryName(Path.GetDirectoryName(receiving.WorkDir))!;
        var cwd = folder switch
        {
            "development" => development.WorkDir,
            "unrelated" => Path.Combine(_dir, "assistant-18765", "work"),
            "invalid-port" => Path.Combine(root, "assistant-65536", "work"),
            "noncanonical-port" => Path.Combine(root, "assistant-018765", "work"),
            "nested" => Path.Combine(development.WorkDir, "project"),
            _ => throw new ArgumentOutOfRangeException(nameof(folder)),
        };

        Assert.Equal(makesCard, await HookMakesCard(hook, cwd, receiving));
    }

    private async Task<bool> HookMakesCard(string hook, string cwd, AssistantPaths receiving)
    {
        File.WriteAllText(Config.Path, """{"claude":{"phoneApprovals":true,"replyOnStop":true,"onlyWhenAway":false}}""");
        using var push = new PushStore(NullLogger<PushStore>.Instance, Path.Combine(_dir, "events.json"));
        var approvals = new ApprovalStore(push, NullLogger<ApprovalStore>.Instance);
        using var sessions = new SessionMonitor(NullLogger<SessionMonitor>.Instance);
        var oldSeen = Interlocked.Exchange(ref ApprovalStore.PhoneLastSeen, long.MaxValue);
        using var ct = new CancellationTokenSource(TestTimeout);
        try
        {
            var input = JsonSerializer.SerializeToElement(new
            {
                hook_event_name = hook,
                session_id = "assistant",
                cwd,
                tool_name = "Bash",
                tool_input = new { command = "test" },
            });
            var call = hook == "Stop"
                ? ClaudeHook.HandleStopAsync(input, Config, approvals, sessions, ct.Token, receiving)
                : ClaudeHook.HandleAsync(input, Config, approvals, sessions, ct.Token, receiving);

            var madeCard = approvals.Snapshot().Count > 0;
            await ct.CancelAsync();
            Assert.Null(await call);
            return madeCard;
        }
        finally
        {
            await ct.CancelAsync();
            Interlocked.Exchange(ref ApprovalStore.PhoneLastSeen, oldSeen);
        }
    }

    [Fact]
    public async Task DenyAnswerMatchesThePermissionPromptFixture()
    {
        var endpoint = new AssistantMcpEndpoint(new AssistantTools([]), new NoAssistantTurns(), _token, Config);
        var request = JsonNode.Parse("""
            {"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"approve","arguments":{"tool_name":"mcp__phonebox__other","input":{},"tool_use_id":"toolu_fixture"}}}
            """)!.AsObject();
        var reply = await endpoint.HandleAsync(request, CancellationToken.None);

        Assert.False(reply!["result"]!["isError"]!.GetValue<bool>());
        var content = Assert.Single(reply["result"]!["content"]!.AsArray())!;
        Assert.Equal("text", (string?)content["type"]);
        var answer = JsonNode.Parse(content["text"]!.GetValue<string>());
        Assert.True(JsonNode.DeepEquals(JsonNode.Parse("""
            {"behavior":"deny","message":"PhoneBox allows only its own tools."}
            """), answer));
    }

    [Fact]
    public void ChildAddsLoopbackToProxyExclusions()
    {
        var environment = new Dictionary<string, string?> { ["NO_PROXY"] = "example.test", ["HTTPS_PROXY"] = "https://proxy.test" };

        ClaudeProcess.ExcludeLoopbackFromProxy(environment);

        Assert.Equal("example.test,127.0.0.1", environment["NO_PROXY"]);
        Assert.Equal("example.test,127.0.0.1", environment["no_proxy"]);
        Assert.Equal("https://proxy.test", environment["HTTPS_PROXY"]);

        environment["no_proxy"] = "*";
        ClaudeProcess.ExcludeLoopbackFromProxy(environment);

        Assert.Equal("example.test,127.0.0.1", environment["NO_PROXY"]);
        Assert.Equal("*", environment["no_proxy"]);
    }

    [LiveClaudeFact]
    public async Task LiveClaudeAnswers()
    {
        var port = UsbLink.FreeLoopbackPort();
        var builder = WebApplication.CreateSlimBuilder();
        builder.Logging.ClearProviders();
        builder.WebHost.ConfigureKestrel(server => server.Listen(IPAddress.Loopback, port));
        builder.Services.AddSingleton(Config);
        builder.Services.AddSingleton(_token);
        var listed = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var probe = new AssistantTool("get_status", "Synthetic connection probe", JsonSerializer.SerializeToElement(new { type = "object" }),
            Tier.Auto, _ => Tier.Auto, (_, _) => "Probe", (_, _, _) => throw new InvalidOperationException("The probe is unavailable."),
            Available: () =>
            {
                listed.TrySetResult();
                return false;
            });
        builder.Services.AddSingleton(new AssistantTools([probe]));
        builder.Services.AddSingleton<IAssistantTurns, NoAssistantTurns>();
        builder.Services.AddSingleton<AssistantMcpEndpoint>();
        await using var app = builder.Build();
        AssistantMcpEndpoint.Map(app, port);
        await app.StartAsync();

        await using var brain = new ClaudeCodeBrain(Paths, Config, _token, TimeProvider.System, NullLogger<ClaudeCodeBrain>.Instance, port);
        using var ct = new CancellationTokenSource(TimeSpan.FromSeconds(15));
        await foreach (var item in brain.AskAsync("Reply with only the word OK", Conversation, ct.Token))
        {
            Assert.False(item is BrainFailed, "The live Claude turn failed.");
            if (item is BrainDone done)
            {
                Assert.True(done.Text.Contains("OK", StringComparison.Ordinal), "The live result did not contain the requested word.");
                await listed.Task.WaitAsync(ct.Token);
                return;
            }
        }
        Assert.Fail("The live Claude turn returned no result.");
    }

    public void Dispose() => Directory.Delete(_dir, recursive: true);

    private ClaudeCodeBrain Brain(List<FakeClaude> starts, TimeProvider? clock = null, ConfigStore? config = null) => Brain(_ =>
    {
        var fake = SuccessfulProcess();
        starts.Add(fake);
        return fake;
    }, clock, config: config);

    private ClaudeCodeBrain Brain(Func<int, FakeClaude> start, TimeProvider? clock = null, int port = 8765, ConfigStore? config = null,
        Action<IReadOnlyList<string>>? recordArgs = null)
    {
        var count = 0;
        return new ClaudeCodeBrain((args, cwd) =>
        {
            Assert.Equal(Paths.WorkDir, cwd);
            recordArgs?.Invoke(args);
            return start(count++);
        }, _ => Task.FromResult<ClaudeInstall?>(new("claude", "2.1.337")),
            Paths, config ?? Config, _token, clock ?? TimeProvider.System, NullLogger<ClaudeCodeBrain>.Instance, port);
    }

    private static FakeClaude SuccessfulProcess() => new(AssistantFixtures.ResultSuccessLine);

    private static async Task<List<BrainEvent>> Ask(ClaudeCodeBrain brain, Guid? conversation = null, CancellationToken ct = default)
    {
        var result = new List<BrainEvent>();
        await foreach (var item in brain.AskAsync("synthetic request", conversation ?? Conversation, ct))
            result.Add(item);
        return result;
    }

    private sealed class FakeClaude(params string[] result) : IClaudeProcess
    {
        private readonly Channel<string> _lines = Channel.CreateUnbounded<string>();
        public List<string> Writes { get; } = [];
        public TaskCompletionSource Written { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public TaskCompletionSource Stopped { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public bool HasExited { get; private set; }
        public int ReapFailures { get; set; }

        public Task WriteLineAsync(string line, CancellationToken ct)
        {
            ct.ThrowIfCancellationRequested();
            Writes.Add(line);
            foreach (var item in result) Reply(item);
            Written.TrySetResult();
            return Task.CompletedTask;
        }

        public void Reply(string line) => _lines.Writer.TryWrite(line);

        public void Exit()
        {
            HasExited = true;
            _lines.Writer.TryComplete();
        }

        public ValueTask DisposeAsync()
        {
            if (ReapFailures > 0)
            {
                ReapFailures--;
                throw new IOException("Synthetic reap failure.");
            }
            Exit();
            Stopped.TrySetResult();
            return ValueTask.CompletedTask;
        }

        public IAsyncEnumerable<string> ReadLinesAsync(CancellationToken ct) => _lines.Reader.ReadAllAsync(ct);
    }

    private sealed class ManualClock : TimeProvider
    {
        private ManualTimer? _timer;
        private long _ticks;
        public override long TimestampFrequency => TimeSpan.TicksPerSecond;
        public override long GetTimestamp() => _ticks;
        public TimeSpan DueTime { get; private set; }
        public int TimerCount { get; private set; }

        public override ITimer CreateTimer(TimerCallback callback, object? state, TimeSpan dueTime, TimeSpan period)
        {
            DueTime = dueTime;
            TimerCount++;
            return _timer = new ManualTimer(() => callback(state));
        }

        public void Advance(TimeSpan time)
        {
            _ticks += time.Ticks;
            _timer!.Fire();
        }

        private sealed class ManualTimer(Action callback) : ITimer
        {
            private Action? _fire = callback;
            public void Fire() => Interlocked.Exchange(ref _fire, null)?.Invoke();
            public bool Change(TimeSpan dueTime, TimeSpan period) => throw new NotSupportedException();
            public void Dispose() => Interlocked.Exchange(ref _fire, null);
            public ValueTask DisposeAsync()
            {
                Dispose();
                return ValueTask.CompletedTask;
            }
        }
    }

    private sealed class LiveClaudeFactAttribute : FactAttribute
    {
        public LiveClaudeFactAttribute()
        {
            if (Environment.GetEnvironmentVariable("PHONEBOX_LIVE_CLAUDE") != "1") Skip = "Requires PHONEBOX_LIVE_CLAUDE=1.";
        }
    }
}
