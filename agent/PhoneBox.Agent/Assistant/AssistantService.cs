using System.Text;
using System.Text.Json;

namespace PhoneBox.Agent;

public enum TurnMode { Review, Direct }

/// <summary>
/// Runs one voice-assistant turn at a time: phrase rules first, else the brain. A new turn cancels the running one, and a
/// cancelled turn sends nothing more. Replies reach the phone as <c>assistant</c> stream events. Tool calls of the brain
/// arrive through the MCP endpoint (<see cref="IAssistantTurns"/>) and pass the risk tiers here.
/// Logs keep turn ids, tool names, tiers, outcomes and durations, never the transcript or the reply.
/// </summary>
public sealed class AssistantService(ConfigStore cfg, PushStore push, ApprovalStore approvals, AssistantTools tools,
    IAssistantBrain brain, TimeProvider clock, ILogger<AssistantService> log) : IAssistantTurns
{
    public static readonly TimeSpan TurnLimit = TimeSpan.FromSeconds(45);
    /// <summary>How long a spoken confirmation (Direct mode, Confirm tier) waits for yes or no.</summary>
    public static readonly TimeSpan ConfirmLimit = TimeSpan.FromSeconds(20);
    private static readonly TimeSpan PartialEvery = TimeSpan.FromMilliseconds(250);
    private const int RememberedTurns = 64;
    private const string Denied = """{"behavior":"deny","message":"PhoneBox allows only its own tools."}""";
    private const string NotAllowed = """{"behavior":"deny","message":"The owner did not allow it."}""";

    private sealed class Turn(Guid id, Guid conversation, TurnMode mode, TurnScope scope, long startedAtMs, CancellationTokenSource limit)
    {
        public Guid Id { get; } = id;
        public Guid Conversation { get; } = conversation;
        public TurnMode Mode { get; } = mode;
        public TurnScope Scope { get; } = scope;
        public long StartedAtMs { get; } = startedAtMs;
        /// <summary>Cancelled by a new turn, by Cancel, or when the agent stops: the turn then sends nothing more.</summary>
        public CancellationTokenSource Stop { get; } = new();
        /// <summary>Fires at <see cref="TurnLimit"/> after the start.</summary>
        public CancellationTokenSource Limit { get; } = limit;
        /// <summary>True while the brain answers this turn: only then may the brain's tool calls run.</summary>
        public bool InBrain;
        public Task Run = Task.CompletedTask;
    }

    private readonly object _lock = new();
    private readonly LinkedList<Guid> _seen = new();
    private Turn? _current;
    private Task _lastRun = Task.CompletedTask;
    private readonly Dictionary<Guid, TaskCompletionSource<bool>> _confirms = new(); // open spoken confirmations

    public Guid? Current { get { lock (_lock) return _current?.Id; } }

    /// <summary>Starts a turn and cancels the running one. A turn id that was used before is ignored (the phone may retry).</summary>
    public void Start(Guid turn, Guid conversation, TurnMode mode, string text, TurnScope scope)
    {
        Turn? previous;
        lock (_lock)
        {
            if (_seen.Contains(turn)) return;
            _seen.AddLast(turn);
            if (_seen.Count > RememberedTurns) _seen.RemoveFirst();

            previous = _current;
            var t = new Turn(turn, conversation, mode, scope, clock.GetUtcNow().ToUnixTimeMilliseconds(),
                new CancellationTokenSource(TurnLimit, clock));
            _current = t;
            // The brain serves one turn at a time; this turn's brain call waits until the previous turn has let go of it.
            var before = _lastRun;
            t.Run = _lastRun = Task.Run(() => RunAsync(t, text, before));
        }
        // Outside the lock: cancel callbacks may run inline, and the swap above already silenced the previous turn.
        previous?.Stop.Cancel();
        log.LogInformation("assistant turn {Turn} started ({Mode})", turn, mode);
    }

    /// <summary>Cancels the running turn with this id. False if it is not the running turn.</summary>
    public bool Cancel(Guid turn)
    {
        Turn? t;
        lock (_lock)
        {
            t = _current;
            if (t is null || t.Id != turn) return false;
            _current = null;
        }
        t.Stop.Cancel();
        log.LogInformation("assistant turn {Turn} cancelled", turn);
        return true;
    }

    /// <summary>The phone's yes or no to a spoken confirmation. False for an unknown id, or one already answered or expired.</summary>
    public bool Confirm(Guid confirmId, bool yes)
    {
        TaskCompletionSource<bool>? answer;
        lock (_lock)
            if (!_confirms.Remove(confirmId, out answer)) return false;
        answer.TrySetResult(yes);
        log.LogInformation("assistant confirmation {Confirm}: {Answer}", confirmId, yes ? "yes" : "no");
        return true;
    }

    public async Task<ToolResult> RunToolAsync(string name, JsonElement input, CancellationToken ct)
    {
        Turn? t;
        lock (_lock) t = _current is { InBrain: true } current && !current.Stop.IsCancellationRequested ? current : null;
        if (t is null) return new(false, "No request is active.");
        if (tools.Find(name) is not { } tool) return new(false, "That tool is unavailable.");
        if (AssistantTools.Validate(tool, input) is { } problem) return new(false, problem);
        using var linked = CancellationTokenSource.CreateLinkedTokenSource(ct, t.Stop.Token, t.Limit.Token);
        try { return await RunToolCoreAsync(t, tool, input, linked.Token); }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested)
        {
            // The turn ended (cancelled, replaced or over its limit) while the tool waited.
            return new(false, "The request ended before the action ran.");
        }
    }

    /// <summary>
    /// Claude Code's permission prompt (<c>--permission-prompt-tool</c>). PhoneBox's own tools never reach it
    /// (<c>--allowedTools</c> allows them). A tool <c>mcp__&lt;server&gt;__&lt;tool&gt;</c> of an owner server chosen in the
    /// settings, during a turn, follows the tier <c>mcp:&lt;server&gt;</c> (default Tap) as PhoneBox's tools do; every other
    /// tool is denied. The input goes back unchanged and is never logged.
    /// </summary>
    public async Task<string> ApproveAsync(string toolName, JsonElement input, CancellationToken ct)
    {
        var settings = cfg.Get().Assistant;
        // the longest name wins, so a server "a" never answers for the tools of a server "a__b"
        var server = settings.McpServers.Where(s => toolName.StartsWith(OwnerMcpServers.ToolPrefix(s), StringComparison.Ordinal))
            .MaxBy(s => OwnerMcpServers.ToolPrefix(s).Length);
        var tool = server is null ? "" : toolName[OwnerMcpServers.ToolPrefix(server).Length..];
        if (server is null || tool.Length == 0)
        {
            log.LogInformation("assistant approve {Tool}: not a chosen owner server", toolName);
            return Denied;
        }
        Turn? t;
        lock (_lock) t = _current is { InBrain: true } current && !current.Stop.IsCancellationRequested ? current : null;
        if (t is null) return NotAllowed;

        var tier = settings.Tiers.GetValueOrDefault("mcp:" + server) switch
        {
            "off" => Tier.Off,
            "auto" => Tier.Auto,
            "confirm" => Tier.Confirm,
            _ => Tier.Tap,
        };
        var description = $"Use {tool} on {server}";
        using var linked = CancellationTokenSource.CreateLinkedTokenSource(ct, t.Stop.Token, t.Limit.Token);
        bool allowed;
        try
        {
            allowed = tier switch
            {
                Tier.Off => false,
                Tier.Auto => true,
                // as for PhoneBox's tools: Direct mode asks for a spoken yes; Review mode already had the request reviewed
                Tier.Confirm => t.Mode != TurnMode.Direct || await AskConfirmAsync(t, description, linked.Token),
                _ => await AskTapAsync(t, toolName, description, linked.Token),
            };
        }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested) { allowed = false; }
        log.LogInformation("assistant tool {Tool} ({Tier}): {Outcome}", toolName, tier, allowed ? "allowed" : "not allowed");
        return allowed ? JsonSerializer.Serialize(new { behavior = "allow", updatedInput = input }) : NotAllowed;
    }

    private async Task RunAsync(Turn t, string text, Task previous)
    {
        var started = clock.GetTimestamp();
        var outcome = "done";
        using var linked = CancellationTokenSource.CreateLinkedTokenSource(t.Stop.Token, t.Limit.Token);
        var ct = linked.Token;
        try
        {
            var config = t.Scope.Config;
            if (AssistantRules.Match(text, config) is { } rule)
            {
                log.LogInformation("assistant turn {Turn}: phrase rule {Tool}", t.Id, rule.Tool);
                var result = tools.Find(rule.Tool) is { } tool
                    ? await RunToolCoreAsync(t, tool, rule.Input, ct)
                    : new ToolResult(false, "That tool is unavailable.");
                Say(t, result.Text, final: true);
                Emit(t, new { turn = t.Id, type = "done" });
                return;
            }

            if (config.Assistant.Brain == "rules")
            {
                Say(t, "I can do volume, tracks and shortcuts. The AI assistant is off in the settings.", final: true);
                Emit(t, new { turn = t.Id, type = "done" });
                return;
            }

            // The previous turn's brain call ends (and its child stops) before this turn may take tool calls.
            try { await previous.WaitAsync(ct); }
            catch (Exception ex) when (ex is not OperationCanceledException) { }
            lock (_lock) t.InBrain = true;
            outcome = await AskBrainAsync(t, text, ct);
        }
        catch (OperationCanceledException) when (t.Stop.IsCancellationRequested)
        {
            outcome = "cancelled";
        }
        catch (OperationCanceledException) when (t.Limit.IsCancellationRequested)
        {
            outcome = "timeout";
            Fail(t, "timeout", "That took too long.");
        }
        catch (Exception ex)
        {
            outcome = "failed";
            log.LogWarning("assistant turn {Turn} failed: {Error}", t.Id, ex.GetType().Name);
            Fail(t, "error", "Something went wrong on the laptop. Try again.");
        }
        finally
        {
            lock (_lock)
            {
                t.InBrain = false;
                if (_current == t) _current = null;
            }
            // Stops the limit timer. Not disposed: a late tool call of this turn may still read its token.
            t.Limit.TryReset();
            log.LogInformation("assistant turn {Turn} ended: {Outcome} in {Ms} ms", t.Id, outcome,
                (long)clock.GetElapsedTime(started).TotalMilliseconds);
        }
    }

    private async Task<string> AskBrainAsync(Turn t, string text, CancellationToken ct)
    {
        var reply = new StringBuilder();
        long? lastPartial = null;
        await foreach (var item in brain.AskAsync(text, t.Conversation, ct).WithCancellation(ct))
        {
            switch (item)
            {
                case BrainText delta:
                    reply.Append(delta.Delta);
                    if (lastPartial is null || clock.GetElapsedTime(lastPartial.Value) >= PartialEvery)
                    {
                        lastPartial = clock.GetTimestamp();
                        Say(t, reply.ToString(), final: false);
                    }
                    break;
                case BrainDone done:
                    Say(t, done.Text, final: true);
                    Emit(t, new { turn = t.Id, type = "done" });
                    return "done";
                case BrainFailed failed:
                    Fail(t, failed.Code, failed.Code == "not-ready" ? NotReady(failed.Text) : failed.Text);
                    return failed.Code;
            }
        }
        ct.ThrowIfCancellationRequested();
        Fail(t, "error", "Claude Code could not finish the request. Try again.");
        return "no-result";
    }

    private static string NotReady(string problem) =>
        $"Claude Code is not ready on the laptop: {problem.Trim().TrimEnd('.').TrimEnd()}.";

    private async Task<ToolResult> RunToolCoreAsync(Turn t, AssistantTool tool, JsonElement input, CancellationToken ct)
    {
        var tier = tools.TierFor(tool, input, cfg.Get().Assistant);
        if (tier == Tier.Off)
        {
            log.LogInformation("assistant tool {Tool} ({Tier}): off", tool.Name, tier);
            return new(false, "That action is turned off in the settings.");
        }

        var description = tool.Describe(input, t.Scope);
        // Direct mode asks for a spoken yes before a Confirm action; Review mode already had the request reviewed
        if (tier == Tier.Confirm && t.Mode == TurnMode.Direct && !await AskConfirmAsync(t, description, ct))
        {
            log.LogInformation("assistant tool {Tool} ({Tier}): not confirmed", tool.Name, tier);
            return new(false, "Not done: you did not confirm.");
        }
        if (tier == Tier.Tap && !await AskTapAsync(t, tool.Name, description, ct))
        {
            log.LogInformation("assistant tool {Tool} ({Tier}): not allowed", tool.Name, tier);
            return new(false, "You did not allow it.");
        }

        ToolResult result;
        try { result = await tool.Run(input, t.Scope, ct); }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            log.LogWarning("assistant tool {Tool} failed: {Error}", tool.Name, ex.GetType().Name);
            result = new(false, "That action failed on the laptop.");
        }
        log.LogInformation("assistant tool {Tool} ({Tier}): {Outcome}", tool.Name, tier, result.Ok ? "ok" : "failed");
        Emit(t, new { turn = t.Id, type = "action", tool = tool.Name, text = description, ok = result.Ok });
        return result;
    }

    /// <summary>
    /// The phone says "Tap Allow on the phone to …" (an approval event before the card), then shows a high-risk approval
    /// card until the turn's limit. True only for Allow.
    /// </summary>
    private async Task<bool> AskTapAsync(Turn t, string toolName, string description, CancellationToken ct)
    {
        var id = Guid.NewGuid().ToString("N");
        Emit(t, new { turn = t.Id, type = "approval", id, text = $"Tap Allow on the phone to {LowerFirst(description)}." });
        var card = new Approval(id, "PhoneBox assistant", "", "", "", toolName, description, null,
            clock.GetUtcNow().ToUnixTimeMilliseconds(), t.StartedAtMs + (long)TurnLimit.TotalMilliseconds, HighRisk: true);
        var decision = await approvals.AskAsync(card, ct);
        ct.ThrowIfCancellationRequested();
        return decision == "allow";
    }

    /// <summary>Asks the phone "description?" and waits up to <see cref="ConfirmLimit"/> for the answer; no answer is no.</summary>
    private async Task<bool> AskConfirmAsync(Turn t, string description, CancellationToken ct)
    {
        var id = Guid.NewGuid();
        var answer = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        // The limit starts before the question goes out, so it runs from the moment the phone can see it
        using var limit = new CancellationTokenSource(ConfirmLimit, clock);
        using var linked = CancellationTokenSource.CreateLinkedTokenSource(ct, limit.Token);
        lock (_lock) _confirms[id] = answer;
        try
        {
            Emit(t, new { turn = t.Id, type = "confirm", id, text = description + "?", timeoutMs = (int)ConfirmLimit.TotalMilliseconds });
            return await answer.Task.WaitAsync(linked.Token);
        }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested)
        {
            return false; // no answer in time
        }
        finally
        {
            lock (_lock) _confirms.Remove(id);
        }
    }

    private static string LowerFirst(string text) =>
        text.Length > 0 && char.IsUpper(text[0]) && (text.Length == 1 || !char.IsUpper(text[1]))
            ? char.ToLowerInvariant(text[0]) + text[1..] : text;

    private void Say(Turn t, string text, bool final) => Emit(t, new { turn = t.Id, type = "say", text, final });

    private void Fail(Turn t, string code, string text) => Emit(t, new { turn = t.Id, type = "error", code, text });

    /// <summary>Sends an event of the turn while it is the running turn. The lock orders it before the next turn's events.</summary>
    private void Emit(Turn t, object data)
    {
        lock (_lock)
        {
            if (_current != t || t.Stop.IsCancellationRequested) return;
            push.Emit("assistant", JsonSerializer.SerializeToElement(data));
        }
    }
}
