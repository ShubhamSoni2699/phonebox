namespace PhoneBox.Agent;

/// <summary>
/// The English voices of Kokoro v1.0 (kokoro-multi-lang-v1_0) that Settings offers, with the speaker id (sid) that
/// sherpa-onnx takes for each. The id prefix gives the accent and gender: a = US, b = UK; f = female, m = male.
/// </summary>
public static class KokoroVoices
{
    public const string Default = "af_heart";

    // These 28 English IDs match the id2speaker metadata in the v1.0 release model.onnx.
    public static IReadOnlyList<(string Id, int Sid, string Accent, string Gender)> English { get; } =
    [
        ("af_alloy", 0, "US", "female"),
        ("af_aoede", 1, "US", "female"),
        ("af_bella", 2, "US", "female"),
        ("af_heart", 3, "US", "female"),
        ("af_jessica", 4, "US", "female"),
        ("af_kore", 5, "US", "female"),
        ("af_nicole", 6, "US", "female"),
        ("af_nova", 7, "US", "female"),
        ("af_river", 8, "US", "female"),
        ("af_sarah", 9, "US", "female"),
        ("af_sky", 10, "US", "female"),
        ("am_adam", 11, "US", "male"),
        ("am_echo", 12, "US", "male"),
        ("am_eric", 13, "US", "male"),
        ("am_fenrir", 14, "US", "male"),
        ("am_liam", 15, "US", "male"),
        ("am_michael", 16, "US", "male"),
        ("am_onyx", 17, "US", "male"),
        ("am_puck", 18, "US", "male"),
        ("am_santa", 19, "US", "male"),
        ("bf_alice", 20, "UK", "female"),
        ("bf_emma", 21, "UK", "female"),
        ("bf_isabella", 22, "UK", "female"),
        ("bf_lily", 23, "UK", "female"),
        ("bm_daniel", 24, "UK", "male"),
        ("bm_fable", 25, "UK", "male"),
        ("bm_george", 26, "UK", "male"),
        ("bm_lewis", 27, "UK", "male"),
    ];

    /// <summary>The sherpa-onnx speaker id of an English voice, or null for any other id.</summary>
    public static int? Sid(string? id)
    {
        foreach (var v in English)
            if (string.Equals(v.Id, id, StringComparison.Ordinal)) return v.Sid;
        return null;
    }
}
