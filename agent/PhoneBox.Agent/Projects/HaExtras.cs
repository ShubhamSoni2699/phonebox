using System.Globalization;
using System.Text.Json;

namespace PhoneBox.Agent.Projects;

public sealed record ClimateSeries(string Entity, IReadOnlyList<double?> Hourly);
public sealed record BatteryRow(string Name, int Pct);
public sealed record Attention(IReadOnlyList<string> Updates, IReadOnlyList<BatteryRow> LowBattery,
    int Unavailable, IReadOnlyList<string> UnavailableNames, long? LastBackupAt);
public sealed record HaView(IReadOnlyList<ClimateSeries> Climate, Attention Attention);

public sealed class HaExtrasReader(TimeProvider time, HttpMessageHandler? handler = null)
    : ProjectReader(time, "ha", "Home Assistant", ["ha-climate", "ha-attention"], ["/api/states", "/api/history/period/{key}"], handler)
{
    private sealed record History(string[] Ids, DateTimeOffset At, ClimateSeries[] Data);
    private sealed record Selection(string[] ClimateIds, bool Attention);
    private History? _history;

    protected override ProjectConnection Settings(AgentConfig cfg) => new() { Url = cfg.HomeAssistant.Url, Key = cfg.HomeAssistant.Token };
    protected override void ConnectionChanged() => _history = null;
    public override TimeSpan Interval(DateTimeOffset now) => TimeSpan.FromMinutes(1);

    private static Selection Selected(AgentConfig cfg)
    {
        var widgets = cfg.Widgets(enabledPagesOnly: true).ToArray();
        var ids = widgets.Where(w => w.Type == "ha-climate").SelectMany(HomeAssistant.EntitiesOf)
            .Distinct(StringComparer.Ordinal).Order(StringComparer.Ordinal).Take(200).ToArray();
        return new(ids, widgets.Any(w => w.Type == "ha-attention"));
    }

    protected override string SelectionKey(AgentConfig cfg) => JsonSerializer.Serialize(Selected(cfg));

    protected override async Task<object> ReadViewAsync(AgentConfig cfg, CancellationToken ct)
    {
        var (ids, showAttention) = Selected(cfg);
        var climate = Array.Empty<ClimateSeries>();
        if (ids.Length != 0)
        {
            var now = Time.GetUtcNow();
            if (_history is null || !_history.Ids.SequenceEqual(ids) || now - _history.At >= TimeSpan.FromMinutes(10))
            {
                var start = now.AddHours(-24);
                var stamp = start.UtcDateTime.ToString("yyyy-MM-ddTHH:mm:ss.fffZ", CultureInfo.InvariantCulture);
                var filter = Uri.EscapeDataString(string.Join(',', ids));
                var rows = await ReadJsonAsync($"/api/history/period/{stamp}?filter_entity_id={filter}&minimal_response&no_attributes", ct);
                _history = new(ids, now, BucketHistory(rows, ids, start));
            }
            climate = _history.Data;
        }

        var attention = showAttention
            ? ReadAttention(await ReadJsonAsync("/api/states", ct)) : new Attention([], [], 0, [], null);
        return new HaView(climate, attention);
    }

    private static ClimateSeries[] BucketHistory(JsonElement response, string[] ids, DateTimeOffset start)
    {
        var buckets = ids.ToDictionary(id => id, _ => new (double Sum, int Count)[24], StringComparer.Ordinal);
        foreach (var series in response.EnumerateArray())
        {
            var readings = series.EnumerateArray().ToArray();
            var id = readings.FirstOrDefault().OptionalText("entity_id");
            if (id is null || !buckets.TryGetValue(id, out var hours)) continue;
            foreach (var reading in readings)
            {
                if (!double.TryParse(reading.Text("state"), CultureInfo.InvariantCulture, out var value) || !double.IsFinite(value)) continue;
                var when = ProjectJson.Timestamp(reading.OptionalText("last_changed") ?? reading.OptionalText("last_updated"));
                if (when is null) continue;
                var bucket = (int)Math.Floor((DateTimeOffset.FromUnixTimeMilliseconds(when.Value) - start).TotalHours);
                if (bucket < 0 || bucket >= hours.Length) continue;
                hours[bucket].Sum += value;
                hours[bucket].Count++;
            }
        }
        return ids.Select(id => new ClimateSeries(id, buckets[id].Select(h => h.Count > 0 ? (double?)(h.Sum / h.Count) : null).ToArray())).ToArray();
    }

    private static Attention ReadAttention(JsonElement states)
    {
        var updates = new List<string>();
        var batteries = new List<BatteryRow>();
        var unavailable = new List<string>();
        long? backup = null;
        foreach (var entity in states.EnumerateArray())
        {
            var id = entity.Text("entity_id");
            var state = entity.Text("state");
            var attributes = entity.GetProperty("attributes");
            var name = ProjectJson.Short(attributes.OptionalText("friendly_name") ?? id);
            if (id.StartsWith("update.", StringComparison.Ordinal) && state == "on") updates.Add(name);
            if (id.StartsWith("sensor.", StringComparison.Ordinal) && attributes.OptionalText("device_class") == "battery" &&
                decimal.TryParse(state, CultureInfo.InvariantCulture, out var pct) && pct is >= 0 and < 20)
                batteries.Add(new(name, (int)Math.Round(pct)));
            if (state == "unavailable") unavailable.Add(name);
            if (id == "sensor.backup_last_successful_automatic_backup") backup = ProjectJson.Timestamp(state);
        }
        return new(updates.Order(StringComparer.Ordinal).ToArray(), batteries.OrderBy(b => b.Pct).ToArray(),
            unavailable.Count, unavailable.Order(StringComparer.Ordinal).Take(5).ToArray(), backup);
    }
}
