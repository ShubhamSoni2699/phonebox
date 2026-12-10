using System.Net;
using System.Net.Http.Headers;
using System.Security.Cryptography.X509Certificates;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using PhoneBox.Agent;
using Xunit;

namespace PhoneBox.Agent.Tests;

/// <summary>The assistant routes behind the real request gate: the voice gate, sizes, modes and the settings status.</summary>
public sealed class AssistantApiGateTests : IAsyncLifetime
{
    private const string UsbKey = "usb-key-0123456789abcdef0123456789abcdef";
    private const string WifiKey = "wifi-key-0123456789abcdef0123456789abcdef";

    private readonly string _root = Path.Combine(Path.GetTempPath(), "pb-assistant-api-" + Guid.NewGuid());
    private readonly PushStore _push;
    private readonly ConfigStore _store;
    private readonly HoldingBrain _brain = new();
    private WebApplication? _app;
    private X509Certificate2? _cert;
    private HttpClient? _http;
    private int _local, _usbPort, _wifi;

    public AssistantApiGateTests()
    {
        Directory.CreateDirectory(_root);
        _push = new PushStore(NullLogger<PushStore>.Instance, Path.Combine(_root, "events.json"));
        _store = new ConfigStore(Path.Combine(_root, "config.json"));
        Configure(voiceControl: true, enabled: true);
    }

    private void Configure(bool voiceControl, bool enabled, string mode = "review") =>
        Assert.Null(_store.Save(JsonSerializer.Serialize(new
        {
            lan = new { enabled = true, token = WifiKey },
            assistant = new { enabled, mode },
            pages = new[]
            {
                new
                {
                    id = "home", title = "Home",
                    widgets = new[]
                    {
                        new { id = "g", type = "pagebuttons", x = 0, y = 0, w = 12, h = 6,
                            options = new Dictionary<string, object> { ["grouped"] = true, ["voiceControl"] = voiceControl } },
                    },
                },
            },
        })));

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
        builder.Services.AddSingleton(_push);
        builder.Services.AddSingleton(TimeProvider.System);
        builder.Services.AddSingleton(sp => new MicPrivacyState(_push, TimeProvider.System));
        builder.Services.AddSingleton(sp => new ApprovalStore(_push, NullLogger<ApprovalStore>.Instance));
        // The registry's tools and one harmless Confirm tool, so a test can reach a spoken confirmation
        builder.Services.AddSingleton(sp =>
        {
            var real = new AssistantTools(sp);
            return new AssistantTools(AssistantTools.Names.Select(name => real.Find(name)!).Append(new AssistantTool("test_confirm",
                "A test tool", JsonSerializer.Deserialize<JsonElement>("{\"type\":\"object\",\"additionalProperties\":false}"),
                Tier.Confirm, _ => Tier.Auto, (_, _) => "Run the test", (_, _, _) => Task.FromResult(new ToolResult(true, "The test ran.")))));
        });
        builder.Services.AddSingleton<IAssistantBrain>(_brain);
        builder.Services.AddSingleton<ILogger<AssistantService>>(NullLogger<AssistantService>.Instance);
        builder.Services.AddSingleton<AssistantService>();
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
        _push.Dispose();
        _cert?.Dispose();
        try { Directory.Delete(_root, true); } catch (IOException) { }
    }

    private async Task<(HttpStatusCode Status, string Body)> Send(HttpMethod method, string via, string path, HttpContent? body = null)
    {
        var (url, key) = via switch
        {
            "local" => ($"http://127.0.0.1:{_local}{path}", null),
            "usb" => ($"https://127.0.0.1:{_usbPort}{path}", UsbKey),
            _ => ($"https://127.0.0.1:{_wifi}{path}", WifiKey),
        };
        using var message = new HttpRequestMessage(method, url) { Content = body };
        if (key is not null) message.Headers.Authorization = new AuthenticationHeaderValue("Bearer", key);
        using var res = await _http!.SendAsync(message);
        return (res.StatusCode, await res.Content.ReadAsStringAsync());
    }

    private static StringContent Body(string text) =>
        new(JsonSerializer.Serialize(new { text, lang = "en-GB" }), Encoding.UTF8, "application/json");

    private Task<(HttpStatusCode Status, string Body)> Ask(string text, string mode = "review", Guid? id = null, string via = "wifi") =>
        Send(HttpMethod.Post, via, $"/api/panel-home/assistant?id={id ?? Guid.NewGuid()}&mode={mode}&conv={Guid.NewGuid()}", Body(text));

    [Theory]
    [InlineData(false, true)]
    [InlineData(true, false)]
    public async Task AssistantRoutesNeedVoiceControlAndTheAssistant(bool voiceControl, bool enabled)
    {
        Configure(voiceControl, enabled);

        Assert.Equal(HttpStatusCode.Forbidden, (await Send(HttpMethod.Get, "wifi", "/api/panel-home/assistant")).Status);
        Assert.Equal(HttpStatusCode.Forbidden, (await Ask("what time is it")).Status);
        Assert.Equal(HttpStatusCode.Forbidden,
            (await Send(HttpMethod.Post, "wifi", $"/api/panel-home/assistant-cancel?id={Guid.NewGuid()}")).Status);
        Assert.Equal(HttpStatusCode.Forbidden,
            (await Send(HttpMethod.Post, "wifi", $"/api/panel-home/assistant-confirm?id={Guid.NewGuid()}&value=yes")).Status);
        Assert.Equal(0, _brain.Asks);
    }

    [Fact]
    public async Task ConfirmRouteTakesOnlyYesOrNo()
    {
        Configure(voiceControl: true, enabled: true, mode: "direct");
        var service = _app!.Services.GetRequiredService<AssistantService>();
        var result = new TaskCompletionSource<ToolResult>(TaskCreationOptions.RunContinuationsAsynchronously);
        _brain.Script = async ct => result.SetResult(await service.RunToolAsync("test_confirm", JsonSerializer.SerializeToElement(new { }), ct));
        Assert.Equal(HttpStatusCode.Accepted, (await Ask("run the test", mode: "direct")).Status);

        var deadline = DateTime.UtcNow.AddSeconds(10);
        JsonElement? ask = null;
        while ((ask = _push.Since(0).Where(e => e.Kind == "assistant" && e.Data?.GetProperty("type").GetString() == "confirm")
                   .Select(e => e.Data).FirstOrDefault()) is null && DateTime.UtcNow < deadline)
            await Task.Delay(10);
        var id = ask!.Value.GetProperty("id").GetString();

        string Path(string query) => "/api/panel-home/assistant-confirm?" + query;
        Assert.Equal(HttpStatusCode.BadRequest, (await Send(HttpMethod.Post, "wifi", Path($"id={id}&value=maybe"))).Status);
        Assert.Equal(HttpStatusCode.BadRequest, (await Send(HttpMethod.Post, "wifi", Path($"id={id}"))).Status);
        Assert.Equal(HttpStatusCode.NotFound, (await Send(HttpMethod.Post, "wifi", Path($"id={Guid.NewGuid()}&value=yes"))).Status);
        Assert.Equal(HttpStatusCode.OK, (await Send(HttpMethod.Post, "wifi", Path($"id={id}&value=yes"))).Status);
        Assert.Equal(HttpStatusCode.NotFound, (await Send(HttpMethod.Post, "wifi", Path($"id={id}&value=no"))).Status);
        Assert.Equal(new ToolResult(true, "The test ran."), await result.Task.WaitAsync(TimeSpan.FromSeconds(10)));
    }

    [Fact]
    public async Task StatusForTheSheet()
    {
        var (status, body) = await Send(HttpMethod.Get, "usb", "/api/panel-home/assistant");

        Assert.Equal(HttpStatusCode.OK, status);
        using var json = JsonDocument.Parse(body);
        Assert.Equal("review", json.RootElement.GetProperty("mode").GetString());
        Assert.Equal(120, json.RootElement.GetProperty("followUpSeconds").GetInt32());
        Assert.True(json.RootElement.GetProperty("brain").GetProperty("ready").GetBoolean());
        Assert.Equal("Claude Code 2.1.337 ready", json.RootElement.GetProperty("brain").GetProperty("text").GetString());
    }

    [Fact]
    public async Task BodyOver16KbIs413()
    {
        var (status, _) = await Ask(new string('a', 16_400));

        Assert.Equal(HttpStatusCode.RequestEntityTooLarge, status);
        Assert.Equal(0, _brain.Asks);
    }

    [Theory]
    [InlineData("")]
    [InlineData("   ")]
    [InlineData("bell\u0007")]
    public async Task BadTextIs400(string text)
    {
        Assert.Equal(HttpStatusCode.BadRequest, (await Ask(text)).Status);
        Assert.Equal(0, _brain.Asks);
    }

    [Fact]
    public async Task TextOver2000CharactersIs400()
    {
        Assert.Equal(HttpStatusCode.BadRequest, (await Ask(new string('a', 2001))).Status);
        Assert.Equal(0, _brain.Asks);
    }

    [Fact]
    public async Task UnknownModeIs400()
    {
        Assert.Equal(HttpStatusCode.BadRequest, (await Ask("what time is it", mode: "auto")).Status);
    }

    [Fact]
    public async Task DirectModeIsRefusedWhenOff()
    {
        var (status, body) = await Ask("what time is it", mode: "direct");

        Assert.Equal(HttpStatusCode.Conflict, status);
        Assert.Contains("Direct mode is off.", body);
        Assert.Equal(0, _brain.Asks);
    }

    [Fact]
    public async Task ATurnStartsWith202()
    {
        var id = Guid.NewGuid();
        var (status, body) = await Ask("what\ttime is it\nnow", id: id, via: "usb");

        Assert.Equal(HttpStatusCode.Accepted, status);
        using var json = JsonDocument.Parse(body);
        Assert.Equal(id.ToString(), json.RootElement.GetProperty("turn").GetString());
        await _brain.Asked.Task.WaitAsync(TimeSpan.FromSeconds(10));
        Assert.Equal("what\ttime is it\nnow", _brain.LastText);
    }

    [Fact]
    public async Task DirectModeStartsWhenOn()
    {
        Configure(voiceControl: true, enabled: true, mode: "direct");

        Assert.Equal(HttpStatusCode.Accepted, (await Ask("what time is it", mode: "direct")).Status);
    }

    [Fact]
    public async Task ARepeatedTurnIdRunsOnce()
    {
        var id = Guid.NewGuid();
        Assert.Equal(HttpStatusCode.Accepted, (await Ask("what time is it", id: id)).Status);
        await _brain.Asked.Task.WaitAsync(TimeSpan.FromSeconds(10));
        Assert.Equal(HttpStatusCode.Accepted, (await Ask("what time is it", id: id)).Status);

        await Task.Delay(100);
        Assert.Equal(1, _brain.Asks);
    }

    [Fact]
    public async Task CancelKnowsOnlyTheRunningTurn()
    {
        var id = Guid.NewGuid();
        Assert.Equal(HttpStatusCode.NotFound,
            (await Send(HttpMethod.Post, "wifi", $"/api/panel-home/assistant-cancel?id={id}")).Status);
        Assert.Equal(HttpStatusCode.Accepted, (await Ask("what time is it", id: id)).Status);
        await _brain.Asked.Task.WaitAsync(TimeSpan.FromSeconds(10));

        Assert.Equal(HttpStatusCode.OK, (await Send(HttpMethod.Post, "wifi", $"/api/panel-home/assistant-cancel?id={id}")).Status);
        Assert.Equal(HttpStatusCode.NotFound, (await Send(HttpMethod.Post, "wifi", $"/api/panel-home/assistant-cancel?id={id}")).Status);
    }

    [Fact]
    public async Task SettingsStatusIsLocalOnly()
    {
        Assert.NotEqual(HttpStatusCode.OK, (await Send(HttpMethod.Get, "wifi", "/api/settings/assistant")).Status);
        Assert.NotEqual(HttpStatusCode.OK, (await Send(HttpMethod.Get, "usb", "/api/settings/assistant")).Status);

        var (status, body) = await Send(HttpMethod.Get, "local", "/api/settings/assistant");
        Assert.Equal(HttpStatusCode.OK, status);
        using var json = JsonDocument.Parse(body);
        Assert.False(json.RootElement.GetProperty("privacy").GetProperty("on").GetBoolean());
        var brain = json.RootElement.GetProperty("brain");
        Assert.True(brain.GetProperty("ready").GetBoolean());
        Assert.Equal("Claude Code 2.1.337 ready", brain.GetProperty("text").GetString());
    }

    [Fact]
    public async Task SettingsStatusListsTheTools()
    {
        var (_, body) = await Send(HttpMethod.Get, "local", "/api/settings/assistant");

        using var json = JsonDocument.Parse(body);
        var tools = json.RootElement.GetProperty("tools").EnumerateArray()
            .Select(t => (t.GetProperty("name").GetString(), t.GetProperty("default").GetString())).ToList();
        Assert.Equal(AssistantTools.Names, tools.Select(t => t.Item1));
        Assert.Contains(("set_volume", "auto"), tools);
        Assert.Contains(("run_shortcut", "confirm"), tools);
    }

    /// <summary>A brain that holds each turn until it is cancelled.</summary>
    private sealed class HoldingBrain : IAssistantBrain
    {
        private int _asks;
        public int Asks => _asks;
        public string? LastText;
        public TaskCompletionSource Asked { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public BrainStatus Status => new(true, "Claude Code 2.1.337 ready");
        /// <summary>Runs in the brain phase of each turn, before the hold (a test's tool call).</summary>
        public Func<CancellationToken, Task>? Script;

        public async IAsyncEnumerable<BrainEvent> AskAsync(string text, Guid conversation,
            [System.Runtime.CompilerServices.EnumeratorCancellation] CancellationToken ct)
        {
            LastText = text;
            Interlocked.Increment(ref _asks);
            Asked.TrySetResult();
            if (Script is { } script) await script(ct);
            await Task.Delay(Timeout.Infinite, ct);
            yield break;
        }
    }
}
