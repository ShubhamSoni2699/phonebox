using System.Net;
using System.Net.Http.Headers;
using System.Security.Cryptography.X509Certificates;
using System.Text.Json;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using PhoneBox.Agent;
using Xunit;

/// <summary>The laptop side of the microphone privacy switch: state, request event, Phone mic and the routes behind the real gate.</summary>
public sealed class MicPrivacyTests : IAsyncLifetime
{
    private const string UsbKey = "usb-key-0123456789abcdef0123456789abcdef";
    private const string WifiKey = "wifi-key-0123456789abcdef0123456789abcdef";

    private sealed class Clock : TimeProvider
    {
        public long Ms = 1_700_000_000_000;
        public override DateTimeOffset GetUtcNow() => DateTimeOffset.FromUnixTimeMilliseconds(Ms);
    }

    private sealed class NoOutput : IPcmOutput
    {
        public string DeviceName => "test";
        public bool Faulted => false;
        public void Dispose() { }
    }

    private readonly string _root = Path.Combine(Path.GetTempPath(), "pb-mic-privacy-" + Guid.NewGuid());
    private readonly Clock _clock = new();
    private readonly PushStore _push;
    private readonly MicPrivacyState _state;
    private readonly ConfigStore _store;
    private WebApplication? _app;
    private X509Certificate2? _cert;
    private HttpClient? _http;
    private int _local, _usbPort, _wifi;

    public MicPrivacyTests()
    {
        Directory.CreateDirectory(_root);
        _push = new PushStore(NullLogger<PushStore>.Instance, Path.Combine(_root, "events.json"));
        _state = new MicPrivacyState(_push, _clock);
        var config = Path.Combine(_root, "config.json");
        File.WriteAllText(config, JsonSerializer.Serialize(new
        {
            lan = new { enabled = true, token = WifiKey },
            phoneMic = new { enabled = true },
        }));
        _store = new ConfigStore(config);
    }

    public async Task InitializeAsync()
    {
        _cert = Lan.Certificate(_root);
        for (var attempt = 0; ; attempt++)
        {
            (_local, _usbPort, _wifi) = (UsbLink.FreeLoopbackPort(), UsbLink.FreeLoopbackPort(), UsbLink.FreeLoopbackPort());
            if (_local == _usbPort || _local == _wifi || _usbPort == _wifi) continue;
            try { _app = await StartAsync(); break; }
            catch (IOException) when (attempt < 5) { /* another process took a port between picking and binding it */ }
        }
        var thumbprint = _cert.Thumbprint;
        _http = new HttpClient(new SocketsHttpHandler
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
        builder.Services.AddSingleton(_state);
        var app = builder.Build();
        var usb = new UsbLink(_usbPort, "pin");
        usb.SetKey("serial1", UsbKey);
        var gate = new RequestGate(_local, [$"http://127.0.0.1:{_local}", $"http://localhost:{_local}"], usb, _wifi, _store,
            _ => false, NullLogger.Instance);
        app.UseRouting();
        app.Use(gate.InvokeAsync);
        AssistantApi.Map(app);
        await app.StartAsync();
        return app;
    }

    public async Task DisposeAsync()
    {
        _http?.Dispose();
        if (_app is not null) { await _app.StopAsync(); await _app.DisposeAsync(); }
        _cert?.Dispose();
        try { Directory.Delete(_root, true); } catch (IOException) { }
    }

    private async Task<(HttpStatusCode Status, string Body)> Post(string via, string path)
    {
        var (url, key) = via switch
        {
            "local" => ($"http://127.0.0.1:{_local}{path}", null),
            "usb" => ($"https://127.0.0.1:{_usbPort}{path}", UsbKey),
            _ => ($"https://127.0.0.1:{_wifi}{path}", WifiKey),
        };
        using var message = new HttpRequestMessage(HttpMethod.Post, url);
        if (key is not null) message.Headers.Authorization = new AuthenticationHeaderValue("Bearer", key);
        using var res = await _http!.SendAsync(message);
        return (res.StatusCode, await res.Content.ReadAsStringAsync());
    }

    private IReadOnlyList<PanelEvent> PrivacyEvents() => _push.Since(0).Where(e => e.Kind == "mic-privacy").ToList();

    [Fact]
    public void PhoneReportSetsTheState()
    {
        Assert.False(_state.On);
        Assert.Equal(0, _state.ReportedAt);
        _state.Report(true);
        Assert.True(_state.On);
        Assert.Equal(_clock.Ms, _state.ReportedAt);
    }

    [Fact]
    public void ChangedFiresOnlyOnAChange()
    {
        var seen = new List<bool>();
        _state.Changed += seen.Add;
        _state.Report(true);
        _state.Report(true);
        Assert.Equal([true], seen);
    }

    [Fact]
    public void RequestOnEmitsOneEventWithItsRequestId()
    {
        var id = _state.RequestOn();
        var events = PrivacyEvents();
        var e = Assert.Single(events);
        Assert.Equal("on", e.Data!.Value.GetProperty("value").GetString());
        Assert.Equal(id, e.Data!.Value.GetProperty("request").GetString());
        Assert.True(_state.On);
    }

    [Fact]
    public void PhoneMicIsOffWhilePrivacyIsOn()
    {
        var mic = new PhoneMic(_store, null, NullLogger<PhoneMic>.Instance, (_, _, _) => new NoOutput(), _state);
        Assert.True(mic.Enabled);
        Assert.True(mic.Wanted(_store.Get().PhoneMic));
        _state.Report(true);
        Assert.False(mic.Enabled);
        Assert.False(mic.Wanted(_store.Get().PhoneMic)); // the check that ends a running stream and the output
        Assert.Null(mic.PhoneState());
        _state.Report(false);
        Assert.True(mic.Enabled);
        Assert.True(mic.Wanted(_store.Get().PhoneMic));
    }

    /// <summary>A live connection that sends nothing: a read ends only when its token is cancelled.</summary>
    private sealed class SilentStream : Stream
    {
        private readonly TaskCompletionSource _reading = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public Task Reading => _reading.Task;
        public override async ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken ct = default)
        {
            _reading.TrySetResult();
            await Task.Delay(Timeout.Infinite, ct);
            return 0;
        }
        public override int Read(byte[] buffer, int offset, int count) => throw new NotSupportedException();
        public override bool CanRead => true;
        public override bool CanSeek => false;
        public override bool CanWrite => false;
        public override long Length => throw new NotSupportedException();
        public override long Position { get => throw new NotSupportedException(); set => throw new NotSupportedException(); }
        public override void Flush() { }
        public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
        public override void SetLength(long value) => throw new NotSupportedException();
        public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();
    }

    [Fact]
    public async Task RunningPhoneMicStopsWithin200ms()
    {
        var mic = new PhoneMic(_store, null, NullLogger<PhoneMic>.Instance, (_, _, _) => new NoOutput(), _state);
        using var stream = new SilentStream();
        var run = mic.StreamPackets(stream, _store.Get().PhoneMic, "serial", CancellationToken.None);
        await stream.Reading.WaitAsync(TimeSpan.FromSeconds(5));
        var watch = System.Diagnostics.Stopwatch.StartNew();
        _state.Report(true);
        var first = await Task.WhenAny(run, Task.Delay(TimeSpan.FromSeconds(3)));
        watch.Stop();
        Assert.Same(run, first);
        Assert.True(watch.ElapsedMilliseconds < 200, $"the capture took {watch.ElapsedMilliseconds} ms to stop");
        await run; // ended without an error
    }

    [Theory]
    [InlineData("usb")]
    [InlineData("wifi")]
    public async Task PrivacyRouteTakesOnlyOnOrOff(string via)
    {
        Assert.Equal(HttpStatusCode.BadRequest, (await Post(via, "/api/panel-home/mic-privacy?id=a&value=maybe")).Status);
        Assert.False(_state.On);
        var (status, body) = await Post(via, "/api/panel-home/mic-privacy?id=a&value=on");
        Assert.Equal(HttpStatusCode.OK, status);
        Assert.Equal("""{"ok":true}""", body);
        Assert.True(_state.On);
        Assert.Equal(HttpStatusCode.OK, (await Post(via, "/api/panel-home/mic-privacy?id=a&value=off")).Status);
        Assert.False(_state.On);
    }

    [Fact]
    public async Task PrivacyOnRouteIsLocalOnly()
    {
        Assert.NotEqual(HttpStatusCode.OK, (await Post("wifi", "/api/settings/mic-privacy-on")).Status);
        Assert.NotEqual(HttpStatusCode.OK, (await Post("usb", "/api/settings/mic-privacy-on")).Status);
        Assert.Empty(PrivacyEvents());
        var (status, body) = await Post("local", "/api/settings/mic-privacy-on");
        Assert.Equal(HttpStatusCode.OK, status);
        Assert.Equal(PrivacyEvents().Single().Data!.Value.GetProperty("request").GetString(),
            JsonDocument.Parse(body).RootElement.GetProperty("request").GetString());
    }
}
