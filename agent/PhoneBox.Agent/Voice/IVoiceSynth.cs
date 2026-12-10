namespace PhoneBox.Agent;

/// <summary>Makes the laptop voice's audio. <see cref="KokoroSynth"/> is the real one; tests pass a fake.</summary>
public interface IVoiceSynth
{
    /// <summary>Samples per second of the PCM that <see cref="SpeakAsync"/> yields (24000).</summary>
    int SampleRate { get; }

    /// <summary>
    /// Says <paramref name="text"/> with a Kokoro voice id at a speed (1 = normal). Yields 16-bit little-endian mono
    /// PCM, one chunk per piece of <see cref="VoiceText.Sentences"/>. Throws InvalidOperationException("not ready")
    /// when the model is not downloaded.
    /// </summary>
    IAsyncEnumerable<byte[]> SpeakAsync(string text, string voiceId, float speed, CancellationToken ct);

    /// <summary>Gets ready for a reply that is about to come (an assistant turn started). No-op by default.</summary>
    void Warm() { }

    /// <summary>Frees the model before its files are removed. No-op by default.</summary>
    void Unload() { }
}
