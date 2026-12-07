using SherpaOnnx;

namespace PhoneBox.Agent;

/// <summary>
/// Makes the laptop voice: Kokoro v1.0 through sherpa-onnx, on the CPU with 4 threads. The model loads at the first
/// use (or at <see cref="Warm"/>), and unloads after 10 minutes without speech to give its memory back. One
/// synthesis runs at a time; the caller cancels the one before it (a newer reply on the phone wins).
/// </summary>
/// <remarks>
/// The sherpa-onnx 2.0.3 .NET API, read from the package's own sources (scripts/dotnet) and its
/// dotnet-examples/kokoro-tts-lexicon example at tag v2.0.3:
/// - <c>OfflineTtsConfig.Model.Kokoro</c> has <c>Model</c>, <c>Voices</c>, <c>Tokens</c>, <c>DataDir</c>,
///   <c>DictDir</c>, <c>Lexicon</c> (a comma-separated list), <c>Lang</c> and <c>LengthScale</c>.
/// - The kokoro-multi-lang-v1_0 example sets Model, Voices, Tokens and the lexicons
///   lexicon-us-en.txt,lexicon-zh.txt; DataDir (espeak-ng-data) and DictDir are set here when the folders exist.
/// - <c>OfflineTts.GenerateWithConfig(text, OfflineTtsGenerationConfig { Sid, Speed }, callback)</c> returns the
///   whole audio of the text as float samples (<c>Samples</c>, <c>SampleRate</c>); the callback returns 0 to stop.
/// </remarks>
public sealed class KokoroSynth : IVoiceSynth, IDisposable
{
    public static readonly TimeSpan IdleUnload = TimeSpan.FromMinutes(10);
    private readonly VoiceModelStore store;
    private readonly TimeProvider time;
    private readonly SemaphoreSlim one = new(1, 1);
    private readonly object gate = new();
    private readonly ITimer idleTimer;
    private OfflineTts? tts;
    private DateTimeOffset lastUse;
    private bool disposed;

    public KokoroSynth(VoiceModelStore store, TimeProvider time)
    {
        this.store = store;
        this.time = time;
        lastUse = time.GetUtcNow();
        idleTimer = time.CreateTimer(_ => UnloadWhenIdle(), null, TimeSpan.FromMinutes(1), TimeSpan.FromMinutes(1));
    }

    public int SampleRate => 24000;

    /// <summary>True while the model is in memory.</summary>
    public bool Loaded { get { lock (gate) return tts is not null; } }

    /// <summary>Loads the model in the background so the first reply does not wait for it. No-op when not ready.</summary>
    public void Warm()
    {
        if (!store.IsReady) return;
        _ = Task.Run(async () =>
        {
            if (!await one.WaitAsync(0).ConfigureAwait(false)) return; // a reply is being made: it loads the model
            try { Engine(); }
            catch (Exception) { } // the next reply reports the error
            finally { one.Release(); }
        });
    }

    public async IAsyncEnumerable<byte[]> SpeakAsync(string text, string voiceId, float speed,
        [System.Runtime.CompilerServices.EnumeratorCancellation] CancellationToken ct)
    {
        if (!store.IsReady) throw new InvalidOperationException("not ready");
        var sid = KokoroVoices.Sid(voiceId) ?? KokoroVoices.Sid(KokoroVoices.Default)!.Value;
        await one.WaitAsync(ct).ConfigureAwait(false);
        try
        {
            var engine = await Task.Run(Engine, ct).ConfigureAwait(false);
            foreach (var sentence in VoiceText.Sentences(text))
            {
                ct.ThrowIfCancellationRequested();
                var samples = await Task.Run(() => Generate(engine, sentence, sid, speed, ct), ct).ConfigureAwait(false);
                ct.ThrowIfCancellationRequested();
                if (samples.Length > 0) yield return Pcm16(samples);
            }
        }
        finally
        {
            lock (gate) lastUse = time.GetUtcNow();
            one.Release();
        }
    }

    private OfflineTts Engine()
    {
        lock (gate)
        {
            ObjectDisposedException.ThrowIf(disposed, this);
            if (tts is not null) return tts;
            if (!store.IsReady) throw new InvalidOperationException("not ready");
            var dir = store.Folder;
            var config = new OfflineTtsConfig();
            config.Model.Kokoro.Model = Path.Combine(dir, "model.onnx");
            config.Model.Kokoro.Voices = Path.Combine(dir, "voices.bin");
            config.Model.Kokoro.Tokens = Path.Combine(dir, "tokens.txt");
            var lexicons = new[] { "lexicon-us-en.txt", "lexicon-zh.txt" }.Select(f => Path.Combine(dir, f)).Where(File.Exists);
            config.Model.Kokoro.Lexicon = string.Join(',', lexicons);
            if (Directory.Exists(Path.Combine(dir, "espeak-ng-data"))) config.Model.Kokoro.DataDir = Path.Combine(dir, "espeak-ng-data");
            if (Directory.Exists(Path.Combine(dir, "dict"))) config.Model.Kokoro.DictDir = Path.Combine(dir, "dict");
            config.Model.NumThreads = 4;
            config.Model.Provider = "cpu";
            config.Model.Debug = 0;
            config.MaxNumSentences = 1;
            tts = new OfflineTts(config);
            lastUse = time.GetUtcNow();
            return tts;
        }
    }

    private static float[] Generate(OfflineTts engine, string sentence, int sid, float speed, CancellationToken ct)
    {
        var config = new OfflineTtsGenerationConfig { Sid = sid, Speed = Math.Clamp(speed, 0.5f, 2f) };
        // 0 tells sherpa-onnx to stop: a newer reply cancelled this one
        var audio = engine.GenerateWithConfig(sentence, config, (_, _, _, _) => ct.IsCancellationRequested ? 0 : 1);
        try { return audio.Samples; }
        finally { audio.Dispose(); } // it has Dispose() but does not implement IDisposable
    }

    /// <summary>Float samples (-1..1) as 16-bit little-endian PCM.</summary>
    internal static byte[] Pcm16(float[] samples)
    {
        var bytes = new byte[samples.Length * 2];
        for (var i = 0; i < samples.Length; i++)
        {
            var s = (short)Math.Round(Math.Clamp(samples[i], -1f, 1f) * short.MaxValue);
            bytes[2 * i] = (byte)s;
            bytes[2 * i + 1] = (byte)(s >> 8);
        }
        return bytes;
    }

    private void UnloadWhenIdle()
    {
        if (!one.Wait(0)) return; // a reply is being made
        try
        {
            OfflineTts? drop;
            lock (gate)
            {
                if (tts is null || time.GetUtcNow() - lastUse < IdleUnload) return;
                drop = tts;
                tts = null;
            }
            drop.Dispose();
        }
        finally { one.Release(); }
    }

    /// <summary>Frees the model now (before Settings removes its files). Waits for a reply that is being made.</summary>
    public void Unload()
    {
        one.Wait();
        try
        {
            lock (gate)
            {
                tts?.Dispose();
                tts = null;
            }
        }
        finally { one.Release(); }
    }

    public void Dispose()
    {
        idleTimer.Dispose();
        lock (gate)
        {
            if (disposed) return;
            disposed = true;
            tts?.Dispose();
            tts = null;
        }
    }
}
