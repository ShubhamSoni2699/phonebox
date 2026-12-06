using System.Text.RegularExpressions;

namespace PhoneBox.Agent;

/// <summary>The voice assistant's settings (Settings › Voice assistant). The phone gets only what it needs to listen for the
/// wake word and to show the mode: the tiers, the model and the MCP servers stay on this computer.</summary>
public sealed partial class AssistantConfig
{
    internal static readonly string[] Phrases = ["dexter", "hey-dexter", "hey-jarvis"];
    internal static readonly string[] Sensitivities = ["low", "normal", "high"];
    internal static readonly string[] Modes = ["review", "direct"];
    internal static readonly string[] Brains = ["claude-code", "rules"];
    internal static readonly string[] Efforts = ["low", "medium", "high"];
    internal static readonly string[] TierValues = ["auto", "confirm", "tap", "off"];
    private const int MaxTiers = 200;
    private const int MaxServers = 50;

    public bool Enabled { get; set; }
    /// <summary>Listen for the wake word on the phone (the microphone privacy switch still decides whether it listens).</summary>
    public bool WakeWord { get; set; }
    /// <summary>dexter | hey-dexter | hey-jarvis</summary>
    public string Phrase { get; set; } = "dexter";
    /// <summary>low | normal | high</summary>
    public string Sensitivity { get; set; } = "normal";
    /// <summary>review (the phone shows each action for a tap) | direct (a spoken request runs; tier "tap" still needs a tap).</summary>
    public string Mode { get; set; } = "review";
    /// <summary>claude-code | rules</summary>
    public string Brain { get; set; } = "claude-code";
    /// <summary>"" is Claude Code's default model; otherwise one word that is safe to pass as the --model value.</summary>
    public string CliModel { get; set; } = "";
    /// <summary>low | medium | high</summary>
    public string Effort { get; set; } = "low";
    public bool SpeakReplies { get; set; } = true;
    /// <summary>How long the assistant keeps listening for a follow-up, 30..600 seconds.</summary>
    public int FollowUpSeconds { get; set; } = 120;
    /// <summary>tool → auto | confirm | tap | off; "mcp:&lt;server&gt;" → the tier of each tool of an owner MCP server (default tap)</summary>
    public Dictionary<string, string> Tiers { get; set; } = new();
    /// <summary>The owner's own MCP servers (Claude Code's ~/.claude.json) that the assistant may use; see <see cref="OwnerMcpServers"/>.</summary>
    public List<string> McpServers { get; set; } = [];

    // A leading letter or digit, so the value can never be read as a flag.
    [GeneratedRegex(@"^[A-Za-z0-9][A-Za-z0-9._\[\]-]{0,63}$")]
    private static partial Regex SafeModel();

    private static string OneOf(string? value, string[] allowed, string fallback)
    {
        var v = value?.Trim().ToLowerInvariant();
        return v is not null && allowed.Contains(v) ? v : fallback;
    }

    /// <param name="ownerServers">
    /// The server names in Claude Code's settings file, read only when a server or an "mcp:" tier is set. A chosen
    /// server that is not there goes; null (the file cannot be read now) keeps the choice as it is.
    /// </param>
    internal void Normalize(Func<IReadOnlyCollection<string>?>? ownerServers = null)
    {
        Phrase = OneOf(Phrase, Phrases, "dexter");
        Sensitivity = OneOf(Sensitivity, Sensitivities, "normal");
        Mode = OneOf(Mode, Modes, "review");
        Brain = OneOf(Brain, Brains, "claude-code");
        Effort = OneOf(Effort, Efforts, "low");
        CliModel = CliModel?.Trim() is { } m && SafeModel().IsMatch(m) ? m : "";
        FollowUpSeconds = Math.Clamp(FollowUpSeconds, 30, 600);
        var chosen = (McpServers ?? []).Where(s => !string.IsNullOrWhiteSpace(s)).Select(s => s.Trim())
            .Where(s => !OwnerMcpServers.IsReserved(s)).Distinct().Take(MaxServers).ToList();
        if (chosen.Count > 0 && ownerServers?.Invoke() is { } existing)
            chosen = chosen.Where(existing.Contains).ToList();
        McpServers = chosen;
        var tiers = new Dictionary<string, string>();
        foreach (var (key, value) in Tiers ?? new())
        {
            if (string.IsNullOrWhiteSpace(key) || value is null) continue;
            var v = value.Trim().ToLowerInvariant();
            if (!TierValues.Contains(v)) continue;
            var k = key.Trim();
            if (!AssistantTools.Names.Contains(k) && !(k.StartsWith("mcp:", StringComparison.Ordinal) && McpServers.Contains(k[4..]))) continue;
            if (tiers.Count >= MaxTiers && !tiers.ContainsKey(k)) continue;
            tiers[k] = v; // keys that differ only in spaces: the later one wins
        }
        Tiers = tiers;
    }

    /// <summary>What the phone may see.</summary>
    public object ForPhone() => new { enabled = Enabled, wakeWord = WakeWord, phrase = Phrase, sensitivity = Sensitivity, mode = Mode, speakReplies = SpeakReplies, followUpSeconds = FollowUpSeconds };
}
