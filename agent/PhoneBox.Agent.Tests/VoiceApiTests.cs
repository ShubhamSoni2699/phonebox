using System.Net;
using System.Net.Http.Headers;
using System.Runtime.CompilerServices;
using System.Security.Cryptography.X509Certificates;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace PhoneBox.Agent.Tests;

/// <summary>The laptop voice's routes behind the real request gate: what the phone may call over Wi-Fi, the stream of
/// PCM, its errors (the phone's cue to use its own voice), and what Settings shows and starts.</summary>
public sealed class VoiceApiTests : IAsyncLifetime
{
    private const string UsbKey = "usb-key-0123456789abcdef0123456789abcdef";
    private const string WifiKey = "wifi-key-0123456789abcdef0123456789abcdef";

    private readonly string _root = Path.Combine(Path.GetTempPath(), "pb-voice-api-" + Guid.NewGuid());
    private readonly ConfigStore _store;
    private readonly FakeSynth _synth = new();
    private readonly TaskCompletionSource _download = new(TaskCreationOptions.RunContinuationsAsynchronously);
    private VoiceModelStore _model = null!;
    private WebApplication? _app;
    private X509Certificate2? _cert;
    private HttpClient? _http;
    private int _local, _usbPort, _wifi;

    public VoiceApiTests()
    {
        Directory.CreateDirectory(_root);
        _store = new ConfigStore(Path.Combine(_root, "config.json"));
        Assert.Null(_store.Save(JsonSerializer.Serialize(new { lan = new { enabled = true, token = WifiKey } })));
    }

    // the model files the store looks for, without the 350 MB
    private void ModelIsReady()
    {
        var folder = Path.Combine(_root, "data", "voices", VoiceModelStore.ModelName);
        Directory.CreateDirectory(Path.Combine(folder, "espeak-ng-data"));
        foreach (var f in new[] { "model.onnx", "voices.bin", "tokens.txt" }) File.WriteAllBytes(Path.Combine(folder, f), [1]);
        _model = new VoiceModelStore(Path.Combine(_root, "data"), Source);
        Assert.True(_model.IsReady);
    }

    // a download that waits until the test lets it fail
    private async Task<(Stream Body, long? Length)> Source(CancellationToken ct)
    {
        await _download.Task.WaitAsync(ct);
        throw new HttpRequestException("offline");
    }

    public Task InitializeAsync() => Start(ready: false);

    private async Task Start(bool ready)
    {
        if (_app is not null) { await _app.StopAsync(); await _app.DisposeAsync(); _app = null; }
        if (ready) ModelIsReady();
        else _model = new VoiceModelStore(Path.Combine(_root, "data"), Source);
        _cert ??= Lan.Certificate(_root);
        for (var attempt = 0; ; attempt++)
        {
            (_local, _usbPort, _wifi) = (UsbLink.FreeLoopbackPort(), UsbLink.FreeLoopbackPort(), UsbLink.FreeLoopbackPort());
            if (_local == _usbPort || _local == _wifi || _usbPort == _wifi) continue;
            try { _app = await StartAsync(); break; }
            catch (IOException) when (attempt < 5) { /* another process took a port between picking and binding it */ }
        }
        var thumbprint = _cert.Thumbprint;
        _http ??= new HttpClient(new SocketsHttpHandler
        {
            UseProxy = false,
            SslOptions = { RemoteCertificateValidationCallback = (_, cert, _, _) => cert is not null && cert.GetCertHashString() == thumbprint },
        }) { Timeout = TimeSpan.FromSeconds(20) };
    }

    private async Task<WebApplication> StartAsync()
    {
        var builder = WebApplication.CreateSlimBuilder();
        builder.Logging.ClearProviders();
        builder.WebHost.UseKestrelHttpsConfiguration();
        builder.WebHost.ConfigureKestrel(k =>
        {
            k.Listen(IPAddress.Loopback, _local);
            k.Listen(IPAddress.Loopback, _usbPort, l => l.UseHttps(_cert!));
            k.Listen(IPAddress.Loopback, _wifi, l => l.UseHttps(_cert!));
        });
        builder.Services.AddSingleton(_store);
        builder.Services.AddSingleton(TimeProvider.System);
        builder.Services.AddSingleton(_model);
        builder.Services.AddSingleton<IVoiceSynth>(_synth);
        builder.Services.AddSingleton<PhoneVoiceList>();
        builder.Services.AddSingleton<VoiceSpeechLine>();
        var app = builder.Build();
        var usb = new UsbLink(_usbPort, "pin");
        usb.SetKey("serial1", UsbKey);
        var gate = new RequestGate(_local, [$"http://127.0.0.1:{_local}", $"http://localhost:{_local}"], usb, _wifi, _store,
            _ => false, NullLogger.Instance);
        app.UseRouting();
        app.Use(gate.InvokeAsync);
        VoiceApi.Map(app);
        await app.StartAsync();
        return app;
    }

    public async Task DisposeAsync()
    {
        _download.TrySetResult();
        _http?.Dispose();
        if (_app is not null) { await _app.StopAsync(); await _app.DisposeAsync(); }
        _cert?.Dispose();
        try { Directory.Delete(_root, true); } catch (IOException) { }
    }

    private HttpRequestMessage Message(HttpMethod method, string via, string path, HttpContent? body = null)
    {
        var (url, key) = via switch
        {
            "local" => ($"http://127.0.0.1:{_local}{path}", null),
            "usb" => ($"https://127.0.0.1:{_usbPort}{path}", UsbKey),
            _ => ($"https://127.0.0.1:{_wifi}{path}", WifiKey),
        };
        var message = new HttpRequestMessage(method, url) { Content = body };
        if (key is not null) message.Headers.Authorization = new AuthenticationHeaderValue("Bearer", key);
        return message;
    }

    private async Task<(HttpStatusCode Status, string Body)> Send(HttpMethod method, string via, string path, HttpContent? body = null)
    {
        using var message = Message(method, via, path, body);
        using var res = await _http!.SendAsync(message);
        return (res.StatusCode, await res.Content.ReadAsStringAsync());
    }

    private static StringContent Json(object value) => new(JsonSerializer.Serialize(value), Encoding.UTF8, "application/json");

    private static StringContent SpeakBody(string text, string voice = "af_heart", double speed = 1.0) => Json(new { text, voice, speed });

    [Fact]
    public async Task SpeakIs503WhenTheModelIsMissing()
    {
        var (status, body) = await Send(HttpMethod.Post, "wifi", "/api/panel-home/voice/speak", SpeakBody("Hello."));
        Assert.Equal(HttpStatusCode.ServiceUnavailable, status);
        Assert.Contains("not downloaded", JsonDocument.Parse(body).RootElement.GetProperty("error").GetString());
        Assert.Empty(_synth.Calls);
    }

    [Fact]
    public async Task SpeakStreamsPcmWithItsSampleRate()
    {
        await Start(ready: true);
        _synth.Chunks = [[1, 2, 3, 4], [5, 6]];
        using var message = Message(HttpMethod.Post, "wifi", "/api/panel-home/voice/speak", SpeakBody("One. Two.", "bm_george", 3));
        using var res = await _http!.SendAsync(message, HttpCompletionOption.ResponseHeadersRead);
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.Equal("audio/L16", res.Content.Headers.ContentType?.MediaType);
        Assert.Equal("24000", res.Headers.GetValues("X-Sample-Rate").Single());
        Assert.Equal(new byte[] { 1, 2, 3, 4, 5, 6 }, await res.Content.ReadAsByteArrayAsync());
        var call = Assert.Single(_synth.Calls);
        Assert.Equal(("One. Two.", "bm_george", 1.3f), (call.Text, call.Voice, call.Speed)); // the speed is clamped

        // an unknown voice gets the default one
        _synth.Calls.Clear();
        Assert.Equal(HttpStatusCode.OK, (await Send(HttpMethod.Post, "wifi", "/api/panel-home/voice/speak", SpeakBody("Hi.", "zz_nobody", 0.1))).Status);
        Assert.Equal(("af_heart", 0.8f), (_synth.Calls[0].Voice, _synth.Calls[0].Speed));
    }

    [Fact]
    public async Task BlankOrHugeTextIs400()
    {
        await Start(ready: true);
        foreach (var text in new[] { "", "   \n ", new string('a', 4001) })
            Assert.Equal(HttpStatusCode.BadRequest, (await Send(HttpMethod.Post, "wifi", "/api/panel-home/voice/speak", SpeakBody(text))).Status);
        Assert.Equal(HttpStatusCode.BadRequest, (await Send(HttpMethod.Post, "wifi", "/api/panel-home/voice/speak",
            new StringContent("{not json", Encoding.UTF8, "application/json"))).Status);
        Assert.Empty(_synth.Calls);
        Assert.Equal(HttpStatusCode.OK, (await Send(HttpMethod.Post, "wifi", "/api/panel-home/voice/speak", SpeakBody(new string('a', 4000)))).Status);
    }

    [Fact]
    public async Task ANewSpeakCancelsTheOldStream()
    {
        await Start(ready: true);
        _synth.Chunks = [[9, 9]];
        _synth.HoldAfterFirst = true; // the first reply yields one piece, then waits for more until it is cancelled
        using var first = Message(HttpMethod.Post, "wifi", "/api/panel-home/voice/speak", SpeakBody("A long reply. With more."));
        using var res = await _http!.SendAsync(first, HttpCompletionOption.ResponseHeadersRead);
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var stream = await res.Content.ReadAsStreamAsync();
        var buffer = new byte[2];
        Assert.Equal(2, await stream.ReadAtLeastAsync(buffer, 2));

        _synth.HoldAfterFirst = false;
        _synth.Chunks = [[7, 7]];
        Assert.Equal(HttpStatusCode.OK, (await Send(HttpMethod.Post, "wifi", "/api/panel-home/voice/speak", SpeakBody("Newer."))).Status);

        Assert.True(await _synth.FirstCancelled.Task.WaitAsync(TimeSpan.FromSeconds(10)));
        // the old stream ends without more audio (cut off, or closed)
        try { Assert.Equal(0, await stream.ReadAsync(buffer).AsTask().WaitAsync(TimeSpan.FromSeconds(10))); }
        catch (Exception e) when (e is IOException or HttpRequestException) { }
    }

    [Fact]
    public async Task SpeakAndPhoneVoicesWorkOverWifi_SettingsRoutesDoNot()
    {
        await Start(ready: true);
        Assert.Equal(HttpStatusCode.OK, (await Send(HttpMethod.Post, "wifi", "/api/panel-home/voice/speak", SpeakBody("Hi."))).Status);
        Assert.Equal(HttpStatusCode.OK, (await Send(HttpMethod.Post, "usb", "/api/panel-home/voice/speak", SpeakBody("Hi."))).Status);
        Assert.Equal(HttpStatusCode.OK, (await Send(HttpMethod.Post, "wifi", "/api/panel-home/voice/phone-voices",
            Json(new { engines = new[] { new { name = "com.google.android.tts", label = "Speech Services by Google" } }, voices = Array.Empty<object>() }))).Status);
        foreach (var via in new[] { "wifi", "usb" })
        {
            Assert.NotEqual(HttpStatusCode.OK, (await Send(HttpMethod.Get, via, "/api/settings/voice")).Status);
            Assert.NotEqual(HttpStatusCode.Accepted, (await Send(HttpMethod.Post, via, "/api/settings/voice/download")).Status);
            Assert.NotEqual(HttpStatusCode.OK, (await Send(HttpMethod.Delete, via, "/api/settings/voice")).Status);
            Assert.NotEqual(HttpStatusCode.OK, (await Send(HttpMethod.Get, via, "/api/settings/voice/sample?voice=af_heart&speed=1")).Status);
        }
        Assert.True(_model.IsReady); // nothing over Wi-Fi removed it
        Assert.Equal(HttpStatusCode.OK, (await Send(HttpMethod.Get, "local", "/api/settings/voice")).Status);
    }

    [Fact]
    public async Task PhoneVoicesAreCappedAndShownInSettings()
    {
        var before = JsonDocument.Parse((await Send(HttpMethod.Get, "local", "/api/settings/voice")).Body).RootElement;
        Assert.Equal(0, before.GetProperty("phone").GetProperty("reportedAt").GetInt64());
        Assert.Equal(0, before.GetProperty("phone").GetProperty("engines").GetArrayLength());

        var engines = Enumerable.Range(0, 60).Select(i => new { name = "engine." + i, label = "Engine " + i }).ToArray();
        var voices = Enumerable.Range(0, 600).Select(i => new { name = "en-us-x-" + i, locale = "en-US", engine = "engine.0", network = i % 2 == 0 }).ToArray();
        Assert.Equal(HttpStatusCode.OK, (await Send(HttpMethod.Post, "wifi", "/api/panel-home/voice/phone-voices", Json(new { engines, voices }))).Status);
        Assert.Equal(HttpStatusCode.BadRequest, (await Send(HttpMethod.Post, "wifi", "/api/panel-home/voice/phone-voices",
            new StringContent("[1,2]", Encoding.UTF8, "application/json"))).Status);

        var after = JsonDocument.Parse((await Send(HttpMethod.Get, "local", "/api/settings/voice")).Body).RootElement;
        var phone = after.GetProperty("phone");
        Assert.Equal(50, phone.GetProperty("engines").GetArrayLength());
        Assert.Equal(500, phone.GetProperty("voices").GetArrayLength());
        Assert.True(phone.GetProperty("reportedAt").GetInt64() > 0);
        var voice = phone.GetProperty("voices")[0];
        Assert.Equal("en-us-x-0", voice.GetProperty("name").GetString());
        Assert.Equal("en-US", voice.GetProperty("locale").GetString());
        Assert.Equal("engine.0", voice.GetProperty("engine").GetString());
        Assert.True(voice.GetProperty("network").GetBoolean());
        Assert.Equal("Engine 0", phone.GetProperty("engines")[0].GetProperty("label").GetString());
    }

    [Fact]
    public async Task SettingsShowsTheModelAndStartsAndRemovesIt()
    {
        var status = JsonDocument.Parse((await Send(HttpMethod.Get, "local", "/api/settings/voice")).Body).RootElement;
        Assert.Equal("missing", status.GetProperty("state").GetString());
        Assert.Equal(350, status.GetProperty("sizeMb").GetInt32());
        Assert.Equal(KokoroVoices.English.Count, status.GetProperty("voices").GetArrayLength());
        var heart = status.GetProperty("voices").EnumerateArray().Single(v => v.GetProperty("id").GetString() == "af_heart");
        Assert.Equal("US", heart.GetProperty("accent").GetString());
        Assert.Equal("female", heart.GetProperty("gender").GetString());

        Assert.Equal(HttpStatusCode.Accepted, (await Send(HttpMethod.Post, "local", "/api/settings/voice/download")).Status);
        Assert.Equal("downloading", JsonDocument.Parse((await Send(HttpMethod.Get, "local", "/api/settings/voice")).Body)
            .RootElement.GetProperty("state").GetString()); // the download outlives its request
        _download.SetResult(); // the source fails: no network
        var deadline = DateTime.UtcNow.AddSeconds(10);
        JsonElement now;
        do now = JsonDocument.Parse((await Send(HttpMethod.Get, "local", "/api/settings/voice")).Body).RootElement;
        while (now.GetProperty("state").GetString() == "downloading" && DateTime.UtcNow < deadline);
        Assert.Equal("error", now.GetProperty("state").GetString());
        Assert.Contains("offline", now.GetProperty("error").GetString());

        await Start(ready: true);
        var (code, body) = await Send(HttpMethod.Delete, "local", "/api/settings/voice");
        Assert.Equal(HttpStatusCode.OK, code);
        Assert.Equal("missing", JsonDocument.Parse(body).RootElement.GetProperty("state").GetString());
        Assert.False(Directory.Exists(_model.Folder));
        Assert.Equal(1, _synth.Unloads); // the model leaves memory before its files go
    }

    [Fact]
    public async Task TheSampleIsAWavOfTheVoice()
    {
        Assert.Equal(HttpStatusCode.ServiceUnavailable, (await Send(HttpMethod.Get, "local", "/api/settings/voice/sample?voice=af_heart&speed=1")).Status);
        await Start(ready: true);
        _synth.Chunks = [[1, 0, 2, 0], [3, 0]];
        using var message = Message(HttpMethod.Get, "local", "/api/settings/voice/sample?voice=bm_george&speed=1.2");
        using var res = await _http!.SendAsync(message);
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.Equal("audio/wav", res.Content.Headers.ContentType?.MediaType);
        var wav = await res.Content.ReadAsByteArrayAsync();
        Assert.Equal("RIFF", Encoding.ASCII.GetString(wav, 0, 4));
        Assert.Equal("WAVE", Encoding.ASCII.GetString(wav, 8, 4));
        Assert.Equal(24000, BitConverter.ToInt32(wav, 24)); // the sample rate
        Assert.Equal(16, BitConverter.ToInt16(wav, 34));    // bits per sample
        Assert.Equal(6, BitConverter.ToInt32(wav, 40));     // the data size
        Assert.Equal(new byte[] { 1, 0, 2, 0, 3, 0 }, wav[44..]);
        Assert.Equal((VoiceApi.SampleText, "bm_george", 1.2f), (_synth.Calls[0].Text, _synth.Calls[0].Voice, _synth.Calls[0].Speed));
    }

    private sealed class FakeSynth : IVoiceSynth
    {
        public List<(string Text, string Voice, float Speed)> Calls { get; } = [];
        public byte[][] Chunks { get; set; } = [[0, 0]];
        public volatile bool HoldAfterFirst;
        public int Unloads;
        public readonly TaskCompletionSource<bool> FirstCancelled = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public int SampleRate => 24000;

        public void Unload() => Interlocked.Increment(ref Unloads);

        public async IAsyncEnumerable<byte[]> SpeakAsync(string text, string voiceId, float speed, [EnumeratorCancellation] CancellationToken ct)
        {
            lock (Calls) Calls.Add((text, voiceId, speed));
            var hold = HoldAfterFirst;
            foreach (var chunk in Chunks)
            {
                yield return chunk;
                if (!hold) continue;
                try { await Task.Delay(Timeout.Infinite, ct); }
                finally { if (ct.IsCancellationRequested) FirstCancelled.TrySetResult(true); }
            }
        }
    }
}
