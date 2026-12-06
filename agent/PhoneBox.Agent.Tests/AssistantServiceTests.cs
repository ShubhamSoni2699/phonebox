using System.Collections.Concurrent;
using System.Runtime.CompilerServices;
using System.Text.Json;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using PhoneBox.Agent;
using Xunit;

namespace PhoneBox.Agent.Tests;

/// <summary>Turns of the voice assistant: rules, the brain, tiers, approval cards, limits and events.</summary>
[Collection("Approval request expiry")]
public sealed class AssistantServiceTests : IDisposable
{
    private readonly long _phone = Interlocked.Read(ref ApprovalStore.PhoneLastSeen);
    private readonly string _dir = Directory.CreateTempSubdirectory("pb-assistant-service-").FullName;
    private readonly ManualClock _clock = new();
    private readonly PushStore _push;
    private readonly ApprovalStore _approvals;
    private readonly ConfigStore _config;
    private readonly FakeBrain _brain = new();
    private readonly ConcurrentQueue<(string Tool, JsonElement Input)> _ran = new();
    private readonly CapturingLogger _log = new();
    private readonly AssistantService _service;

    public AssistantServiceTests()
    {
        Interlocked.Exchange(ref ApprovalStore.PhoneLastSeen, long.MaxValue);
        _push = new PushStore(NullLogger<PushStore>.Instance, Path.Combine(_dir, "events.json"));
        _approvals = new ApprovalStore(_push, NullLogger<ApprovalStore>.Instance, _clock);
        var path = Path.Combine(_dir, "config.json");
        File.WriteAllText(path, JsonSerializer.Serialize(new
        {
            assistant = new { enabled = true },
            shortcuts = new[] { new { id = "s1", label = "Terminal", type = "keys", keys = "Ctrl+Alt+T" } },
        }));
        _config = new ConfigStore(path);
        _service = new AssistantService(_config, _push, _approvals, new AssistantTools(Tools()), _brain, _clock, _log);
    }

    public void Dispose()
    {
        Interlocked.Exchange(ref ApprovalStore.PhoneLastSeen, _phone);
        _push.Dispose();
        try { Directory.Delete(_dir, recursive: true); } catch (IOException) { }
    }

    private IEnumerable<AssistantTool> Tools()
    {
        AssistantTool Tool(string name, Tier tier, string schema, string description) => new(name, "test " + name,
            JsonSerializer.Deserialize<JsonElement>(schema), tier, _ => Tier.Auto, (_, _) => description,
            (input, _, _) =>
            {
                _ran.Enqueue((name, input.Clone()));
                return Task.FromResult(new ToolResult(true, $"{name} ran."));
            });
        yield return Tool("set_volume", Tier.Auto,
            """{"type":"object","properties":{"level":{"type":"integer","minimum":0,"maximum":100}},"required":["level"],"additionalProperties":false}""",
            "Set the laptop volume");
        yield return Tool("media_control", Tier.Auto,
            """{"type":"object","properties":{"action":{"type":"string","enum":["playpause","next","prev"]}},"required":["action"],"additionalProperties":false}""",
            "Control media");
        yield return Tool("run_shortcut", Tier.Confirm,
            """{"type":"object","properties":{"name":{"type":"string","maxLength":100}},"required":["name"],"additionalProperties":false}""",
            "Run the shortcut Terminal");
        yield return Tool("open_door", Tier.Tap, """{"type":"object","additionalProperties":false}""", "Open the front door");
    }

    private TurnScope Scope() => new(_config.Get(), new WidgetConfig { Type = "pagebuttons" });

    private Guid Start(string text, TurnMode mode = TurnMode.Review, Guid? conversation = null)
    {
        var turn = Guid.NewGuid();
        _service.Start(turn, conversation ?? Guid.NewGuid(), mode, text, Scope());
        return turn;
    }

    private List<JsonElement> Events(Guid? turn = null) => _push.Since(0)
        .Where(e => e.Kind == "assistant" && e.Data is { } d &&
            (turn is null || (d.TryGetProperty("turn", out var t) && t.GetString() == turn.Value.ToString())))
        .Select(e => e.Data!.Value).ToList();

    private static string Type(JsonElement e) => e.GetProperty("type").GetString()!;

    private async Task<List<JsonElement>> Ended(Guid turn)
    {
        await Until(() => Events(turn).Any(e => Type(e) is "done" or "error"));
        return Events(turn);
    }

    private static async Task Until(Func<bool> condition)
    {
        var deadline = DateTime.UtcNow.AddSeconds(10);
        while (!condition())
        {
            if (DateTime.UtcNow > deadline) throw new TimeoutException("The condition did not become true.");
            await Task.Delay(10);
        }
    }

    private void SetTiers(object tiers) =>
        Assert.Null(_config.Save(JsonSerializer.Serialize(new { assistant = new { enabled = true, tiers } })));

    [Fact]
    public async Task RulePhraseRunsWithoutTheBrain()
    {
        var turn = Start("volume 30");
        var events = await Ended(turn);

        Assert.Equal(["action", "say", "done"], events.Select(Type));
        var (tool, input) = Assert.Single(_ran);
        Assert.Equal("set_volume", tool);
        Assert.Equal(30, input.GetProperty("level").GetInt32());
        Assert.Equal(0, _brain.Asks);
        Assert.True(events[0].GetProperty("ok").GetBoolean());
        Assert.Equal("set_volume", events[0].GetProperty("tool").GetString());
        Assert.Equal("set_volume ran.", events[1].GetProperty("text").GetString());
        Assert.True(events[1].GetProperty("final").GetBoolean());
        Assert.Null(_service.Current);
    }

    [Fact]
    public async Task BrainReplyBecomesSayEventsThenDone()
    {
        _brain.Reply = (_, _) => Items(new BrainText("Hel"), new BrainText("lo"), new BrainDone("Hello"));
        var turn = Start("say hello");
        var events = await Ended(turn);

        Assert.All(events, e => Assert.Equal(turn.ToString(), e.GetProperty("turn").GetString()));
        var says = events.Where(e => Type(e) == "say").ToList();
        Assert.Contains(says, e => !e.GetProperty("final").GetBoolean());
        var last = says[^1];
        Assert.True(last.GetProperty("final").GetBoolean());
        Assert.Equal("Hello", last.GetProperty("text").GetString());
        Assert.Equal("done", Type(events[^1]));
        Assert.Equal("say", Type(events[^2]));
    }

    [Fact]
    public async Task PartialTextIsSentAtMostOncePer250Milliseconds()
    {
        var more = new TaskCompletionSource();
        _brain.Reply = (_, ct) => Paced(more.Task, ct);
        var turn = Start("count");
        await Until(() => Events(turn).Count == 1);
        Assert.Equal("A", Events(turn)[0].GetProperty("text").GetString());

        _clock.Advance(TimeSpan.FromMilliseconds(250));
        more.SetResult();
        var events = await Ended(turn);
        var partial = events.Where(e => Type(e) == "say" && !e.GetProperty("final").GetBoolean())
            .Select(e => e.GetProperty("text").GetString()).ToList();
        Assert.Equal(["A", "ABC"], partial);

        static async IAsyncEnumerable<BrainEvent> Paced(Task more, [EnumeratorCancellation] CancellationToken ct)
        {
            yield return new BrainText("A");
            yield return new BrainText("B");
            await more.WaitAsync(ct);
            yield return new BrainText("C");
            yield return new BrainDone("ABC");
        }
    }

    [Fact]
    public async Task NewTurnCancelsTheRunningTurn()
    {
        var first = new TaskCompletionSource<CancellationToken>();
        var firstClosed = new TaskCompletionSource();
        _brain.Reply = (_, ct) => Late(ct);
        var turn1 = Start("what is the time");
        var token = await first.Task.WaitAsync(TimeSpan.FromSeconds(10));

        _brain.Reply = (_, _) => Items(new BrainDone("Second"));
        var turn2 = Start("what is the date");
        Assert.True(token.IsCancellationRequested);
        await Ended(turn2);
        await firstClosed.Task.WaitAsync(TimeSpan.FromSeconds(10));

        var all = Events();
        var firstOfTurn2 = all.FindIndex(e => e.GetProperty("turn").GetString() == turn2.ToString());
        Assert.DoesNotContain(all.Skip(firstOfTurn2), e => e.GetProperty("turn").GetString() == turn1.ToString());
        Assert.Empty(Events(turn1));

        async IAsyncEnumerable<BrainEvent> Late([EnumeratorCancellation] CancellationToken ct)
        {
            try
            {
                first.SetResult(ct);
                try { await Task.Delay(Timeout.Infinite, ct); } catch (OperationCanceledException) { }
                // A late reply of the cancelled turn must not reach the phone.
                yield return new BrainText("late");
                yield return new BrainDone("late");
            }
            finally { firstClosed.TrySetResult(); }
        }
    }

    [Fact]
    public async Task CancelEndsTheTurnWithoutMoreEvents()
    {
        var asked = new TaskCompletionSource<CancellationToken>();
        _brain.Reply = (_, ct) => Hang(asked, ct);
        var turn = Start("tell me a story");
        var token = await asked.Task.WaitAsync(TimeSpan.FromSeconds(10));

        Assert.True(_service.Cancel(turn));
        Assert.True(token.IsCancellationRequested);
        Assert.False(_service.Cancel(turn));
        Assert.False(_service.Cancel(Guid.NewGuid()));
        Assert.Null(_service.Current);
        await Task.Delay(100);
        Assert.Empty(Events(turn));
    }

    [Fact]
    public async Task HungBrainEndsAt45Seconds()
    {
        var asked = new TaskCompletionSource<CancellationToken>();
        _brain.Reply = (_, ct) => Hang(asked, ct);
        var turn = Start("think hard");
        await asked.Task.WaitAsync(TimeSpan.FromSeconds(10));

        _clock.Advance(TimeSpan.FromSeconds(44));
        await Task.Delay(50);
        Assert.Empty(Events(turn));
        _clock.Advance(TimeSpan.FromSeconds(1));
        var events = await Ended(turn);

        var error = Assert.Single(events);
        Assert.Equal("error", Type(error));
        Assert.Equal("timeout", error.GetProperty("code").GetString());
        Assert.Equal("That took too long.", error.GetProperty("text").GetString());
        Assert.Equal(TimeSpan.FromSeconds(45), AssistantService.TurnLimit);
    }

    [Fact]
    public async Task RulesWorkWhenTheBrainIsNotReady()
    {
        _brain.Status = new BrainStatus(false, "Claude Code is not installed on this laptop");
        var rule = Start("next track");
        Assert.Equal(["action", "say", "done"], (await Ended(rule)).Select(Type));
        Assert.Equal("next", Assert.Single(_ran).Input.GetProperty("action").GetString());

        var asked = Start("what is the weather");
        var error = Assert.Single(await Ended(asked));
        Assert.Equal("not-ready", error.GetProperty("code").GetString());
        Assert.Equal("Claude Code is not ready on the laptop: Claude Code is not installed on this laptop.",
            error.GetProperty("text").GetString());
    }

    [Fact]
    public async Task RulesBrainExplainsWhatItCanDo()
    {
        Assert.Null(_config.Save(JsonSerializer.Serialize(new { assistant = new { enabled = true, brain = "rules" } })));
        var events = await Ended(Start("what is the weather"));

        Assert.Equal(["say", "done"], events.Select(Type));
        Assert.Equal("I can do volume, tracks and shortcuts. The AI assistant is off in the settings.",
            events[0].GetProperty("text").GetString());
        Assert.Equal(0, _brain.Asks);
    }

    [Theory]
    [InlineData("crashed", "Claude Code stopped. Try again.", "Claude Code stopped. Try again.")]
    [InlineData("not-ready", "Not logged in", "Claude Code is not ready on the laptop: Not logged in.")]
    [InlineData("error", "Claude Code could not finish the request. Try again.", "Claude Code could not finish the request. Try again.")]
    public async Task BrainFailureBecomesAnErrorEvent(string code, string text, string expected)
    {
        _brain.Reply = (_, _) => Items(new BrainText("Partly"), new BrainFailed(code, text));
        var events = await Ended(Start("do something"));

        var error = events[^1];
        Assert.Equal("error", Type(error));
        Assert.Equal(code, error.GetProperty("code").GetString());
        Assert.Equal(expected, error.GetProperty("text").GetString());
        Assert.DoesNotContain(events, e => Type(e) == "done");
    }

    [Fact]
    public async Task BrainThatEndsWithoutAResultIsAnError()
    {
        _brain.Reply = (_, _) => Items(new BrainText("Half"));
        var events = await Ended(Start("do something"));

        Assert.Equal("error", Type(events[^1]));
        Assert.Equal("error", events[^1].GetProperty("code").GetString());
    }

    [Fact]
    public async Task ToolCallWithoutATurnIsRefused()
    {
        var result = await _service.RunToolAsync("set_volume", JsonSerializer.SerializeToElement(new { level = 30 }), CancellationToken.None);

        Assert.Equal(new ToolResult(false, "No request is active."), result);
        Assert.Empty(_ran);
    }

    [Fact]
    public async Task ToolCallOfAFinishedTurnIsRefused()
    {
        _brain.Reply = (_, _) => Items(new BrainDone("Done"));
        await Ended(Start("hello"));

        var result = await _service.RunToolAsync("set_volume", JsonSerializer.SerializeToElement(new { level = 30 }), CancellationToken.None);
        Assert.Equal("No request is active.", result.Text);
        Assert.Empty(_ran);
    }

    [Fact]
    public async Task OffToolIsRefused()
    {
        SetTiers(new { set_volume = "off" });
        var results = await RunThroughTheBrain("set_volume", new { level = 30 });

        Assert.Equal(new ToolResult(false, "That action is turned off in the settings."), results);
        Assert.Empty(_ran);
    }

    [Fact]
    public async Task InvalidInputIsRefused()
    {
        var result = await RunThroughTheBrain("set_volume", new { level = 140 });

        Assert.False(result.Ok);
        Assert.Equal("'level' must be at most 100.", result.Text);
        Assert.Empty(_ran);
    }

    [Fact]
    public async Task ConfirmToolRunsInReviewMode()
    {
        var result = await RunThroughTheBrain("run_shortcut", new { name = "Terminal" });

        Assert.Equal(new ToolResult(true, "run_shortcut ran."), result);
        Assert.Equal("run_shortcut", Assert.Single(_ran).Tool);
        Assert.Empty(_approvals.Snapshot());
        var action = Events().Single(e => Type(e) == "action");
        Assert.Equal("Run the shortcut Terminal", action.GetProperty("text").GetString());
        Assert.True(action.GetProperty("ok").GetBoolean());
    }

    private async Task<(Guid Id, JsonElement Event)> Asked()
    {
        await Until(() => Events().Any(e => Type(e) == "confirm"));
        var e = Events().Single(e => Type(e) == "confirm");
        return (Guid.Parse(e.GetProperty("id").GetString()!), e);
    }

    [Fact]
    public async Task DirectConfirmRunsAfterYes()
    {
        var pending = RunThroughTheBrain("run_shortcut", new { name = "Terminal" }, TurnMode.Direct);
        var (id, ask) = await Asked();

        Assert.Equal("Run the shortcut Terminal?", ask.GetProperty("text").GetString());
        Assert.Equal(20000, ask.GetProperty("timeoutMs").GetInt32());
        Assert.Empty(_ran);
        Assert.Empty(_approvals.Snapshot()); // a spoken question, not the card
        Assert.True(_service.Confirm(id, yes: true));
        Assert.Equal(new ToolResult(true, "run_shortcut ran."), await pending);
        Assert.Equal("run_shortcut", Assert.Single(_ran).Tool);
    }

    [Fact]
    public async Task DirectConfirmStopsAfterNo()
    {
        var pending = RunThroughTheBrain("run_shortcut", new { name = "Terminal" }, TurnMode.Direct);
        var (id, _) = await Asked();

        Assert.True(_service.Confirm(id, yes: false));
        Assert.Equal(new ToolResult(false, "Not done: you did not confirm."), await pending);
        Assert.Empty(_ran);
    }

    [Fact]
    public async Task DirectConfirmIsNoAfter20Seconds()
    {
        var pending = RunThroughTheBrain("run_shortcut", new { name = "Terminal" }, TurnMode.Direct);
        var (id, _) = await Asked();

        _clock.Advance(TimeSpan.FromSeconds(19));
        await Task.Delay(100);
        Assert.False(pending.IsCompleted);
        _clock.Advance(TimeSpan.FromSeconds(1));
        Assert.Equal(new ToolResult(false, "Not done: you did not confirm."), await pending);
        Assert.Empty(_ran);
        Assert.False(_service.Confirm(id, yes: true)); // too late: the id is gone
    }

    [Fact]
    public async Task ConfirmIdsAreSingleUse()
    {
        Assert.False(_service.Confirm(Guid.NewGuid(), yes: true));
        var pending = RunThroughTheBrain("run_shortcut", new { name = "Terminal" }, TurnMode.Direct);
        var (id, _) = await Asked();

        Assert.True(_service.Confirm(id, yes: true));
        Assert.False(_service.Confirm(id, yes: true));
        Assert.False(_service.Confirm(id, yes: false));
        Assert.True((await pending).Ok);
        Assert.Single(_ran);
    }

    [Fact]
    public async Task ReviewModeNeverAsks()
    {
        Assert.True((await RunThroughTheBrain("run_shortcut", new { name = "Terminal" })).Ok);
        Assert.True((await RunThroughTheBrain("set_volume", new { level = 30 }, TurnMode.Direct)).Ok); // Auto never asks
        Assert.DoesNotContain(Events(), e => Type(e) == "confirm");
        Assert.Equal(2, _ran.Count);
    }

    [Fact]
    public async Task CancelEndsTheConfirmWait()
    {
        var result = new TaskCompletionSource<ToolResult>(TaskCreationOptions.RunContinuationsAsynchronously);
        _brain.Reply = (_, ct) => CallTool(ct);
        var turn = Start("please do it", TurnMode.Direct);
        var (id, _) = await Asked();

        Assert.True(_service.Cancel(turn));
        Assert.Equal("The request ended before the action ran.", (await result.Task.WaitAsync(TimeSpan.FromSeconds(10))).Text);
        Assert.False(_service.Confirm(id, yes: true));
        Assert.Empty(_ran);

        async IAsyncEnumerable<BrainEvent> CallTool([EnumeratorCancellation] CancellationToken ct)
        {
            result.SetResult(await _service.RunToolAsync("run_shortcut", JsonSerializer.SerializeToElement(new { name = "Terminal" }), ct));
            yield break;
        }
    }

    [Fact]
    public async Task TapToolWaitsForTheCard()
    {
        var allowed = RunThroughTheBrain("open_door", new { });
        var card = await Card();
        Assert.Equal("PhoneBox assistant", card.Source);
        Assert.Equal("open_door", card.Tool);
        Assert.Equal("Open the front door", card.Detail);
        Assert.True(card.HighRisk);
        Assert.Equal(_clock.GetUtcNow().AddSeconds(45).ToUnixTimeMilliseconds(), card.ExpiresAt);

        var all = _push.Since(0).ToList();
        var approvalEvent = all.FindIndex(e => e.Kind == "assistant" && Type(e.Data!.Value) == "approval");
        var cardEvent = all.FindIndex(e => e.Kind == "approval");
        Assert.InRange(approvalEvent, 0, cardEvent - 1);
        var spoken = all[approvalEvent].Data!.Value;
        Assert.Equal(card.Id, spoken.GetProperty("id").GetString());
        Assert.Equal("Tap Allow on the phone to open the front door.", spoken.GetProperty("text").GetString());

        Assert.True(_approvals.Decide(card.Id, "allow"));
        Assert.True((await allowed).Ok);
        Assert.Single(_ran);

        var denied = RunThroughTheBrain("open_door", new { });
        var second = await Card(card.Id);
        Assert.True(_approvals.Decide(second.Id, "deny"));
        Assert.Equal(new ToolResult(false, "You did not allow it."), await denied);
        Assert.Single(_ran);
    }

    [Fact]
    public async Task ApprovePromptIsAlwaysDenied()
    {
        var answer = await _service.ApproveAsync("mcp__other__tool", JsonSerializer.SerializeToElement(new { }), CancellationToken.None);

        Assert.Equal("""{"behavior":"deny","message":"PhoneBox allows only its own tools."}""", answer);
    }

    [Fact]
    public async Task LogsHoldNoText()
    {
        _brain.Reply = (_, _) => Items(new BrainText("reply "), new BrainDone("reply 456"));
        await Ended(Start("secret phrase 123"));
        await RunThroughTheBrain("run_shortcut", new { name = "Terminal" });

        Assert.NotEmpty(_log.Messages);
        Assert.DoesNotContain(_log.Messages, m => m.Contains("secret phrase 123") || m.Contains("reply 456") || m.Contains("Terminal"));
    }

    private async Task<Approval> Card(string? other = null)
    {
        await Until(() => _approvals.Snapshot().Any(a => a.Id != other));
        return _approvals.Snapshot().Single(a => a.Id != other);
    }

    private async Task<ToolResult> RunThroughTheBrain(string tool, object input, TurnMode mode = TurnMode.Review)
    {
        var result = new TaskCompletionSource<ToolResult>(TaskCreationOptions.RunContinuationsAsynchronously);
        _brain.Reply = (_, ct) => CallTool(ct);
        var turn = Start("please do it", mode);
        var outcome = await result.Task.WaitAsync(TimeSpan.FromSeconds(10));
        await Ended(turn);
        return outcome;

        async IAsyncEnumerable<BrainEvent> CallTool([EnumeratorCancellation] CancellationToken ct)
        {
            var r = await _service.RunToolAsync(tool, JsonSerializer.SerializeToElement(input), ct);
            result.SetResult(r);
            yield return new BrainDone(r.Text);
        }
    }

    private static async IAsyncEnumerable<BrainEvent> Items(params BrainEvent[] items)
    {
        foreach (var item in items)
        {
            await Task.Yield();
            yield return item;
        }
    }

    private static async IAsyncEnumerable<BrainEvent> Hang(TaskCompletionSource<CancellationToken> asked,
        [EnumeratorCancellation] CancellationToken ct)
    {
        asked.TrySetResult(ct);
        await Task.Delay(Timeout.Infinite, ct);
        yield break;
    }

    private sealed class FakeBrain : IAssistantBrain
    {
        private int _asks;
        public int Asks => _asks;
        public BrainStatus Status { get; set; } = new(true, "Claude Code 2.1.337 ready");
        public Func<string, CancellationToken, IAsyncEnumerable<BrainEvent>> Reply { get; set; } =
            (_, _) => Items(new BrainDone("OK"));

        public IAsyncEnumerable<BrainEvent> AskAsync(string text, Guid conversation, CancellationToken ct)
        {
            Interlocked.Increment(ref _asks);
            // As the real brain: a brain that cannot start answers not-ready with its status text.
            return Status.Ready ? Reply(text, ct) : Items(new BrainFailed("not-ready", Status.Text));
        }
    }

    private sealed class CapturingLogger : ILogger<AssistantService>
    {
        public ConcurrentQueue<string> Messages { get; } = new();
        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;
        public bool IsEnabled(LogLevel logLevel) => true;
        public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception,
            Func<TState, Exception?, string> formatter) => Messages.Enqueue(formatter(state, exception) + " " + exception);
    }

    /// <summary>A clock that moves only when a test advances it; its timers fire when their time comes.</summary>
    private sealed class ManualClock : TimeProvider
    {
        private readonly object _lock = new();
        private readonly List<ManualTimer> _timers = [];
        private long _ticks = DateTimeOffset.FromUnixTimeMilliseconds(1_700_000_000_000).UtcTicks;

        public override DateTimeOffset GetUtcNow() { lock (_lock) return new DateTimeOffset(_ticks, TimeSpan.Zero); }
        public override long TimestampFrequency => TimeSpan.TicksPerSecond;
        public override long GetTimestamp() { lock (_lock) return _ticks; }

        public override ITimer CreateTimer(TimerCallback callback, object? state, TimeSpan dueTime, TimeSpan period)
        {
            var timer = new ManualTimer(this, () => callback(state));
            timer.Change(dueTime, period);
            return timer;
        }

        public void Advance(TimeSpan time)
        {
            List<ManualTimer> due;
            lock (_lock)
            {
                _ticks += time.Ticks;
                due = _timers.Where(t => t.Due <= _ticks).ToList();
                foreach (var t in due) _timers.Remove(t);
            }
            foreach (var t in due) t.Fire();
        }

        private sealed class ManualTimer(ManualClock clock, Action callback) : ITimer
        {
            public long Due;

            public void Fire() => callback();

            public bool Change(TimeSpan dueTime, TimeSpan period)
            {
                lock (clock._lock)
                {
                    clock._timers.Remove(this);
                    if (dueTime == Timeout.InfiniteTimeSpan) return true;
                    Due = clock._ticks + dueTime.Ticks;
                    clock._timers.Add(this);
                }
                return true;
            }

            public void Dispose() { lock (clock._lock) clock._timers.Remove(this); }

            public ValueTask DisposeAsync()
            {
                Dispose();
                return ValueTask.CompletedTask;
            }
        }
    }
}
