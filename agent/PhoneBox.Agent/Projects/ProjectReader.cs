using System.Globalization;
using System.Text.Json;

namespace PhoneBox.Agent.Projects;

public sealed record ProjectTest(bool Ok, string Note, IReadOnlyList<string>? Scopes = null, string? KeyEnds = null);

/// <summary>Owns the HTTP client and reader cache for one configured project connection.</summary>
public abstract class ProjectReader(TimeProvider time, string id, string name, string[] widgets, string[] routes,
    HttpMessageHandler? handler = null) : IProjectReader, IDisposable
{
    private ProjectClient? _client;
    private (string? Url, string? Key) _connection;

    public string Id { get; } = id;
    public IReadOnlySet<string> WidgetTypes { get; } = widgets.ToHashSet(StringComparer.Ordinal);
    protected TimeProvider Time { get; } = time;
    protected ProjectClient Client => _client!;
    protected abstract ProjectConnection Settings(AgentConfig cfg);
    protected virtual (string Name, string Value) Authorization(string key) => ("Authorization", $"Bearer {key}");
    protected virtual void ConnectionChanged() { }
    protected abstract Task<object> ReadViewAsync(AgentConfig cfg, CancellationToken ct);
    protected virtual Task<ProjectTest> ProbeAsync(ProjectClient client, CancellationToken ct) => Task.FromResult(new ProjectTest(false, "Test this connection in its own settings."));
    public abstract TimeSpan Interval(DateTimeOffset now);
    public virtual string? KeyEnds(AgentConfig cfg) => Settings(cfg).KeyEnds;

    protected virtual string? SelectionKey(AgentConfig cfg) => null;

    public (string? Url, string? Key, string? Selection) SnapshotKey(AgentConfig cfg)
    {
        var (url, key) = Connection(cfg);
        return (url, key, SelectionKey(cfg));
    }

    protected (string? Url, string? Key) Connection(AgentConfig cfg)
    {
        var settings = Settings(cfg);
        return (settings.Url, settings.Key);
    }

    private ProjectClient Connect(string url, string key)
    {
        var auth = Authorization(key);
        return new ProjectClient(name, url, new Dictionary<string, string> { [auth.Name] = auth.Value }, routes, handler);
    }

    public async Task<object> ReadAsync(AgentConfig cfg, CancellationToken ct)
    {
        var connection = Connection(cfg);
        if (connection.Url is null || connection.Key is null)
            throw new ProjectFailure("off", "Add the key in Settings › Projects");
        try
        {
            if (_client is null || _connection != connection)
            {
                var next = Connect(connection.Url, connection.Key);
                _client?.Dispose();
                _client = next;
                _connection = connection;
                ConnectionChanged();
            }
            return await ReadViewAsync(cfg, ct);
        }
        catch (Exception ex) when (InvalidAnswer(ex))
        {
            throw new ProjectFailure("unreadable", $"Can't read {name}'s answer");
        }
    }

    protected static async Task<JsonElement> ReadJsonAsync(ProjectClient client, string path, CancellationToken ct)
    {
        using var document = await client.GetJsonAsync(path, ct);
        return document.RootElement.Clone();
    }

    protected Task<JsonElement> ReadJsonAsync(string path, CancellationToken ct) => ReadJsonAsync(Client, path, ct);

    internal async Task<ProjectTest> TestAsync(ProjectConnection settings, CancellationToken ct)
    {
        if (settings.Url is not { Length: > 0 } url || settings.Key is not { Length: > 0 } key)
            return new(false, "Enter an address and key.");
        try
        {
            using var client = Connect(url, key);
            return await ProbeAsync(client, ct);
        }
        catch (ProjectFailure ex) { return new(false, ex.Message); }
        catch (ArgumentException) { return new(false, "Enter an HTTPS address, or HTTP to this computer."); }
        catch (Exception ex) when (InvalidAnswer(ex)) { return new(false, $"Can't read {name}'s answer"); }
    }

    private static bool InvalidAnswer(Exception ex) =>
        ex is JsonException or KeyNotFoundException or InvalidOperationException or FormatException or
            ArgumentException or OverflowException;

    public void Dispose() => _client?.Dispose();
}

internal static class ProjectJson
{
    private static readonly CultureInfo Invariant = CultureInfo.InvariantCulture;
    private static readonly TimeSpan IndiaOffset = TimeSpan.FromMinutes(330);

    internal static DateTimeOffset IndiaTime(DateTimeOffset now) => now.ToOffset(IndiaOffset);
    internal static string Iso(this DateOnly date) => date.ToString("yyyy-MM-dd", Invariant);
    internal static DateOnly Day(string s) => DateOnly.ParseExact(s, "yyyy-MM-dd", Invariant);
    internal static string Month(string s) =>
        DateTime.ParseExact(s, ["yyyy-MM", "MMM yyyy"], Invariant).ToString("yyyy-MM", Invariant);
    internal static string Month(this DateOnly date) => date.ToString("yyyy-MM", Invariant);
    internal static string Range(DateOnly first, DateOnly last) => $"from={first.Iso()}&to={last.Iso()}";

    internal static string Text(this JsonElement json, string name) => json.GetProperty(name).GetString()
        ?? throw new JsonException($"Expected text in {name}");
    internal static decimal Number(this JsonElement json, string name) => json.GetProperty(name).GetDecimal();
    internal static int Count(this JsonElement json, string name) => json.GetProperty(name).GetInt32();
    internal static bool Flag(this JsonElement json, string name) => json.GetProperty(name).GetBoolean();
    internal static JsonElement.ArrayEnumerator Rows(this JsonElement json, string name) => json.GetProperty(name).EnumerateArray();
    internal static JsonElement Maybe(this JsonElement json, string name) =>
        json.ValueKind == JsonValueKind.Object && json.TryGetProperty(name, out var value) ? value : default;
    internal static string? OptionalText(this JsonElement json, string name) =>
        json.Maybe(name) is { ValueKind: JsonValueKind.String } value ? value.GetString() : null;
    internal static bool IsTrue(this JsonElement json, string name) => json.Maybe(name).ValueKind == JsonValueKind.True;
    internal static decimal? OptionalNumber(this JsonElement json, string name) =>
        json.Maybe(name) is { ValueKind: JsonValueKind.Number } value ? value.GetDecimal() : null;
    internal static long? Timestamp(string? value) => DateTimeOffset.TryParse(value, Invariant, DateTimeStyles.AssumeUniversal, out var dt)
        ? dt.ToUnixTimeMilliseconds() : null;
    internal static long? UnixSeconds(this JsonElement json, string name) => json.OptionalNumber(name) is { } value
        ? (long)(value * 1000m) : null;

    internal static string Short(string value, int length = 80)
    {
        value = value.Trim();
        if (value.Length <= length) return value;
        var end = length - 1;
        if (char.IsHighSurrogate(value[end - 1])) end--;
        return value[..end] + "…";
    }
}
