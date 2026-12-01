using System.Globalization;
using System.Text.Json.Nodes;

namespace PhoneBox.Agent.Projects;

/// <summary>Where one project service lives and the key PhoneBox reads it with. The key never goes to the phone,
/// to a log or back to the settings page (which gets "keySet" and the last four characters instead).</summary>
public sealed class ProjectConnection
{
    public string? Url { get; set; }
    public string? Key { get; set; }
    /// <summary>The day the key stops working (yyyy-MM-dd), typed in Settings for services whose API does not say.</summary>
    public string? KeyEnds { get; set; }
}

/// <summary>The project pages' connections (Settings › Projects). Home Assistant keeps its own section.</summary>
public sealed class ProjectsConfig
{
    public ProjectConnection TrackIt { get; set; } = new() { Url = "https://track-it-3-0.vercel.app/api/v1" };
    public ProjectConnection AiDev { get; set; } = new();
    public ProjectConnection Cadence { get; set; } = new();
    public ProjectConnection ItsAPlan { get; set; } = new();
    public ProjectConnection Invoice { get; set; } = new() { Url = "https://api.exportinvoice.in" };

    /// <summary>Every connection with its id and its property name in config.json.</summary>
    public IEnumerable<(string Id, ProjectConnection C)> All() =>
        [("trackit", TrackIt), ("aidev", AiDev), ("cadence", Cadence), ("itsaplan", ItsAPlan), ("invoice", Invoice)];

    private static readonly string[] JsonNames = ["trackIt", "aiDev", "cadence", "itsAPlan", "invoice"];

    internal static void Normalize(ProjectsConfig p)
    {
        p.TrackIt ??= new();
        p.AiDev ??= new();
        p.Cadence ??= new();
        p.ItsAPlan ??= new();
        p.Invoice ??= new();
        foreach (var (_, c) in p.All())
        {
            c.Url = string.IsNullOrWhiteSpace(c.Url) ? null : c.Url.Trim().TrimEnd('/');
            c.Key = string.IsNullOrWhiteSpace(c.Key) ? null : c.Key.Trim();
            c.KeyEnds = DateOnly.TryParseExact(c.KeyEnds?.Trim(), "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var d)
                ? d.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture) : null;
        }
    }

    /// <summary>The settings page's copy: each key is replaced by whether one is saved and its last four characters.</summary>
    internal static void Redact(JsonObject settings)
    {
        if (settings["projects"] is not JsonObject projects) return;
        foreach (var name in JsonNames)
        {
            if (projects[name] is not JsonObject c) continue;
            var key = c["key"] is JsonValue v && v.TryGetValue<string>(out var k) && k.Length > 0 ? k : null;
            c.Remove("key");
            c["keySet"] = key is not null;
            c["keyHint"] = key is null ? null : "…" + (key.Length > 4 ? key[^4..] : "");
        }
    }

    /// <summary>A save that leaves a key out (the page never has it) keeps the stored one while the address is unchanged,
    /// so a key is never carried to a new address; "" clears it. True when a key was put back.</summary>
    internal static bool KeepKeys(AgentConfig? proposed, ProjectsConfig stored)
    {
        if (proposed?.Projects is not { } p) return false;
        var kept = false;
        foreach (var ((_, next), (_, old)) in p.All().Zip(stored.All()))
        {
            if (next is null || next.Key is not null || old.Key is null) continue;
            if (!string.Equals(Trimmed(next.Url), Trimmed(old.Url), StringComparison.OrdinalIgnoreCase)) continue;
            next.Key = old.Key;
            kept = true;
        }
        return kept;
    }

    private static string? Trimmed(string? url) => string.IsNullOrWhiteSpace(url) ? null : url.Trim().TrimEnd('/');
}
