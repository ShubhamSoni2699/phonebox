namespace PhoneBox.Agent;

/// <summary>
/// The text-to-speech engines and voices the phone reported (POST /api/panel-home/voice/phone-voices), for the lists
/// in Settings › Voice assistant. Kept in memory: the phone reports again after each start of the app.
/// </summary>
public sealed class PhoneVoiceList(TimeProvider time)
{
    public const int MaxEngines = 50;
    public const int MaxVoices = 500;
    private const int MaxText = 200;
    private readonly object gate = new();
    private IReadOnlyList<PhoneTtsEngine> engines = [];
    private IReadOnlyList<PhoneTtsVoice> voices = [];

    public IReadOnlyList<PhoneTtsEngine> Engines { get { lock (gate) return engines; } }
    public IReadOnlyList<PhoneTtsVoice> Voices { get { lock (gate) return voices; } }
    /// <summary>Unix milliseconds of the last report; 0 = none since the agent started.</summary>
    public long ReportedAt { get; private set; }

    public void Report(IEnumerable<PhoneTtsEngine?>? reportedEngines, IEnumerable<PhoneTtsVoice?>? reportedVoices)
    {
        var e = (reportedEngines ?? []).OfType<PhoneTtsEngine>()
            .Select(x => new PhoneTtsEngine(Clean(x.Name), Clean(x.Label)))
            .Where(x => x.Name is { Length: > 0 }).DistinctBy(x => x.Name).Take(MaxEngines).ToList();
        var v = (reportedVoices ?? []).OfType<PhoneTtsVoice>()
            .Select(x => new PhoneTtsVoice(Clean(x.Name), Clean(x.Locale), Clean(x.Engine), x.Network))
            .Where(x => x.Name is { Length: > 0 }).DistinctBy(x => (x.Engine, x.Name)).Take(MaxVoices).ToList();
        lock (gate)
        {
            engines = e;
            voices = v;
            ReportedAt = time.GetUtcNow().ToUnixTimeMilliseconds();
        }
    }

    private static string Clean(string? text)
    {
        var t = new string((text ?? "").Where(c => !char.IsControl(c)).ToArray()).Trim();
        return t.Length > MaxText ? t[..MaxText] : t;
    }
}

public sealed record PhoneTtsEngine(string? Name, string? Label);

public sealed record PhoneTtsVoice(string? Name, string? Locale, string? Engine, bool Network);
