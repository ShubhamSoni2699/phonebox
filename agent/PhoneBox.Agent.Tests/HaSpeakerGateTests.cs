using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Security.Cryptography.X509Certificates;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using PhoneBox.Agent;
using Xunit;

/// <summary>
/// The Speaker card's volume and track routes behind the agent's real request gate, on real sockets: a local HTTP port,
/// a USB tunnel port and a Wi-Fi port, both TLS, as in <see cref="BridgeGateTests"/>, in front of a fake Home Assistant.
/// Each test turns a speaker of its own, so no test's calls count against another's in the rate gate.
/// </summary>
public sealed class HaSpeakerGateTests : IAsyncLifetime
{
    private const string UsbKey = "usb-key-0123456789abcdef0123456789abcdef";
    private const string WifiKey = "wifi-key-0123456789abcdef0123456789abcdef";
    private const string WebhookKey = "hook-key-0123456789abcdef0123456789abcdef";

    private readonly string _root = Path.Combine(Path.GetTempPath(), "pb-ha-speaker-" + Guid.NewGuid());
    private readonly ConfigStore _store;
    private readonly HttpListener _ha = TestPorts.Listen();
    private readonly List<string> _calls = [];
    // the clock stands still: a burst is a burst however slow the machine running the test is
    private readonly ValueRateGate _rate = new(() => 1_000);
    private Task? _haLoop;
    private WebApplication? _app;
    private X509Certificate2? _cert;
    private HttpClient? _http;
    private int _local, _usbPort, _wifi;

    public HaSpeakerGateTests()
    {
        Directory.CreateDirectory(_root);
        var config = Path.Combine(_root, "config.json");
        File.WriteAllText(config, Settings(_ha.Prefixes.Single().TrimEnd('/')));
        _store = new ConfigStore(config);
    }

    /// <summary>The settings every test starts from, with Home Assistant at <paramref name="homeAssistant"/>.</summary>
    private static string Settings(string homeAssistant)
    {
        static object Item(string id, bool control) => new { id, control };
        static object Widget(string id, string type, int y, object[] items) =>
            new { id, type, x = 0, y, w = 6, h = 3, options = new { items } };
        return JsonSerializer.Serialize(new
        {
            lan = new { enabled = true, token = WifiKey, webhookToken = WebhookKey },
            homeAssistant = new { url = homeAssistant, token = "fixture" },
            pages = new object[]
            {
                new { id = "home", title = "Home", enabled = true, widgets = new object[]
                {
                    Widget("speakers", "ha-player", 0, [
                        Item("media_player.wifi", true), Item("media_player.usb", true), Item("media_player.keys", true),
                        Item("media_player.origin", true), Item("media_player.values", true), Item("media_player.burst", true),
                        Item("media_player.broken", true), Item("media_player.down", true), Item("media_player.no_control", false)]),
                    Widget("grid", "ha", 3, [Item("media_player.grid_only", true), Item("light.desk", true)]),
                } },
                new { id = "hidden", title = "Hidden", enabled = false, widgets = new object[]
                {
                    Widget("hidden-speakers", "ha-player", 0, [Item("media_player.hidden_page", true)]),
                } },
            },
        });
    }

    public async Task InitializeAsync()
    {
        _haLoop = Task.Run(ServeHomeAssistant);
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

    /// <summary>Home Assistant's service endpoint: records each call; the "broken" speaker's call fails.</summary>
    private async Task ServeHomeAssistant()
    {
        while (_ha.IsListening)
        {
            HttpListenerContext ctx;
            try { ctx = await _ha.GetContextAsync(); } catch { return; }
            using (var reader = new StreamReader(ctx.Request.InputStream))
            {
                var body = await reader.ReadToEndAsync();
                lock (_calls) _calls.Add(ctx.Request.HttpMethod + " " + ctx.Request.Url!.AbsolutePath + " " + body);
                ctx.Response.StatusCode = ctx.Request.Headers["Authorization"] != "Bearer fixture" ? 401
                    : body.Contains("media_player.broken", StringComparison.Ordinal) ? 500 : 200;
            }
            var bytes = Encoding.UTF8.GetBytes("[]");
            ctx.Response.ContentType = "application/json";
            await ctx.Response.OutputStream.WriteAsync(bytes);
            ctx.Response.Close();
        }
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
            k.Listen(IPAddress.Loopback, _wifi, l => l.UseHttps(_cert!)); // the agent's is on every address; loopback is enough here
        });
        builder.Services.AddSingleton(_store);
        builder.Services.AddSingleton(new HomeAssistant(_store, NullLogger<HomeAssistant>.Instance));
        var app = builder.Build();
        var usb = new UsbLink(_usbPort, "pin");
        usb.SetKey("serial1", UsbKey);
        var gate = new RequestGate(_local, [$"http://127.0.0.1:{_local}", $"http://localhost:{_local}"], usb, _wifi, _store,
            _ => false, NullLogger.Instance);
        app.UseRouting();
        app.Use(gate.InvokeAsync);
        HaVolumeApi.Map(app, _rate);
        HaSkipApi.Map(app, _rate);
        await app.StartAsync();
        return app;
    }

    public async Task DisposeAsync()
    {
        _http?.Dispose();
        if (_app is not null) { await _app.StopAsync(); await _app.DisposeAsync(); }
        _cert?.Dispose();
        // On Unix, Stop followed by Close can make HttpListener rebind an already removed endpoint during cleanup.
        _ha.Close();
        if (_haLoop is not null) await _haLoop;
        try { Directory.Delete(_root, true); } catch (IOException) { }
    }

    private string[] Calls() { lock (_calls) return [.. _calls]; }

    private Task<(HttpStatusCode Status, string Body)> SetVolume(string via, string? key, string id, string? value,
        string? origin = null) =>
        Post(via, key, "/api/ha/volume/" + Uri.EscapeDataString(id) + (value is null ? "" : "?value=" + Uri.EscapeDataString(value)), origin);

    private Task<(HttpStatusCode Status, string Body)> Skip(string via, string? key, string id, string? to, string? origin = null) =>
        Post(via, key, "/api/ha/skip/" + Uri.EscapeDataString(id) + (to is null ? "" : "?to=" + Uri.EscapeDataString(to)), origin);

    private async Task<(HttpStatusCode Status, string Body)> Post(string via, string? key, string path, string? origin)
    {
        var url = via switch
        {
            "local" => $"http://127.0.0.1:{_local}{path}",
            "usb" => $"https://127.0.0.1:{_usbPort}{path}",
            _ => $"https://127.0.0.1:{_wifi}{path}",
        };
        using var message = new HttpRequestMessage(HttpMethod.Post, url);
        if (key is not null) message.Headers.Authorization = new AuthenticationHeaderValue("Bearer", key);
        if (origin is not null) message.Headers.Add("Origin", origin);
        using var res = await _http!.SendAsync(message);
        return (res.StatusCode, await res.Content.ReadAsStringAsync());
    }

    private static string VolumeSet(string id, string level) =>
        "POST /api/services/media_player/volume_set {\"entity_id\":\"" + id + "\",\"volume_level\":" + level + "}";

    [Theory]
    [InlineData("wifi", WifiKey, "media_player.wifi", "0.351", "0.35")] // rounded to two decimals
    [InlineData("usb", UsbKey, "media_player.usb", "1", "1")]
    public async Task APairedPhoneSetsTheVolumeOfASpeakerWithControl(string via, string key, string id, string value, string sent)
    {
        var (status, body) = await SetVolume(via, key, id, value);
        Assert.Equal(HttpStatusCode.OK, status);
        Assert.Equal("{}", body);
        Assert.Equal([VolumeSet(id, sent)], Calls());
    }

    [Theory]
    [InlineData("wifi", null, HttpStatusCode.Forbidden)]
    [InlineData("wifi", "wrong", HttpStatusCode.Forbidden)]
    [InlineData("wifi", WebhookKey, HttpStatusCode.Forbidden)] // the webhook key opens only the webhook paths
    [InlineData("wifi", UsbKey, HttpStatusCode.Forbidden)]
    [InlineData("usb", null, HttpStatusCode.Unauthorized)]
    [InlineData("usb", WifiKey, HttpStatusCode.Unauthorized)]
    public async Task NoKeyOrTheWebhookKeyIsRefused(string via, string? key, HttpStatusCode expected)
    {
        Assert.Equal(expected, (await SetVolume(via, key, "media_player.keys", "0.5")).Status);
        Assert.Empty(Calls());
    }

    [Fact]
    public async Task AForeignOriginOnTheLocalPortIsRefused()
    {
        Assert.Equal(HttpStatusCode.Forbidden, (await SetVolume("local", null, "media_player.origin", "0.5", "https://example.com")).Status);
        // nor does a web page get through on the phone's port with the key
        Assert.Equal(HttpStatusCode.Forbidden, (await SetVolume("wifi", WifiKey, "media_player.origin", "0.5", "https://example.com")).Status);
        Assert.Empty(Calls());
    }

    [Theory]
    [InlineData("media_player.no_control")]  // listed in a Speaker card without switching
    [InlineData("media_player.hidden_page")] // listed with switching, on a page that is off
    [InlineData("media_player.grid_only")]   // listed with switching in a switch grid, which only plays and pauses
    [InlineData("media_player.not_listed")]
    public async Task ControlOffAHiddenPageOrAnotherWidgetIsRefused(string id)
    {
        var (status, body) = await SetVolume("wifi", WifiKey, id, "0.5");
        Assert.Equal(HttpStatusCode.Forbidden, status);
        Assert.Contains("not allowed", body, StringComparison.Ordinal);
        Assert.Empty(Calls());
    }

    [Theory]
    [InlineData("media_player.values", "1.5")]
    [InlineData("media_player.values", "-0.1")]
    [InlineData("media_player.values", "NaN")]
    [InlineData("media_player.values", "Infinity")]
    [InlineData("media_player.values", "abc")]
    [InlineData("media_player.values", "0,1")] // no decimal comma, nor a thousands separator: read as 1, it turns the speaker up full
    [InlineData("media_player.values", "")]
    [InlineData("media_player.values", null)]
    [InlineData("light.desk", "0.5")]         // switchable in its grid, but no speaker
    public async Task ValuesThatAreNotZeroToOneAreRefused(string id, string? value)
    {
        Assert.Equal(HttpStatusCode.BadRequest, (await SetVolume("wifi", WifiKey, id, value)).Status);
        Assert.Empty(Calls());
    }

    [Fact]
    public async Task BurstsAreLimited()
    {
        for (var i = 0; i < ValueRateGate.PerSecond; i++)
            Assert.Equal(HttpStatusCode.OK, (await SetVolume("wifi", WifiKey, "media_player.burst", "0.5")).Status);
        Assert.Equal(HttpStatusCode.TooManyRequests, (await SetVolume("wifi", WifiKey, "media_player.burst", "0.5")).Status);
        Assert.Equal(ValueRateGate.PerSecond, Calls().Length);
        // another speaker has a count of its own
        Assert.Equal(HttpStatusCode.OK, (await SetVolume("wifi", WifiKey, "media_player.wifi", "0.5")).Status);
    }

    [Fact]
    public async Task AFailedCallReachesThePhoneAsAFixedReason()
    {
        var (status, body) = await SetVolume("wifi", WifiKey, "media_player.broken", "0.5");
        Assert.Equal(HttpStatusCode.BadGateway, status);
        Assert.Equal("{\"error\":\"Home Assistant answered 500\"}", body);
        Assert.Single(Calls());
    }

    [Fact]
    public async Task AHomeAssistantThatIsDownReachesThePhoneAsAFixedReason()
    {
        // nothing listens on this port, so the call fails with .NET's "Connection refused (127.0.0.1:port)": that text
        // names Home Assistant's address and stays in the agent log
        var closed = UsbLink.FreeLoopbackPort();
        Assert.Null(_store.Save(Settings($"http://127.0.0.1:{closed}")));
        var (status, body) = await SetVolume("wifi", WifiKey, "media_player.down", "0.5");
        Assert.Equal(HttpStatusCode.BadGateway, status);
        Assert.Equal("{\"error\":\"Home Assistant did not answer\"}", body);
        Assert.DoesNotContain(closed.ToString(CultureInfo.InvariantCulture), body, StringComparison.Ordinal);
    }

    [Fact]
    public void TheAllowListMatchesThisRouteOnly()
    {
        Assert.True(Lan.AllowedOverLan("/api/ha/volume/media_player.x"));
        Assert.True(UsbLink.Allowed("POST", "/api/ha/volume/media_player.x"));
        Assert.False(Lan.AllowedOverLan("/api/ha/volumes"));
        Assert.False(Lan.AllowedOverLan("/api/ha/volumeset/media_player.x"));
        Assert.False(Lan.AllowedOverLan("/api/ha/entities"));
    }

    // The track keys: media_player.media_next_track or media_previous_track, nothing else, with the volume's checks.

    private static string Skipped(string id, string service) =>
        "POST /api/services/media_player/" + service + " {\"entity_id\":\"" + id + "\"}";

    [Theory]
    [InlineData("wifi", WifiKey, "media_player.wifi", "next", "media_next_track")]
    [InlineData("usb", UsbKey, "media_player.usb", "previous", "media_previous_track")]
    public async Task APairedPhoneSkipsTracksOnASpeakerWithControl(string via, string key, string id, string to, string service)
    {
        var (status, body) = await Skip(via, key, id, to);
        Assert.Equal(HttpStatusCode.OK, status);
        Assert.Equal("{}", body);
        Assert.Equal([Skipped(id, service)], Calls());
    }

    [Theory]
    [InlineData("wifi", null, HttpStatusCode.Forbidden)]
    [InlineData("wifi", "wrong", HttpStatusCode.Forbidden)]
    [InlineData("wifi", WebhookKey, HttpStatusCode.Forbidden)]
    [InlineData("wifi", UsbKey, HttpStatusCode.Forbidden)]
    [InlineData("usb", null, HttpStatusCode.Unauthorized)]
    [InlineData("usb", WifiKey, HttpStatusCode.Unauthorized)]
    public async Task ASkipWithNoKeyOrTheWebhookKeyIsRefused(string via, string? key, HttpStatusCode expected)
    {
        Assert.Equal(expected, (await Skip(via, key, "media_player.keys", "next")).Status);
        Assert.Empty(Calls());
    }

    [Fact]
    public async Task ASkipFromAForeignOriginIsRefused()
    {
        Assert.Equal(HttpStatusCode.Forbidden, (await Skip("local", null, "media_player.origin", "next", "https://example.com")).Status);
        Assert.Equal(HttpStatusCode.Forbidden, (await Skip("wifi", WifiKey, "media_player.origin", "next", "https://example.com")).Status);
        Assert.Empty(Calls());
    }

    [Theory]
    [InlineData("media_player.no_control")]  // listed in a Speaker card without switching
    [InlineData("media_player.hidden_page")] // listed with switching, on a page that is off
    [InlineData("media_player.grid_only")]   // a switch grid only plays and pauses
    [InlineData("media_player.not_listed")]
    public async Task ASkipWithoutTheSpeakerCardsControlIsRefused(string id)
    {
        var (status, body) = await Skip("wifi", WifiKey, id, "next");
        Assert.Equal(HttpStatusCode.Forbidden, status);
        Assert.Contains("not allowed", body, StringComparison.Ordinal);
        Assert.Empty(Calls());
    }

    [Theory]
    [InlineData("media_player.values", null)]
    [InlineData("media_player.values", "")]
    [InlineData("media_player.values", "forward")]
    [InlineData("media_player.values", "Next")]           // the words are exact, as the card sends them
    [InlineData("media_player.values", "next,previous")]
    [InlineData("light.desk", "next")]                    // switchable in its grid, but no speaker
    public async Task ASkipThatIsNotNextOrPreviousOnASpeakerIsRefused(string id, string? to)
    {
        Assert.Equal(HttpStatusCode.BadRequest, (await Skip("wifi", WifiKey, id, to)).Status);
        Assert.Empty(Calls());
    }

    [Fact]
    public async Task SkipBurstsAreLimitedApartFromTheVolume()
    {
        for (var i = 0; i < ValueRateGate.PerSecond; i++)
            Assert.Equal(HttpStatusCode.OK, (await Skip("wifi", WifiKey, "media_player.burst", "next")).Status);
        Assert.Equal(HttpStatusCode.TooManyRequests, (await Skip("wifi", WifiKey, "media_player.burst", "previous")).Status);
        Assert.Equal(ValueRateGate.PerSecond, Calls().Length);
        // the same speaker's volume keeps a count of its own, and so does another speaker
        Assert.Equal(HttpStatusCode.OK, (await SetVolume("wifi", WifiKey, "media_player.burst", "0.5")).Status);
        Assert.Equal(HttpStatusCode.OK, (await Skip("wifi", WifiKey, "media_player.wifi", "next")).Status);
    }

    [Fact]
    public async Task AFailedSkipReachesThePhoneAsAFixedReason()
    {
        var (status, body) = await Skip("wifi", WifiKey, "media_player.broken", "next");
        Assert.Equal(HttpStatusCode.BadGateway, status);
        Assert.Equal("{\"error\":\"Home Assistant answered 500\"}", body);
        Assert.Single(Calls());
    }

    [Fact]
    public async Task ASkipWhileHomeAssistantIsDownReachesThePhoneAsAFixedReason()
    {
        var closed = UsbLink.FreeLoopbackPort();
        Assert.Null(_store.Save(Settings($"http://127.0.0.1:{closed}")));
        var (status, body) = await Skip("wifi", WifiKey, "media_player.down", "previous");
        Assert.Equal(HttpStatusCode.BadGateway, status);
        Assert.Equal("{\"error\":\"Home Assistant did not answer\"}", body);
        Assert.DoesNotContain(closed.ToString(CultureInfo.InvariantCulture), body, StringComparison.Ordinal);
    }

    [Fact]
    public void TheAllowListMatchesTheSkipRouteOnly()
    {
        Assert.True(Lan.AllowedOverLan("/api/ha/skip/media_player.x"));
        Assert.True(UsbLink.Allowed("POST", "/api/ha/skip/media_player.x"));
        Assert.False(Lan.AllowedOverLan("/api/ha/skips"));
        Assert.False(Lan.AllowedOverLan("/api/ha/skipper/media_player.x"));
    }
}
