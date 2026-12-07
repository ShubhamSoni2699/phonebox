namespace PhoneBox.Agent;

/// <summary>
/// The panel's sound effects and vibration (Settings › Display › Sounds and vibration). The panel plays the sounds
/// itself (www/sounds.js); this is only what the owner chose. A config from before this section takes its volume from
/// <c>display.finishSoundVolume</c> and turns vibration off when <c>display.vibrate</c> was off.
/// </summary>
public sealed class SoundsConfig
{
    /// <summary>The moments, in the order the panel and the settings page list them (www/sounds.js MOMENTS).</summary>
    internal static readonly string[] Names =
        ["listen", "heard", "done", "approval", "error", "allow", "deny", "notify", "timer",
         "toggleOn", "toggleOff", "connect", "disconnect", "swipe", "tap"];

    // these can come often, and taps already vibrate: their sounds are off until the owner turns them on
    private static readonly HashSet<string> OffByDefault = ["connect", "disconnect", "swipe", "tap"];

    internal static readonly string[] Strengths = ["off", "light", "strong"];

    /// <summary>Sound effects on or off (vibration has its own setting).</summary>
    public bool On { get; set; } = true;
    /// <summary>Sound volume, 10–100 (% of the phone's media volume).</summary>
    public int Volume { get; set; } = 70;
    /// <summary>"off", "light" or "strong".</summary>
    public string Vibration { get; set; } = "strong";
    /// <summary>One switch per moment, keyed by the names in <see cref="Names"/>. A moment plays and vibrates only when on.</summary>
    public Dictionary<string, bool> Moments { get; set; } = Defaults();

    private static Dictionary<string, bool> Defaults() => Names.ToDictionary(n => n, n => !OffByDefault.Contains(n), StringComparer.Ordinal);

    /// <summary>The section for a config saved before it existed: the old volume and vibrate switch carry over.</summary>
    internal static SoundsConfig FromLegacy(DisplayConfig? d) => new()
    {
        Volume = d?.FinishSoundVolume ?? 70,
        Vibration = d is { Vibrate: false } ? "off" : "strong",
    };

    /// <summary>Clamps the volume, falls back to strong vibration, keeps only known moments and fills in missing ones.</summary>
    internal void Normalize()
    {
        Volume = Math.Clamp(Volume, 10, 100);
        var strength = (Vibration ?? "").Trim().ToLowerInvariant();
        Vibration = Strengths.Contains(strength) ? strength : "strong";
        var given = Moments ?? [];
        Moments = Names.ToDictionary(n => n, n => given.TryGetValue(n, out var on) ? on : !OffByDefault.Contains(n), StringComparer.Ordinal);
    }
}
