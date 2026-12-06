using System.Net;
using System.Runtime.CompilerServices;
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

/// <summary>
/// The owner's own MCP servers (the top-level "mcpServers" of Claude Code's ~/.claude.json): chosen in the settings,
/// copied into the brain's mcp.json, and every use of their tools decided by the approve prompt.
/// </summary>
[Collection("Approval request expiry")] // Shares PhoneLastSeen with the other approval-card tests.
public sealed class OwnerMcpServersTests : IDisposable
{
    // The same shape as Claude Code's file: other keys, and servers of a project that are not the owner's top-level ones
    private const string OwnerJson = """
        {"numStartups":3,
         "mcpServers":{
           "a":{"type":"stdio","command":"/opt/a/server","args":[],"env":{"A_TOKEN":"secret-a"}},
           "b":{"type":"http","url":"https://b.example/mcp","headers":{"Authorization":"Bearer secret-b"}},
           "phonebox":{"type":"http","url":"https://not-ours.example/mcp"}},
         "projects":{"/home/owner/x":{"mcpServers":{"c":{"type":"stdio","command":"c"}}}}}
        """;

    private readonly long _phone = Interlocked.Read(ref ApprovalStore.PhoneLastSeen);
    private readonly string _dir = Directory.CreateTempSubdirectory("pb-owner-mcp-").FullName;
    private readonly McpToken _token = new();
    private string OwnerPath => Path.Combine(_dir, "claude.json");
    private AssistantPaths Paths => new(Path.Combine(_dir, "work"), Path.Combine(_dir, "mcp.json"), OwnerPath);

    public OwnerMcpServersTests()
    {
        Interlocked.Exchange(ref ApprovalStore.PhoneLastSeen, long.MaxValue);
        File.WriteAllText(OwnerPath, OwnerJson);
    }

    public void Dispose()
    {
        Interlocked.Exchange(ref ApprovalStore.PhoneLastSeen, _phone);
        try { Directory.Delete(_dir, recursive: true); } catch (IOException) { }
    }

    private ConfigStore Config(object assistant)
    {
        var path = Path.Combine(_dir, "config.json");
        File.WriteAllText(path, JsonSerializer.Serialize(new { assistant }));
        return new ConfigStore(path) { OwnerMcpConfig = OwnerPath };
    }

    [Fact]
    public async Task OnlyChosenServersAreWritten()
    {
        var config = Config(new { enabled = true, mcpServers = new[] { "b" } });
        JsonObject? written = null;
        await using var brain = new ClaudeCodeBrain((_, _) =>
        {
            written = JsonNode.Parse(File.ReadAllText(Paths.McpJson))!["mcpServers"]!.AsObject();
            return new FakeClaude();
        }, _ => Task.FromResult<ClaudeInstall?>(new("claude", "2.1.337")), Paths, config, _token, TimeProvider.System,
            NullLogger<ClaudeCodeBrain>.Instance, 18766);

        await Ask(brain);

        Assert.NotNull(written);
        Assert.Equal(["phonebox", "b"], written!.Select(p => p.Key));
        Assert.Equal("http://127.0.0.1:18766/mcp/phonebox", (string?)written["phonebox"]!["url"]); // never the owner's "phonebox"
        Assert.True(JsonNode.DeepEquals(JsonNode.Parse("""{"type":"http","url":"https://b.example/mcp","headers":{"Authorization":"Bearer secret-b"}}"""), written["b"]));
    }

    [Fact]
    public async Task ChangedChoiceRestartsTheBrain()
    {
        var config = Config(new { enabled = true });
        var starts = new List<string[]>();
        await using var brain = new ClaudeCodeBrain((_, _) =>
        {
            starts.Add([.. JsonNode.Parse(File.ReadAllText(Paths.McpJson))!["mcpServers"]!.AsObject().Select(p => p.Key)]);
            return new FakeClaude();
        }, _ => Task.FromResult<ClaudeInstall?>(new("claude", "2.1.337")), Paths, config, _token, TimeProvider.System,
            NullLogger<ClaudeCodeBrain>.Instance, 18767);

        var conversation = Guid.NewGuid();
        await Ask(brain, conversation);
        await Task.Delay(20); // a new write time for the settings file
        File.WriteAllText(config.Path, JsonSerializer.Serialize(new { assistant = new { enabled = true, mcpServers = new[] { "a" } } }));
        await Ask(brain, conversation);

        Assert.Equal([["phonebox"], ["phonebox", "a"]], starts);
    }

    [Fact]
    public void UnknownChosenServerIsDropped()
    {
        var a = new AssistantConfig { McpServers = ["c", "b", "phonebox"], Tiers = new() { ["mcp:c"] = "auto", ["mcp:b"] = "confirm" } };
        a.Normalize(() => ["a", "b"]);
        Assert.Equal(["b"], a.McpServers);
        Assert.Equal(new Dictionary<string, string> { ["mcp:b"] = "confirm" }, a.Tiers);
    }

    [Fact]
    public void OwnerServerTiersAreKept()
    {
        var a = new AssistantConfig
        {
            McpServers = ["b"],
            Tiers = new() { ["mcp:b"] = "auto", ["mcp:a"] = "tap", ["nope"] = "auto" },
        };
        a.Normalize(() => ["a", "b"]);
        Assert.Equal(new Dictionary<string, string> { ["mcp:b"] = "auto" }, a.Tiers);
    }

    [Fact]
    public void NamesThatPhoneBoxToolsMatchAreLeftOut()
    {
        // Claude Code runs each tool named mcp__phonebox__* with no approval: the tools of "phonebox__x" or "phonebox.x"
        // would have such names. A name that differs from "phonebox" only in case stays out too.
        File.WriteAllText(OwnerPath, """{"mcpServers":{"PhoneBox":{},"phonebox__x":{},"phonebox.x":{},"phoneboxes":{},"a":{}}}""");
        Assert.Equal(["phoneboxes", "a"], OwnerMcpServers.Names(OwnerPath));

        var a = new AssistantConfig { McpServers = ["PhoneBox", "phonebox__x", "a"] };
        a.Normalize(() => ["PhoneBox", "phonebox__x", "a"]);
        Assert.Equal(["a"], a.McpServers);
    }

    [Fact]
    public void AnUnreadableOwnerFileKeepsTheChoice()
    {
        // Claude Code rewrites the file often: a read that fails must not lose the owner's choice
        var a = new AssistantConfig { McpServers = ["b"], Tiers = new() { ["mcp:b"] = "auto" } };
        a.Normalize(() => null);
        Assert.Equal(["b"], a.McpServers);
        Assert.Equal(new Dictionary<string, string> { ["mcp:b"] = "auto" }, a.Tiers);

        File.WriteAllText(OwnerPath, """{"mcpServers":{"b":""");
        Assert.Null(OwnerMcpServers.Names(OwnerPath));
        Assert.Null(OwnerMcpServers.Names(Path.Combine(_dir, "missing.json")));
    }

    [Fact]
    public void TheSettingsStoreChecksTheOwnerFile()
    {
        var config = Config(new { enabled = true, mcpServers = new[] { "b", "gone" }, tiers = new Dictionary<string, string> { ["mcp:gone"] = "auto" } });
        Assert.Equal(["b"], config.Get().Assistant.McpServers);
        Assert.Empty(config.Get().Assistant.Tiers);
    }

    [Fact]
    public async Task OwnerToolGoesThroughTheCard()
    {
        await using var turns = new Turns(this, new { enabled = true, mcpServers = new[] { "b" } });
        var allowed = turns.Approve("mcp__b__search", new { query = "lamp" });
        var card = await turns.Card();
        Assert.Equal("mcp__b__search", card.Tool);
        Assert.Equal("Use search on b", card.Detail);

        var all = turns.Push.Since(0).ToList();
        var spoken = all.FindIndex(e => e.Kind == "assistant" && e.Data!.Value.GetProperty("type").GetString() == "approval");
        Assert.InRange(spoken, 0, all.FindIndex(e => e.Kind == "approval") - 1);
        Assert.Equal("Tap Allow on the phone to use search on b.", all[spoken].Data!.Value.GetProperty("text").GetString());

        Assert.True(turns.Approvals.Decide(card.Id, "allow"));
        Assert.Equal("""{"behavior":"allow","updatedInput":{"query":"lamp"}}""", await allowed);

        var denied = turns.Approve("mcp__b__search", new { query = "lamp" });
        var second = await turns.Card(card.Id);
        Assert.True(turns.Approvals.Decide(second.Id, "deny"));
        Assert.Equal("""{"behavior":"deny","message":"The owner did not allow it."}""", await denied);
    }

    [Theory]
    [InlineData("auto", """{"behavior":"allow","updatedInput":{"query":"lamp"}}""")]
    [InlineData("off", """{"behavior":"deny","message":"The owner did not allow it."}""")]
    [InlineData("confirm", """{"behavior":"allow","updatedInput":{"query":"lamp"}}""")] // Review mode: the request was reviewed
    public async Task OwnerServerTierCanChange(string tier, string expected)
    {
        await using var turns = new Turns(this, new { enabled = true, mcpServers = new[] { "b" }, tiers = new Dictionary<string, string> { ["mcp:b"] = tier } });
        Assert.Equal(expected, await turns.Approve("mcp__b__search", new { query = "lamp" }));
        Assert.Empty(turns.Approvals.Snapshot());
        Assert.DoesNotContain(turns.Push.Since(0), e => e.Kind == "approval");
    }

    [Theory]
    [InlineData("Bash")]
    [InlineData("mcp__a__run")]       // a server of the owner that is not chosen
    [InlineData("mcp__c__run")]       // a server of a project, not of the owner
    [InlineData("mcp__phonebox__x")]  // PhoneBox's own tools never need this prompt
    public async Task BuiltInToolIsDenied(string tool)
    {
        await using var turns = new Turns(this, new { enabled = true, mcpServers = new[] { "b" }, tiers = new Dictionary<string, string> { ["mcp:b"] = "auto" } });
        Assert.Equal("""{"behavior":"deny","message":"PhoneBox allows only its own tools."}""", await turns.Approve(tool, new { }));
    }

    [Fact]
    public async Task NoTurnIsDenied()
    {
        await using var turns = new Turns(this, new { enabled = true, mcpServers = new[] { "b" }, tiers = new Dictionary<string, string> { ["mcp:b"] = "auto" } });
        var answer = await turns.Service.ApproveAsync("mcp__b__search", JsonSerializer.SerializeToElement(new { }), CancellationToken.None);
        Assert.Equal("""{"behavior":"deny","message":"The owner did not allow it."}""", answer);
    }

    [Fact]
    public async Task ServerListShowsNamesOnly()
    {
        var port = UsbLink.FreeLoopbackPort();
        var builder = WebApplication.CreateSlimBuilder();
        builder.Logging.ClearProviders();
        builder.WebHost.ConfigureKestrel(k => k.Listen(IPAddress.Loopback, port));
        builder.Services.AddSingleton(Paths);
        await using var app = builder.Build();
        AssistantApi.Map(app);
        await app.StartAsync();
        using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(10) };

        var body = await http.GetStringAsync($"http://127.0.0.1:{port}/api/settings/assistant/mcp-servers");

        Assert.Equal("""{"found":true,"servers":["a","b"]}""", body);
        foreach (var secret in new[] { "headers", "env", "url", "command", "secret", "phonebox" })
            Assert.DoesNotContain(secret, body, StringComparison.OrdinalIgnoreCase);
        await app.StopAsync();
    }

    private static async Task Ask(ClaudeCodeBrain brain, Guid? conversation = null)
    {
        await foreach (var item in brain.AskAsync("synthetic request", conversation ?? Guid.NewGuid(), CancellationToken.None))
            if (item is BrainFailed failed) Assert.Fail($"The brain failed: {failed.Code}: {failed.Text}");
    }

    /// <summary>A Claude Code child that ends each turn well.</summary>
    private sealed class FakeClaude : IClaudeProcess
    {
        private readonly Channel<string> _out = Channel.CreateUnbounded<string>();
        public bool HasExited { get; private set; }

        public Task WriteLineAsync(string line, CancellationToken ct)
        {
            _out.Writer.TryWrite(AssistantFixtures.ResultSuccessLine);
            return Task.CompletedTask;
        }

        public IAsyncEnumerable<string> ReadLinesAsync(CancellationToken ct) => _out.Reader.ReadAllAsync(ct);

        public ValueTask DisposeAsync()
        {
            _out.Writer.TryComplete();
            HasExited = true;
            return ValueTask.CompletedTask;
        }
    }

    /// <summary>An assistant whose brain asks the approve prompt once in each turn, as Claude Code does before an owner tool.</summary>
    private sealed class Turns : IAsyncDisposable
    {
        private readonly ApproveBrain _brain = new();
        public PushStore Push { get; }
        public ApprovalStore Approvals { get; }
        public AssistantService Service { get; }
        private readonly ConfigStore _config;

        public Turns(OwnerMcpServersTests test, object assistant)
        {
            Push = new PushStore(NullLogger<PushStore>.Instance, Path.Combine(test._dir, "events.json"));
            Approvals = new ApprovalStore(Push, NullLogger<ApprovalStore>.Instance);
            _config = test.Config(assistant);
            Service = new AssistantService(_config, Push, Approvals, new AssistantTools([]), _brain, TimeProvider.System,
                NullLogger<AssistantService>.Instance);
            _brain.Service = Service;
        }

        /// <summary>Starts a turn whose brain asks approve for the tool; gives approve's answer.</summary>
        public Task<string> Approve(string tool, object input)
        {
            var answer = new TaskCompletionSource<string>(TaskCreationOptions.RunContinuationsAsynchronously);
            _brain.Next = (tool, JsonSerializer.SerializeToElement(input), answer);
            Service.Start(Guid.NewGuid(), Guid.NewGuid(), TurnMode.Review, "please do it", new TurnScope(_config.Get(), new WidgetConfig()));
            return answer.Task.WaitAsync(TimeSpan.FromSeconds(10));
        }

        public async Task<Approval> Card(string? other = null)
        {
            var deadline = DateTime.UtcNow.AddSeconds(10);
            while (!Approvals.Snapshot().Any(a => a.Id != other))
            {
                if (DateTime.UtcNow > deadline) throw new TimeoutException("No approval card.");
                await Task.Delay(10);
            }
            return Approvals.Snapshot().Single(a => a.Id != other);
        }

        public ValueTask DisposeAsync()
        {
            Push.Dispose();
            return ValueTask.CompletedTask;
        }
    }

    private sealed class ApproveBrain : IAssistantBrain
    {
        public AssistantService? Service;
        public (string Tool, JsonElement Input, TaskCompletionSource<string> Answer) Next;
        public BrainStatus Status => new(true, "Claude Code 2.1.337 ready");

        public async IAsyncEnumerable<BrainEvent> AskAsync(string text, Guid conversation, [EnumeratorCancellation] CancellationToken ct)
        {
            var (tool, input, answer) = Next;
            var decision = await Service!.ApproveAsync(tool, input, ct);
            answer.TrySetResult(decision);
            yield return new BrainDone("Done.");
        }
    }
}
