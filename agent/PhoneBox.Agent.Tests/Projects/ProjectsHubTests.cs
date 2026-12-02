using Microsoft.Extensions.Logging.Abstractions;
using PhoneBox.Agent.Projects;
using Xunit;

namespace PhoneBox.Agent.Tests.Projects;

/// <summary>A clock the test moves by hand.</summary>
public sealed class ManualTime(DateTimeOffset start) : TimeProvider
{
    public DateTimeOffset Now { get; set; } = start;
    public override DateTimeOffset GetUtcNow() => Now;
    public void Advance(TimeSpan by) => Now += by;
}

/// <summary>A reader that answers from a script and counts its reads.</summary>
public sealed class FakeReader(string id = "fake", string widget = "clock") : IProjectReader
{
    public Queue<Func<object>> Script { get; } = new();
    public int Reads { get; private set; }
    public bool IsConfigured { get; set; } = true;
    public string Id { get; } = id;
    public IReadOnlySet<string> WidgetTypes { get; } = new HashSet<string> { widget };
    public (string? Url, string? Key, string? Selection) SnapshotKey(AgentConfig cfg) =>
        (cfg.Projects.TrackIt.Url, IsConfigured ? cfg.Projects.TrackIt.Key : null, null);
    public TimeSpan Interval(DateTimeOffset now) => TimeSpan.FromMinutes(1);
    public string? KeyEnds(AgentConfig cfg) => "2027-11-30";

    public Task<object> ReadAsync(AgentConfig cfg, CancellationToken ct)
    {
        Reads++;
        return Task.FromResult(Script.Count > 0 ? Script.Dequeue()() : new { n = Reads });
    }
}

public sealed class ProjectsHubTests : IDisposable
{
    private readonly string _path = Path.Combine(Path.GetTempPath(), "phonebox-hub-" + Guid.NewGuid().ToString("N") + ".json");
    private readonly ManualTime _time = new(new DateTimeOffset(2026, 12, 1, 5, 0, 0, TimeSpan.Zero));

    public void Dispose() => File.Delete(_path);

    private ProjectsHub Hub(FakeReader reader, bool pageEnabled = true)
    {
        File.WriteAllText(_path, $$$"""
            {"projects":{"trackIt":{"url":"https://example.test","key":"fixture"}},
             "pages":[{"id":"home","title":"Home","widgets":[]},
                      {"id":"p","title":"P","enabled":{{{(pageEnabled ? "true" : "false")}}},"widgets":[{"id":"w","type":"{{{reader.WidgetTypes.Single()}}}","x":0,"y":0,"w":4,"h":3}]}]}
            """);
        return new ProjectsHub(new ConfigStore(_path), [reader], _time, NullLogger<ProjectsHub>.Instance);
    }

    [Fact]
    public async Task NothingIsReadUntilAPhoneAsks()
    {
        var reader = new FakeReader();
        var hub = Hub(reader);
        for (var i = 0; i < 3; i++) { await hub.TickAsync(default); _time.Advance(TimeSpan.FromSeconds(1)); }
        Assert.Equal(0, reader.Reads);
    }

    [Fact]
    public async Task AskingReadsOnceThenServesTheCopy()
    {
        var reader = new FakeReader();
        var hub = Hub(reader);
        Assert.Equal("loading", hub.Get("fake")!.State);
        await hub.TickAsync(default);
        var s = hub.Get("fake")!;
        Assert.Equal("ok", s.State);
        Assert.NotNull(s.Data);
        Assert.Equal(_time.Now.ToUnixTimeMilliseconds(), s.At);
        Assert.Equal("2027-11-30", s.KeyEnds);
        _time.Advance(TimeSpan.FromSeconds(30));
        await hub.TickAsync(default);
        Assert.Equal(1, reader.Reads);
        _time.Advance(TimeSpan.FromSeconds(31));
        await hub.TickAsync(default);
        Assert.Equal(2, reader.Reads);
    }

    [Fact]
    public async Task StopsReadingNinetySecondsAfterTheLastAsk()
    {
        var reader = new FakeReader();
        var hub = Hub(reader);
        hub.Get("fake");
        await hub.TickAsync(default);
        _time.Advance(TimeSpan.FromSeconds(91));
        await hub.TickAsync(default);
        Assert.Equal(1, reader.Reads);
    }

    [Fact]
    public async Task DisabledPageMeansNoCalls()
    {
        var reader = new FakeReader();
        var hub = Hub(reader, pageEnabled: false);
        var s = hub.Get("fake")!;
        Assert.Equal("off", s.State);
        Assert.Null(s.Note);
        await hub.TickAsync(default);
        Assert.Equal(0, reader.Reads);
    }

    [Fact]
    public async Task WithoutAKeyItSaysWhereToAddOne()
    {
        var reader = new FakeReader { IsConfigured = false };
        var hub = Hub(reader);
        var s = hub.Get("fake")!;
        Assert.Equal("off", s.State);
        Assert.Equal("Add the key in Settings › Projects", s.Note);
        await hub.TickAsync(default);
        Assert.Equal(0, reader.Reads);
    }

    [Fact]
    public async Task StaleThenRecovers()
    {
        var reader = new FakeReader();
        reader.Script.Enqueue(() => new { v = 1 });
        reader.Script.Enqueue(() => throw new ProjectFailure("unreachable", "Fake is not answering"));
        reader.Script.Enqueue(() => new { v = 3 });
        var hub = Hub(reader);
        hub.Get("fake");
        await hub.TickAsync(default);
        var first = hub.Get("fake")!;
        _time.Advance(TimeSpan.FromMinutes(1));
        hub.Get("fake");
        await hub.TickAsync(default);
        var stale = hub.Get("fake")!;
        Assert.Equal("unreachable", stale.State);
        Assert.Equal("Fake is not answering", stale.Note);
        Assert.Same(first.Data, stale.Data);
        Assert.Equal(first.At, stale.At);
        _time.Advance(TimeSpan.FromSeconds(30));
        await hub.TickAsync(default);
        var back = hub.Get("fake")!;
        Assert.Equal("ok", back.State);
        Assert.Null(back.Note);
        Assert.Equal(_time.Now.ToUnixTimeMilliseconds(), back.At);
    }

    [Fact]
    public async Task RefusedBacksOffTenMinutes()
    {
        var reader = new FakeReader();
        reader.Script.Enqueue(() => throw new ProjectFailure("refused", "Fake refused the key"));
        var hub = Hub(reader);
        for (var t = 0; t < 600; t += 30)
        {
            hub.Get("fake");
            await hub.TickAsync(default);
            _time.Advance(TimeSpan.FromSeconds(30));
        }
        Assert.Equal(1, reader.Reads);
        Assert.Equal("refused", hub.Get("fake")!.State);
        await hub.TickAsync(default);
        Assert.Equal(2, reader.Reads);
    }

    [Fact]
    public async Task RateLimitHonoursRetryAfter()
    {
        var reader = new FakeReader();
        reader.Script.Enqueue(() => throw new ProjectFailure("limited", "Fake asked PhoneBox to slow down", TimeSpan.FromSeconds(120)));
        var hub = Hub(reader);
        hub.Get("fake");
        await hub.TickAsync(default);
        _time.Advance(TimeSpan.FromSeconds(119));
        hub.Get("fake");
        await hub.TickAsync(default);
        Assert.Equal(1, reader.Reads);
        _time.Advance(TimeSpan.FromSeconds(1));
        await hub.TickAsync(default);
        Assert.Equal(2, reader.Reads);
    }

    [Fact]
    public async Task UnrelatedSettingsChangePreservesRetryAfter()
    {
        var reader = new FakeReader();
        reader.Script.Enqueue(() => throw new ProjectFailure("limited", "Wait", TimeSpan.FromMinutes(2)));
        var hub = Hub(reader);
        hub.Get("fake");
        await hub.TickAsync(default);

        new ConfigStore(_path).Touch();
        _time.Advance(TimeSpan.FromSeconds(1));
        await hub.TickAsync(default);

        Assert.Equal(1, reader.Reads);
        Assert.Equal("limited", hub.Get("fake")!.State);
    }

    [Fact]
    public async Task ChangingConnectionDiscardsThePreviousSnapshot()
    {
        var reader = new FakeReader();
        var hub = Hub(reader);
        hub.Get("fake");
        await hub.TickAsync(default);
        Assert.Equal("ok", hub.Get("fake")!.State);

        var config = new ConfigStore(_path);
        var json = File.ReadAllText(_path).Replace("https://example.test", "https://other.test");
        Assert.Null(config.Save(json));

        var snapshot = hub.Get("fake")!;
        Assert.Equal("loading", snapshot.State);
        Assert.Null(snapshot.Data);
        await hub.TickAsync(default);
        Assert.Equal(2, reader.Reads);
    }

    [Fact]
    public async Task AnUnexpectedErrorIsUnreadableNotACrash()
    {
        var reader = new FakeReader();
        reader.Script.Enqueue(() => throw new KeyNotFoundException("xirrPercent"));
        var hub = Hub(reader);
        hub.Get("fake");
        await hub.TickAsync(default);
        var s = hub.Get("fake")!;
        Assert.Equal("unreadable", s.State);
        Assert.Null(s.Data);
        Assert.DoesNotContain("xirrPercent", s.Note);
    }

    [Fact]
    public void UnknownSourceIsNull() => Assert.Null(Hub(new FakeReader()).Get("nope"));
}
