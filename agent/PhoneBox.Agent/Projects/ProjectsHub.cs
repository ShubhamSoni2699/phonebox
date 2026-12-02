namespace PhoneBox.Agent.Projects;

/// <summary>One project source: reads a service and turns its answer into the small view its widgets draw.</summary>
public interface IProjectReader
{
    /// <summary>trackit-stocks, trackit-cash, aidev, cadence, itsaplan, ha or invoice.</summary>
    string Id { get; }
    /// <summary>The widget types that show this source; it is read only while one is on an enabled page.</summary>
    IReadOnlySet<string> WidgetTypes { get; }
    /// <summary>The connection and selection whose display data and failure state the hub may reuse.</summary>
    (string? Url, string? Key, string? Selection) SnapshotKey(AgentConfig cfg);
    /// <summary>How often to read while a phone shows the source.</summary>
    TimeSpan Interval(DateTimeOffset now);
    /// <summary>The display view. Throws <see cref="ProjectFailure"/> when the service cannot be read.</summary>
    Task<object> ReadAsync(AgentConfig cfg, CancellationToken ct);
    /// <summary>The day the key stops working (yyyy-MM-dd), when known.</summary>
    string? KeyEnds(AgentConfig cfg);
}

/// <summary>What the phone gets for a source: its state, when <paramref name="Data"/> was last read (Unix ms), a short
/// note for anything but ok, and the last good view. A failure keeps the last good view, so a card shows it dimmed
/// with its time instead of going blank.</summary>
public sealed record ProjectSnapshot(string Id, string State, long? At, string? Note, string? KeyEnds, object? Data);

/// <summary>
/// Reads each project source only while a phone is looking at it: a widget of the source is on an enabled page, and
/// a phone asked for the source within the last 90 seconds (the panel asks while the page is on screen). The last good
/// view stays with its time; failures back off (30 s doubling to 10 min; a refused key waits 10 min; a rate limit
/// waits as long as the service asks).
/// </summary>
public sealed class ProjectsHub(ConfigStore config, IEnumerable<IProjectReader> readers, TimeProvider time, ILogger<ProjectsHub> log) : BackgroundService
{
    private static readonly TimeSpan Wanted = TimeSpan.FromSeconds(90);
    private static readonly TimeSpan FirstBackoff = TimeSpan.FromSeconds(30);
    private static readonly TimeSpan MaxBackoff = TimeSpan.FromMinutes(10);

    private sealed class Entry
    {
        public object? Data;
        public long? At;
        public string? Failure;
        public string? Note;
        public (string? Url, string? Key, string? Selection) SnapshotKey;
        public DateTimeOffset WantedUntil = DateTimeOffset.MinValue;
        public DateTimeOffset RetryAt = DateTimeOffset.MinValue;
        public DateTimeOffset? LastAttempt;
        public TimeSpan Backoff = TimeSpan.Zero;
        public Task? ActiveRead;
    }

    private readonly Dictionary<string, IProjectReader> _readers = readers.ToDictionary(r => r.Id);
    private readonly Dictionary<string, Entry> _entries = readers.ToDictionary(r => r.Id, _ => new Entry());
    private readonly Lock _lock = new();

    private static bool OnPage(AgentConfig cfg, IProjectReader r) => cfg.Widgets(enabledPagesOnly: true).Any(w => r.WidgetTypes.Contains(w.Type));

    private static bool UpdateSnapshotKey(Entry entry, IProjectReader reader, AgentConfig cfg)
    {
        var key = reader.SnapshotKey(cfg);
        if (entry.SnapshotKey != key)
        {
            entry.SnapshotKey = key;
            entry.Data = null;
            entry.At = null;
            entry.Failure = entry.Note = null;
            entry.LastAttempt = null;
            entry.RetryAt = DateTimeOffset.MinValue;
            entry.Backoff = TimeSpan.Zero;
        }
        return !string.IsNullOrEmpty(key.Url) && !string.IsNullOrEmpty(key.Key);
    }

    /// <summary>The source's snapshot for the phone (null for an unknown id). Asking marks the source wanted.</summary>
    public ProjectSnapshot? Get(string id)
    {
        if (!_readers.TryGetValue(id, out var reader)) return null;
        lock (_lock)
        {
            var cfg = config.Get();
            var e = _entries[id];
            if (!UpdateSnapshotKey(e, reader, cfg)) return new(id, "off", null, "Add the key in Settings › Projects", null, null);
            if (!OnPage(cfg, reader)) return new(id, "off", null, null, null, null);
            e.WantedUntil = time.GetUtcNow() + Wanted;
            var keyEnds = reader.KeyEnds(cfg);
            if (e.Failure is { } f) return new(id, f, e.At, e.Note, keyEnds, e.Data);
            return e.Data is null ? new(id, "loading", null, null, keyEnds, null) : new(id, "ok", e.At, null, keyEnds, e.Data);
        }
    }

    /// <summary>One pass: starts every due read and waits for those it started.</summary>
    internal Task TickAsync(CancellationToken ct)
    {
        var now = time.GetUtcNow();
        var started = new List<Task>();
        lock (_lock)
        {
            var cfg = config.Get();
            foreach (var (id, reader) in _readers)
            {
                var e = _entries[id];
                if (e.ActiveRead is { IsCompleted: false } || now >= e.WantedUntil) continue;
                if (!UpdateSnapshotKey(e, reader, cfg) || !OnPage(cfg, reader)) continue;
                if (now < e.RetryAt || (e.Failure is null && e.LastAttempt is { } last && now - last < reader.Interval(now))) continue;
                e.LastAttempt = now;
                e.ActiveRead = ReadOne(reader, e, cfg, ct);
                started.Add(e.ActiveRead);
            }
        }
        return Task.WhenAll(started);
    }

    private async Task ReadOne(IProjectReader reader, Entry e, AgentConfig cfg, CancellationToken ct)
    {
        var key = e.SnapshotKey;
        object? data = null;
        ProjectFailure? failure = null;
        try { data = await reader.ReadAsync(cfg, ct); }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { return; }
        catch (ProjectFailure f) { failure = f; }
        catch (Exception ex)
        {
            log.LogDebug("projects: {Source} answer not understood ({Type})", reader.Id, ex.GetType().Name);
            failure = new ProjectFailure("unreadable", "Can't read the answer");
        }
        var now = time.GetUtcNow();
        lock (_lock)
        {
            UpdateSnapshotKey(e, reader, config.Get());
            if (e.SnapshotKey != key) return;
            if (failure is null)
            {
                e.Data = data;
                e.At = now.ToUnixTimeMilliseconds();
                e.Failure = e.Note = null;
                e.Backoff = TimeSpan.Zero;
                e.RetryAt = DateTimeOffset.MinValue;
                return;
            }
            e.Failure = failure.State;
            e.Note = failure.Message;
            e.Backoff = e.Backoff == TimeSpan.Zero ? FirstBackoff : TimeSpan.FromTicks(Math.Min(e.Backoff.Ticks * 2, MaxBackoff.Ticks));
            e.RetryAt = now + failure.State switch
            {
                "refused" => MaxBackoff,
                "limited" => failure.RetryAfter is { } ra && ra > e.Backoff ? ra : e.Backoff,
                _ => e.Backoff,
            };
        }
    }

    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        try
        {
            while (!ct.IsCancellationRequested)
            {
                // A slow connection must not hold up the other readers' next tick.
                _ = TickAsync(ct);
                await Wake.Delay(TimeSpan.FromSeconds(1), ct);
            }
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { }
        finally
        {
            Task[] running;
            lock (_lock) running = _entries.Values.Select(e => e.ActiveRead).OfType<Task>().ToArray();
            await Task.WhenAll(running);
        }
    }
}
