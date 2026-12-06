using System.ComponentModel;
using System.Runtime.CompilerServices;
using System.Text.Json;

namespace PhoneBox.Agent;

/// <summary>Runs one voice turn at a time through the owned Claude Code child.</summary>
public sealed class ClaudeCodeBrain : IAssistantBrain, IAsyncDisposable
{
    internal const string VoiceRules =
        "You are PhoneBox, the voice assistant on the owner's desk phone. Your replies are spoken aloud: use one or two " +
        "short sentences in plain words, with no lists, markdown, code or links. Use the phonebox tools to act and to look " +
        "things up. Never say that an action ran unless a tool result says so. If a tool is denied, say so in one sentence " +
        "and stop. If the request is unclear, ask one short question. For coding or other long work, call start_ai_task and " +
        "say that it started.";

    private static readonly BrainFailed Crashed = new("crashed", "Claude Code stopped. Try again.");
    private static readonly BrainFailed StreamFailed = new("error", "Claude Code could not finish the request. Try again.");
    private readonly Func<string, IReadOnlyList<string>, string, IClaudeProcess> _start;
    private readonly Func<CancellationToken, Task<ClaudeInstall?>> _locate;
    private readonly AssistantPaths _paths;
    private readonly ConfigStore _config;
    private readonly McpToken _token;
    private readonly TimeProvider _clock;
    private readonly ILogger<ClaudeCodeBrain> _log;
    private readonly int _localPort;
    private readonly SemaphoreSlim _gate = new(1);
    private readonly CancellationTokenSource _shutdown = new();
    // A disabled save invalidates the previous interval even when a re-enable arrives before the process gate is free.
    private CancellationTokenSource _enabledInterval = new();
    private volatile BrainStatus _status = new(false, "Claude Code has not started");

    // The gate protects the child, the conversation and the idle timer. It is held for the entire stream read.
    private IClaudeProcess? _process;
    private CancellationToken _processInterval;
    private (string Model, string Effort, string Servers) _options; // a change starts a new child
    private bool _retiring;
    private Guid? _conversation;
    private CancellationTokenSource? _idle;
    private long _idleSince;
    private TimeSpan _idleTime;

    public ClaudeCodeBrain(Func<IReadOnlyList<string>, string, IClaudeProcess> start,
        Func<CancellationToken, Task<ClaudeInstall?>> locate, AssistantPaths paths, ConfigStore cfg, McpToken token,
        TimeProvider clock, ILogger<ClaudeCodeBrain> log, int localPort = 8765)
        : this((_, args, cwd) => start(args, cwd), locate, paths, cfg, token, clock, log, localPort) { }

    internal ClaudeCodeBrain(AssistantPaths paths, ConfigStore cfg, McpToken token, TimeProvider clock,
        ILogger<ClaudeCodeBrain> log, int localPort)
        : this(ClaudeProcess.Start, ClaudeProcess.LocateAsync, paths, cfg, token, clock, log, localPort) { }

    private ClaudeCodeBrain(Func<string, IReadOnlyList<string>, string, IClaudeProcess> start,
        Func<CancellationToken, Task<ClaudeInstall?>> locate, AssistantPaths paths, ConfigStore cfg, McpToken token,
        TimeProvider clock, ILogger<ClaudeCodeBrain> log, int localPort)
    {
        _start = start;
        _locate = locate;
        _paths = paths;
        _config = cfg;
        _token = token;
        _clock = clock;
        _log = log;
        _localPort = localPort;
    }

    public BrainStatus Status => _status;

    internal static IReadOnlyList<string> Args(AssistantConfig a, AssistantPaths p)
    {
        List<string> args = [
            "-p", "--input-format", "stream-json", "--output-format", "stream-json", "--include-partial-messages", "--verbose",
            "--strict-mcp-config", "--mcp-config", p.McpJson, "--tools", "", "--allowedTools", "mcp__phonebox__*",
            "--permission-prompt-tool", "mcp__phonebox__approve", "--permission-mode", "default",
            "--no-session-persistence", "--disable-slash-commands",
            // Not the owner's user settings: their allow rules (for example mcp__<server>__*) would run a chosen server's
            // tools with no approve call, so its tier would not apply. Only the work folder's settings load (it has none).
            "--setting-sources", "project,local", "--settings", """{"disableAllHooks":true}""",
            "--append-system-prompt", VoiceRules,
        ];
        if (a.CliModel.Length > 0) args.AddRange(["--model", a.CliModel]);
        args.AddRange(["--effort", a.Effort]);
        return args;
    }

    internal async Task WarmAsync(CancellationToken ct = default)
    {
        if (!UsesClaude(_config.Get().Assistant))
        {
            // The old source has no timer or wait handle. An in-flight turn may still link its token.
            var previous = Interlocked.Exchange(ref _enabledInterval, new CancellationTokenSource());
            await previous.CancelAsync();
        }

        // Settings saves notify in commit order. Child startup can run after the settings lock is released.
        await Task.Yield();
        using var linked = CancellationTokenSource.CreateLinkedTokenSource(ct, _shutdown.Token);
        await ReconcileWarmAsync(linked.Token, expireUnused: true);
    }

    private async Task ReconcileWarmAsync(CancellationToken ct, bool expireUnused)
    {
        try
        {
            await _gate.WaitAsync(ct);
            try { await KeepWarmAsync(ct, expireUnused); }
            finally { _gate.Release(); }
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { }
    }

    public async IAsyncEnumerable<BrainEvent> AskAsync(string text, Guid conversation, [EnumeratorCancellation] CancellationToken ct)
    {
        using var linked = CancellationTokenSource.CreateLinkedTokenSource(ct, _shutdown.Token);
        await _gate.WaitAsync(linked.Token);
        try
        {
            var interval = Volatile.Read(ref _enabledInterval).Token;
            var config = _config.Get().Assistant;
            using var request = CancellationTokenSource.CreateLinkedTokenSource(linked.Token, interval);
            var turn = request.Token;
            var process = await GetProcessAsync(config, interval, conversation, turn);
            if (process is null)
            {
                interval.ThrowIfCancellationRequested();
                turn.ThrowIfCancellationRequested();
                yield return new BrainFailed("not-ready", Status.Text);
                yield break;
            }
            DisarmIdle();

            var reusable = false;
            _conversation = conversation;
            try
            {
                interval.ThrowIfCancellationRequested();
                turn.ThrowIfCancellationRequested();
                if (await WriteAsync(process, text, turn) is { } writeFailure)
                {
                    interval.ThrowIfCancellationRequested();
                    turn.ThrowIfCancellationRequested();
                    yield return writeFailure;
                    yield break;
                }

                await using var lines = process.ReadLinesAsync(turn).GetAsyncEnumerator();
                while (true)
                {
                    var item = await NextAsync(process, lines);
                    if (item is BrainFailed { Code: "not-ready" } failure)
                    {
                        var problem = StreamJson.Problem(failure.Text.Replace(_token.Value, "[redacted]", StringComparison.OrdinalIgnoreCase));
                        item = failure with { Text = problem };
                    }

                    interval.ThrowIfCancellationRequested();
                    turn.ThrowIfCancellationRequested();
                    if (item is BrainFailed { Code: "not-ready" } notReady) _status = new(false, notReady.Text);
                    reusable = item is BrainDone;
                    yield return item;
                    if (item is BrainDone or BrainFailed) break;
                }
            }
            finally
            {
                // A canceled or abandoned read may still have frames buffered. Close the child before another turn can read.
                if (reusable && !interval.IsCancellationRequested && !turn.IsCancellationRequested && !process.HasExited)
                    ArmIdle(config);
                else if (await CloseProcessAsync() && ct.IsCancellationRequested && !_shutdown.IsCancellationRequested)
                    _ = ReconcileWarmAsync(_shutdown.Token, expireUnused: false);
            }
        }
        finally { _gate.Release(); }
    }

    private static bool UsesClaude(AssistantConfig config) => config is { Enabled: true, Brain: "claude-code" };

    private async Task KeepWarmAsync(CancellationToken ct, bool expireUnused)
    {
        var interval = Volatile.Read(ref _enabledInterval).Token;
        var config = _config.Get().Assistant;
        using var request = CancellationTokenSource.CreateLinkedTokenSource(ct, interval);
        try
        {
            var before = _process;
            var process = await GetProcessAsync(config, interval, null, request.Token);
            if (expireUnused && process is not null && process != before) ArmIdle(config);
        }
        catch (OperationCanceledException) when (interval.IsCancellationRequested || request.IsCancellationRequested) { }
    }

    private async Task<IClaudeProcess?> GetProcessAsync(AssistantConfig config, CancellationToken interval, Guid? conversation, CancellationToken ct)
    {
        var enabled = UsesClaude(config);
        if (_process is not null)
        {
            var oldConversation = conversation is { } next && _conversation is { } used && used != next;
            var idleExpired = conversation is not null && _idle is not null && _clock.GetElapsedTime(_idleSince) >= _idleTime;
            if ((!enabled || _retiring || _process.HasExited || _processInterval != interval ||
                    _options != Options(config) || oldConversation || idleExpired) && !await CloseProcessAsync())
                return null;
        }

        if (!enabled)
        {
            _status = new(false, "Claude Code is off in the settings");
            return null;
        }
        interval.ThrowIfCancellationRequested();
        ct.ThrowIfCancellationRequested();
        return _process ?? await StartAsync(config, interval, ct);
    }

    private async Task<IClaudeProcess?> StartAsync(AssistantConfig config, CancellationToken interval, CancellationToken ct)
    {
        try
        {
            ct.ThrowIfCancellationRequested();
            var install = await _locate(ct);
            ct.ThrowIfCancellationRequested();
            if (install is null)
            {
                _status = new(false, "Claude Code is not installed on this laptop");
                return null;
            }

            Directory.CreateDirectory(_paths.WorkDir);
            WriteMcpJson(config);
            interval.ThrowIfCancellationRequested();
            ct.ThrowIfCancellationRequested();
            _process = _start(install.Path, Args(config, _paths), _paths.WorkDir);
            _processInterval = interval;
            _options = Options(config);
            _status = new(true, $"Claude Code {install.Version} ready");
            return _process;
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or Win32Exception or TimeoutException)
        {
            _status = new(false, "Claude Code could not start");
            _log.LogWarning("Claude Code could not start");
            return null;
        }
    }

    private static (string, string, string) Options(AssistantConfig config) =>
        (config.CliModel, config.Effort, string.Join('\n', config.McpServers));

    /// <summary>
    /// PhoneBox's own server, then the owner's chosen servers as Claude Code's settings file has them (their entries can
    /// hold secrets: they go only into this file, which only the owner can read).
    /// </summary>
    private void WriteMcpJson(AssistantConfig config)
    {
        var servers = new System.Text.Json.Nodes.JsonObject
        {
            [OwnerMcpServers.Reserved] = JsonSerializer.SerializeToNode(new
            {
                type = "http",
                url = FormattableString.Invariant($"http://127.0.0.1:{_localPort}/mcp/phonebox"),
                headers = new { Authorization = $"Bearer {_token.Value}" },
            }),
        };
        if (config.McpServers.Count > 0 && OwnerMcpServers.Read(_paths.ClaudeJson) is { } owned)
            foreach (var (name, entry) in owned)
                if (config.McpServers.Contains(name)) servers[name] = System.Text.Json.Nodes.JsonNode.Parse(entry.GetRawText());
        Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(_paths.McpJson))!);
        using var file = AppPaths.CreatePrivate(_paths.McpJson);
        if (OperatingSystem.IsLinux() || OperatingSystem.IsMacOS())
            File.SetUnixFileMode(file.SafeFileHandle, UnixFileMode.UserRead | UnixFileMode.UserWrite);
        JsonSerializer.Serialize(file, new System.Text.Json.Nodes.JsonObject { ["mcpServers"] = servers });
    }

    private static async Task<BrainFailed?> WriteAsync(IClaudeProcess process, string text, CancellationToken ct)
    {
        try
        {
            await process.WriteLineAsync(StreamJson.UserLine(text), ct);
            return null;
        }
        catch (Exception ex) when (ex is IOException or InvalidOperationException)
        {
            return process.HasExited ? Crashed : StreamFailed;
        }
    }

    private static async Task<BrainEvent> NextAsync(IClaudeProcess process, IAsyncEnumerator<string> lines)
    {
        try
        {
            while (await lines.MoveNextAsync())
                if (StreamJson.Parse(lines.Current) is { } item) return item;
            return Crashed;
        }
        catch (Exception ex) when (ex is IOException or InvalidOperationException)
        {
            return process.HasExited ? Crashed : StreamFailed;
        }
    }

    private void ArmIdle(AssistantConfig config)
    {
        _idleSince = _clock.GetTimestamp();
        _idleTime = TimeSpan.FromSeconds(config.FollowUpSeconds);
        var idle = _idle = new CancellationTokenSource();
        _ = CloseWhenIdleAsync(idle, _idleTime);
    }

    private async Task CloseWhenIdleAsync(CancellationTokenSource idle, TimeSpan delay)
    {
        var ct = idle.Token;
        try
        {
            await Task.Delay(delay, _clock, ct);
            await _gate.WaitAsync(ct);
            try
            {
                // A timer whose turn was superseded cannot stop the new turn's child.
                if (_idle != idle) return;
                var alive = _process is { HasExited: false };
                if (await CloseProcessAsync() && alive)
                    await KeepWarmAsync(_shutdown.Token, expireUnused: false);
            }
            finally { _gate.Release(); }
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { }
    }

    private void DisarmIdle()
    {
        var idle = _idle;
        _idle = null;
        idle?.Cancel();
        idle?.Dispose();
    }

    private async ValueTask<bool> CloseProcessAsync()
    {
        DisarmIdle();
        _conversation = null;
        if (_process is null) return true;

        _retiring = true;
        try
        {
            await _process.DisposeAsync();
            if (!_process.HasExited) throw new IOException("Claude Code did not exit");
            _process = null;
            _retiring = false;
            return true;
        }
        catch (Exception ex) when (ex is IOException or InvalidOperationException or Win32Exception or OperationCanceledException or AggregateException)
        {
            _status = new(false, "Claude Code's previous process could not stop");
            _log.LogWarning("Claude Code cleanup could not be confirmed");
            return false;
        }
    }

    public async ValueTask DisposeAsync()
    {
        await _shutdown.CancelAsync();
        await _gate.WaitAsync();
        try { await CloseProcessAsync(); }
        finally { _gate.Release(); }
    }
}
