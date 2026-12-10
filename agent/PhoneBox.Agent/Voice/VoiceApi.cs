using System.Buffers.Binary;
using System.Text.Json;
using Microsoft.AspNetCore.Mvc;

namespace PhoneBox.Agent;

/// <summary>
/// The laptop voice's routes. The phone's routes are under /api/panel-home (allowed over Wi-Fi with the phone's key);
/// the Settings routes are under /api/settings (this computer only).
/// </summary>
internal static class VoiceApi
{
    internal const string SampleText = "Hello, I'm Dexter. How can I help?";
    private const int MaxSpeakBodyBytes = 32_768;
    private const int MaxTextLength = 4000;
    private const int MaxPhoneListBytes = 512 * 1024;

    private sealed record SpeakBody(string? Text, string? Voice, double? Speed);
    private sealed record PhoneVoicesBody(List<PhoneTtsEngine?>? Engines, List<PhoneTtsVoice?>? Voices);

    internal static void Map(WebApplication app)
    {
        // The phone: the reply as 16-bit mono PCM, one piece per sentence as each is made. Any answer other than 200
        // (400, 503 not ready, 500) is the phone's cue to say the reply with its own voice at once.
        app.MapPost("/api/panel-home/voice/speak", Speak);

        // The phone: its text-to-speech engines and voices, for the lists in Settings.
        app.MapPost("/api/panel-home/voice/phone-voices", async (HttpRequest req, [FromServices] PhoneVoiceList list) =>
        {
            if (req.ContentLength is null or > MaxPhoneListBytes) return Results.StatusCode(413);
            PhoneVoicesBody? body;
            try { body = await req.ReadFromJsonAsync<PhoneVoicesBody>(req.HttpContext.RequestAborted); }
            catch (Exception e) when (e is JsonException or InvalidOperationException) { return Error("Invalid voice list.", 400); }
            if (body is null) return Error("Invalid voice list.", 400);
            list.Report(body.Engines, body.Voices);
            return Results.Json(new { ok = true });
        });

        app.MapGet("/api/settings/voice", ([FromServices] VoiceModelStore store, [FromServices] PhoneVoiceList list) => Results.Json(new
        {
            state = store.State.ToString().ToLowerInvariant(),
            progress = store.Progress,
            error = store.Error,
            sizeMb = VoiceModelStore.SizeMb,
            voices = KokoroVoices.English.Select(v => new { id = v.Id, accent = v.Accent, gender = v.Gender }),
            phone = new
            {
                engines = list.Engines.Select(e => new { name = e.Name, label = e.Label }),
                voices = list.Voices.Select(v => new { name = v.Name, locale = v.Locale, engine = v.Engine, network = v.Network }),
                reportedAt = list.ReportedAt,
            },
        }));

        // The 350 MB download starts only here (the Settings button) and runs on after this request ends.
        app.MapPost("/api/settings/voice/download", ([FromServices] VoiceModelStore store, [FromServices] IHostApplicationLifetime life) =>
        {
            _ = store.DownloadAsync(life.ApplicationStopping);
            return Results.Json(new { state = store.State.ToString().ToLowerInvariant() }, statusCode: StatusCodes.Status202Accepted);
        });

        app.MapDelete("/api/settings/voice", ([FromServices] VoiceModelStore store, [FromServices] IVoiceSynth synth, [FromServices] VoiceSpeechLine line) =>
        {
            line.CancelAll();
            synth.Unload();
            store.Remove();
            return Results.Json(new { state = store.State.ToString().ToLowerInvariant() });
        });

        // ▶ in Settings: one fixed sentence as a WAV file, for the browser to play.
        app.MapGet("/api/settings/voice/sample", async (HttpContext ctx, string? voice, double? speed,
            [FromServices] VoiceModelStore store, [FromServices] IVoiceSynth synth) =>
        {
            if (!store.IsReady) return NotReady(store);
            using var pcm = new MemoryStream();
            try
            {
                await foreach (var chunk in synth.SpeakAsync(SampleText, VoiceOrDefault(voice), Speed(speed), ctx.RequestAborted))
                    pcm.Write(chunk);
            }
            catch (InvalidOperationException e) when (e.Message == "not ready") { return NotReady(store); }
            return Results.File(Wav(pcm.ToArray(), synth.SampleRate), "audio/wav");
        });
    }

    private static async Task Speak(HttpContext ctx, [FromServices] VoiceModelStore store, [FromServices] IVoiceSynth synth,
        [FromServices] VoiceSpeechLine line)
    {
        var req = ctx.Request;
        if (req.ContentLength is null or > MaxSpeakBodyBytes) { await Results.StatusCode(413).ExecuteAsync(ctx); return; }
        SpeakBody? body;
        try { body = await req.ReadFromJsonAsync<SpeakBody>(ctx.RequestAborted); }
        catch (Exception e) when (e is JsonException or InvalidOperationException) { await Error("Invalid voice request.", 400).ExecuteAsync(ctx); return; }
        var text = body?.Text?.Trim();
        if (text is not { Length: > 0 and <= MaxTextLength })
        {
            await Error("Send a text of 1 to 4000 characters.", 400).ExecuteAsync(ctx);
            return;
        }
        if (!store.IsReady) { await NotReady(store).ExecuteAsync(ctx); return; }

        using var turn = line.Begin(ctx.RequestAborted);
        var ct = turn.Token;
        var chunks = synth.SpeakAsync(text, VoiceOrDefault(body!.Voice), Speed(body.Speed), ct).GetAsyncEnumerator(ct);
        try
        {
            bool more;
            // the first piece decides the answer: a model that cannot load is a 503/500 the phone can act on
            try { more = await chunks.MoveNextAsync(); }
            catch (InvalidOperationException e) when (e.Message == "not ready") { await NotReady(store).ExecuteAsync(ctx); return; }
            catch (OperationCanceledException) { if (!ctx.RequestAborted.IsCancellationRequested) await Error("A newer reply replaced this one.", 409).ExecuteAsync(ctx); return; }
            catch (Exception e) { await Error("The laptop voice failed: " + e.Message, 500).ExecuteAsync(ctx); return; }

            ctx.Response.ContentType = $"audio/L16; rate={synth.SampleRate}; channels=1";
            ctx.Response.Headers["X-Sample-Rate"] = synth.SampleRate.ToString(System.Globalization.CultureInfo.InvariantCulture);
            ctx.Response.Headers.CacheControl = "no-store";
            try
            {
                while (more)
                {
                    await ctx.Response.Body.WriteAsync(chunks.Current, ct);
                    await ctx.Response.Body.FlushAsync(ct);
                    more = await chunks.MoveNextAsync();
                }
            }
            catch (Exception)
            {
                // replaced by a newer reply, or the model failed mid-way: cut the stream, so the phone does not take
                // a part of the reply for all of it
                ctx.Abort();
            }
        }
        finally
        {
            await chunks.DisposeAsync();
        }
    }

    private static string VoiceOrDefault(string? voice) => KokoroVoices.Sid(voice?.Trim()) is null ? KokoroVoices.Default : voice!.Trim();

    private static float Speed(double? speed) => (float)(speed is { } s && double.IsFinite(s) ? Math.Clamp(s, 0.8, 1.3) : 1.0);

    private static IResult NotReady(VoiceModelStore store) => Error(store.State switch
    {
        VoiceModelState.Downloading => "The laptop voice is still downloading.",
        VoiceModelState.Error => "The laptop voice failed to download.",
        _ => "The laptop voice is not downloaded.",
    }, 503);

    private static IResult Error(string message, int status) => Results.Json(new { error = message }, statusCode: status);

    /// <summary>16-bit mono PCM in a WAV file.</summary>
    internal static byte[] Wav(byte[] pcm, int sampleRate)
    {
        var wav = new byte[44 + pcm.Length];
        var span = wav.AsSpan();
        "RIFF"u8.CopyTo(span);
        BinaryPrimitives.WriteInt32LittleEndian(span[4..], 36 + pcm.Length);
        "WAVE"u8.CopyTo(span[8..]);
        "fmt "u8.CopyTo(span[12..]);
        BinaryPrimitives.WriteInt32LittleEndian(span[16..], 16);          // the format block's size
        BinaryPrimitives.WriteInt16LittleEndian(span[20..], 1);           // PCM
        BinaryPrimitives.WriteInt16LittleEndian(span[22..], 1);           // mono
        BinaryPrimitives.WriteInt32LittleEndian(span[24..], sampleRate);
        BinaryPrimitives.WriteInt32LittleEndian(span[28..], sampleRate * 2); // bytes per second
        BinaryPrimitives.WriteInt16LittleEndian(span[32..], 2);           // bytes per sample
        BinaryPrimitives.WriteInt16LittleEndian(span[34..], 16);          // bits per sample
        "data"u8.CopyTo(span[36..]);
        BinaryPrimitives.WriteInt32LittleEndian(span[40..], pcm.Length);
        pcm.CopyTo(span[44..]);
        return wav;
    }
}
