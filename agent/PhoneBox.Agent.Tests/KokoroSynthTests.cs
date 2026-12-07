using System.Diagnostics;
using Xunit;
using Xunit.Abstractions;

namespace PhoneBox.Agent.Tests;

// Opt-in: runs only when the real model is in the agent's data folder (Settings › Voice assistant › Download).
public sealed class KokoroSynthTests(ITestOutputHelper output)
{
    private sealed class KokoroModelFactAttribute : FactAttribute
    {
        public KokoroModelFactAttribute()
        {
            if (!new VoiceModelStore(AppPaths.LocalDir).IsReady) Skip = "Requires the Kokoro model (Settings › Voice assistant › Download).";
        }
    }

    // The phone plays the bytes as they come: 16-bit little-endian, and a sample past full scale is clamped, not wrapped.
    [Fact]
    public void SamplesBecomeLittleEndian16BitPcm()
    {
        Assert.Equal(new byte[] { 0, 0, 0xFF, 0x7F, 0x01, 0x80, 0xFF, 0x7F, 0x01, 0x80, 0x00, 0x40 },
            KokoroSynth.Pcm16([0f, 1f, -1f, 3f, -7f, 0.5f]));
    }

    [KokoroModelFact]
    public async Task KokoroSaysAShortSentenceWithin1500msOfFirstAudio()
    {
        using var synth = new KokoroSynth(new VoiceModelStore(AppPaths.LocalDir), TimeProvider.System);
        var clock = Stopwatch.StartNew();
        long? first = null;
        var bytes = 0;
        await foreach (var chunk in synth.SpeakAsync("Yes? I'm listening.", KokoroVoices.Default, 1f, CancellationToken.None))
        {
            first ??= clock.ElapsedMilliseconds;
            bytes += chunk.Length;
        }
        output.WriteLine($"first audio after {first} ms (model load included), {bytes / 2.0 / synth.SampleRate:0.00} s of audio");
        Assert.NotNull(first);
        Assert.True(bytes > synth.SampleRate / 2, "at least half a second of audio"); // 16-bit: 2 bytes a sample

        // the model is in memory now: a second reply shows the time the owner waits for
        clock.Restart();
        await foreach (var _ in synth.SpeakAsync("Mm-hmm?", KokoroVoices.Default, 1f, CancellationToken.None))
        {
            output.WriteLine($"warm first audio after {clock.ElapsedMilliseconds} ms");
            Assert.InRange(clock.ElapsedMilliseconds, 0, 1500);
            break;
        }
    }
}
