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
    internal static readonly string[] Voices = ["laptop", "phone"];
    internal static readonly string[] DefaultWakeReplies = ["Yes?", "Mm-hmm?", "I'm listening."];
    private const int MaxTiers = 200;
    private const int MaxServers = 50;
    private const int MaxWakeReplies = 10;
    private const int MaxWakeReplyLength = 40;
    private const int MaxPhoneVoiceLength = 200;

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

    /// <summary>laptop (Kokoro on this computer, streamed to the phone) | phone (the phone's text-to-speech). The phone's
    /// voice also speaks when the laptop voice is not downloaded or does not answer in time.</summary>
    public string Voice { get; set; } = "laptop";
    /// <summary>A Kokoro English voice id (<see cref="KokoroVoices.English"/>).</summary>
    public string LaptopVoice { get; set; } = KokoroVoices.Default;
    /// <summary>0.8..1.3</summary>
    public double LaptopSpeed { get; set; } = 1.0;
    /// <summary>The Android text-to-speech engine's package; "" is Google's engine when the phone has it, else the phone's default.</summary>
    public string PhoneEngine { get; set; } = "";
    /// <summary>A voice name of that engine; "" is its default voice.</summary>
    public string PhoneVoice { get; set; } = "";
    /// <summary>0.5..2.0</summary>
    public double PhoneSpeed { get; set; } = 1.0;
    /// <summary>0.5..2.0</summary>
    public double PhonePitch { get; set; } = 1.0;
    /// <summary>After the wake word, say one of <see cref="WakeReplies"/> before listening.</summary>
    public bool WakeReply { get; set; } = true;
    /// <summary>At most 10 phrases of at most 40 characters; none means the defaults.</summary>
    public List<string> WakeReplies { get; set; } = [.. DefaultWakeReplies];

    // A leading letter or digit, so the value can never be read as a flag.
    [GeneratedRegex(@"^[A-Za-z0-9][A-Za-z0-9._\[\]-]{0,63}$")]
    private static partial Regex SafeModel();

    // an Android package name, the only kind of engine name there is
    [GeneratedRegex(@"^[a-zA-Z0-9_.]{0,200}$")]
    private static partial Regex SafeEngine();

    private static double Clamp(double value, double min, double max) => double.IsFinite(value) ? Math.Clamp(value, min, max) : 1.0;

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

        Voice = OneOf(Voice, Voices, "laptop");
        LaptopVoice = KokoroVoices.Sid(LaptopVoice?.Trim()) is null ? KokoroVoices.Default : LaptopVoice!.Trim();
        LaptopSpeed = Clamp(LaptopSpeed, 0.8, 1.3);
        PhoneEngine = PhoneEngine?.Trim() is { } engine && SafeEngine().IsMatch(engine) ? engine : "";
        PhoneVoice = new string((PhoneVoice ?? "").Trim().Where(c => !char.IsControl(c)).Take(MaxPhoneVoiceLength).ToArray());
        PhoneSpeed = Clamp(PhoneSpeed, 0.5, 2.0);
        PhonePitch = Clamp(PhonePitch, 0.5, 2.0);
        var replies = (WakeReplies ?? []).Select(r => new string((r ?? "").Where(c => !char.IsControl(c)).ToArray()).Trim())
            .Where(r => r.Length > 0).Select(r => r.Length > MaxWakeReplyLength ? r[..MaxWakeReplyLength].TrimEnd() : r)
            .Take(MaxWakeReplies).ToList();
        WakeReplies = replies.Count > 0 ? replies : [.. DefaultWakeReplies];
    }

    /// <summary>What the phone may see.</summary>
    public object ForPhone() => new
    {
        enabled = Enabled, wakeWord = WakeWord, phrase = Phrase, sensitivity = Sensitivity, mode = Mode, speakReplies = SpeakReplies, followUpSeconds = FollowUpSeconds,
        voice = Voice, laptopVoice = LaptopVoice, laptopSpeed = LaptopSpeed, phoneEngine = PhoneEngine, phoneVoice = PhoneVoice,
        phoneSpeed = PhoneSpeed, phonePitch = PhonePitch, wakeReply = WakeReply, wakeReplies = WakeReplies,
    };
}
