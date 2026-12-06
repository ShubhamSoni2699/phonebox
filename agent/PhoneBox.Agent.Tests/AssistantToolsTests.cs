using System.Collections.Concurrent;
using System.Net;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using PhoneBox.Agent;
using Xunit;

namespace PhoneBox.Agent.Tests;

public sealed class AssistantToolsTests
{
    private static JsonElement Json(string value)
    {
        using var doc = JsonDocument.Parse(value);
        return doc.RootElement.Clone();
    }

    [Fact]
    public void V1ToolsHaveTheSpecDefaultTiers()
    {
        using var services = new ServiceCollection().BuildServiceProvider();
        var tools = new AssistantTools(services);
        (string Name, Tier Tier)[] expected =
        [
            ("get_status", Tier.Auto), ("now_playing", Tier.Auto), ("media_control", Tier.Auto), ("set_volume", Tier.Auto),
            ("run_shortcut", Tier.Confirm), ("list_ai_sessions", Tier.Auto), ("start_ai_task", Tier.Confirm),
            ("calendar_today", Tier.Auto), ("ha_states", Tier.Auto), ("ha_switch", Tier.Confirm), ("service_status", Tier.Auto),
        ];
        Assert.Equal(expected, tools.Visible(new AssistantConfig()).Select(t => (t.Name, t.Default)));
        Assert.Equal(expected.Select(t => t.Name), AssistantTools.Names);
        Assert.Null(tools.Find("unknown"));
    }

    [Theory]
    [InlineData("light.desk", "auto", Tier.Auto)]
    [InlineData("lock.front", "auto", Tier.Tap)]
    [InlineData("cover.garage", "confirm", Tier.Tap)]
    [InlineData("siren.hall", "auto", Tier.Tap)]
    [InlineData("lock.front", "off", Tier.Off)]
    public void TierSettingCannotGoBelowTheFloor(string entity, string setting, Tier expected)
    {
        using var services = new ServiceCollection().BuildServiceProvider();
        var tools = new AssistantTools(services);
        var cfg = new AssistantConfig { Tiers = new() { ["ha_switch"] = setting } };
        var input = JsonSerializer.SerializeToElement(new { entity, on = true });
        Assert.Equal(expected, tools.TierFor(tools.Find("ha_switch")!, input, cfg));
    }

    [Fact]
    public void OffHidesATool()
    {
        using var services = new ServiceCollection().BuildServiceProvider();
        var tools = new AssistantTools(services);
        var tool = tools.Find("set_volume")!;
        var cfg = new AssistantConfig { Tiers = new() { [tool.Name] = "off" } };
        Assert.DoesNotContain(tool, tools.Visible(cfg));
        Assert.Equal(Tier.Off, tools.TierFor(tool, Json("""{"level":30}"""), cfg));
    }

    [Fact]
    public void UnavailableToolIsHidden()
    {
        using var services = new ServiceCollection().BuildServiceProvider();
        var tool = new AssistantTools(services).Find("get_status")! with { Available = () => false };
        Assert.Empty(new AssistantTools([tool]).Visible(new AssistantConfig()));
    }

    [Theory]
    [InlineData("set_volume", """{"level":140}""", false)]
    [InlineData("set_volume", """{"level":-1}""", false)]
    [InlineData("set_volume", """{"level":"loud"}""", false)]
    [InlineData("set_volume", """{"level":30,"x":1}""", false)]
    [InlineData("set_volume", """{"level":1,"level":30}""", false)]
    [InlineData("set_volume", """{"level":30.5}""", false)]
    [InlineData("set_volume", """{"level":30}""", true)]
    [InlineData("set_volume", "{}", false)]
    [InlineData("get_status", "[]", false)]
    [InlineData("get_status", """{"unknown":null}""", false)]
    [InlineData("get_status", "{}", true)]
    [InlineData("media_control", """{"action":"play"}""", false)]
    [InlineData("media_control", """{"action":"prev"}""", true)]
    [InlineData("ha_switch", """{"entity":"light.desk","on":"true"}""", false)]
    [InlineData("ha_switch", """{"entity":"light.desk","on":false}""", true)]
    [InlineData("start_ai_task", """{"client":"gpt","prompt":"Review the tests"}""", false)]
    [InlineData("start_ai_task", """{"client":"codex","prompt":"Review the tests","workspace":"system"}""", false)]
    [InlineData("start_ai_task", """{"client":"codex","prompt":"Review the tests"}""", true)]
    public void ValidateFindsTheProblem(string name, string input, bool valid)
    {
        using var services = new ServiceCollection().BuildServiceProvider();
        var tools = new AssistantTools(services);
        Assert.Equal(valid, AssistantTools.Validate(tools.Find(name)!, Json(input)) is null);
    }

    [Fact]
    public void ValidateEnforcesMaximumStringLength()
    {
        using var services = new ServiceCollection().BuildServiceProvider();
        var tool = new AssistantTools(services).Find("run_shortcut")!;
        Assert.Null(AssistantTools.Validate(tool, JsonSerializer.SerializeToElement(new { name = new string('x', 100) })));
        Assert.NotNull(AssistantTools.Validate(tool, JsonSerializer.SerializeToElement(new { name = new string('x', 101) })));
    }

    [Theory]
    [InlineData("gpt", "Review the tests")]
    [InlineData("codex", "\u001b[31mReview the tests")]
    public async Task StartTaskKeepsTheRouteChecks(string client, string prompt)
    {
        using var sessions = new SessionMonitor(NullLogger<SessionMonitor>.Instance);
        var result = await PanelHome.StartTaskAsync(new WidgetConfig(), new PanelHome.VoiceTask(client, prompt, "home", null), sessions);
        Assert.Equal((false, "Choose a client and review the transcript."), result);
    }

    [Fact]
    public async Task EmptySourcesGiveShortSentences()
    {
        var cfg = new AgentConfig();
        var store = new ConfigStore("unused.json");
        using var services = new ServiceCollection()
            .AddSingleton(_ => new SessionMonitor(NullLogger<SessionMonitor>.Instance))
            .AddSingleton(_ => new CalendarMonitor(store, NullLogger<CalendarMonitor>.Instance))
            .AddSingleton(TimeProvider.System)
            .BuildServiceProvider();
        var tools = new AssistantTools(services);
        var scope = new TurnScope(cfg, new WidgetConfig());
        Assert.Equal(new ToolResult(true, "No AI sessions are running."),
            await tools.Find("list_ai_sessions")!.Run(Json("{}"), scope, CancellationToken.None));
        Assert.Equal(new ToolResult(true, "You have no more events today."),
            await tools.Find("calendar_today")!.Run(Json("{}"), scope, CancellationToken.None));
    }

    [Theory]
    [InlineData("light.unlisted")]
    [InlineData("light.read_only")]
    [InlineData("light.disabled_page")]
    public async Task HaSwitchRefusesAnEntityThatNoWidgetAllows(string entity)
    {
        await using var ha = new HaFixture();
        var result = await ha.Call("ha_switch", JsonSerializer.SerializeToElement(new { entity, on = true }));
        Assert.False(result.Ok);
        Assert.Empty(ha.Requests);
    }

    [Fact]
    public async Task HaSwitchUsesTheExistingServiceForAnAllowedEntity()
    {
        await using var ha = new HaFixture();
        Assert.True((await ha.Call("ha_switch", Json("""{"entity":"light.desk","on":false}"""))).Ok);
        var request = Assert.Single(ha.Requests);
        Assert.Equal(("POST", "/api/services/homeassistant/turn_off"), (request.Method, request.Path));
        Assert.Equal("light.desk", Json(request.Body).GetProperty("entity_id").GetString());
    }

    [Theory]
    [InlineData("lock.front", true, "Lock", "lock/lock")]
    [InlineData("lock.front", false, "Unlock", "lock/unlock")]
    [InlineData("cover.garage", true, "Open", "cover/open_cover")]
    [InlineData("cover.garage", false, "Close", "cover/close_cover")]
    [InlineData("media_player.desk", false, "Pause", "media_player/media_pause")]
    public async Task HaSwitchDescribesAndSendsTheEntityAction(string entity, bool on, string verb, string service)
    {
        await using var ha = new HaFixture();
        var input = JsonSerializer.SerializeToElement(new { entity, on });
        Assert.Equal($"{verb} {entity}", ha.Describe("ha_switch", input));
        Assert.True((await ha.Call("ha_switch", input)).Ok);
        Assert.Equal($"/api/services/{service}", Assert.Single(ha.Requests).Path);
    }

    [Fact]
    public async Task HaSwitchRefusesAConnectionChangedSinceTheTurnStarted()
    {
        await using var ha = new HaFixture();
        var pending = new AgentConfig { HomeAssistant = new HomeAssistantConfig { Url = "http://previous.invalid", Token = "old-fixture" } };
        var result = await ha.Call("ha_switch", Json("""{"entity":"light.desk","on":false}"""), pending);
        Assert.False(result.Ok);
        Assert.Empty(ha.Requests);
    }

    [Fact]
    public async Task HaStatesReadsEnabledSwitchAndSpeakerWidgets()
    {
        await using var ha = new HaFixture();
        var result = await ha.Call("ha_states", Json("{}"));
        Assert.True(result.Ok);
        Assert.Contains("Desk lamp", result.Text);
        Assert.Contains("Speaker", result.Text);
        Assert.DoesNotContain("Disabled page", result.Text);
        Assert.DoesNotContain("Presence", result.Text);
        Assert.Equal("/api/states", Assert.Single(ha.Requests).Path);
    }

    private sealed class HaFixture : IAsyncDisposable
    {
        private readonly DirectoryInfo _dir = Directory.CreateTempSubdirectory("pb-assistant-tools-");
        private readonly HttpListener _server = TestPorts.Listen();
        private readonly ServiceProvider _services;
        private readonly ConfigStore _store;
        private readonly AssistantTools _tools;
        private readonly Task _serverLoop;
        public ConcurrentQueue<(string Method, string Path, string Body)> Requests { get; } = new();

        public HaFixture()
        {
            static WidgetConfig Widget(string id, string type, params (string Id, bool Control)[] items)
            {
                var widget = new WidgetConfig { Id = id, Type = type };
                widget.Set("items", items.Select(i => new { id = i.Id, control = i.Control }));
                return widget;
            }

            var path = Path.Combine(_dir.FullName, "config.json");
            var cfg = new AgentConfig
            {
                HomeAssistant = new HomeAssistantConfig { Url = _server.Prefixes.Single(), Token = "fixture" },
                Pages =
                [
                    new PageConfig { Id = "home", Title = "Home", Widgets =
                    [
                        Widget("switches", "ha", ("light.desk", true), ("light.read_only", false), ("lock.front", true), ("cover.garage", true)),
                        Widget("speaker", "ha-player", ("media_player.desk", true)),
                        Widget("people", "ha-people", ("person.desk", false)),
                    ] },
                    new PageConfig { Id = "hidden", Title = "Hidden", Enabled = false,
                        Widgets = [Widget("hidden", "ha", ("light.disabled_page", true))] },
                ],
            };
            File.WriteAllText(path, JsonSerializer.Serialize(cfg, ConfigStore.WriteOpts));
            _store = new ConfigStore(path);
            _services = new ServiceCollection()
                .AddSingleton(_store)
                .AddSingleton(_ => new HomeAssistant(_store, NullLogger<HomeAssistant>.Instance))
                .AddSingleton<AssistantTools>()
                .BuildServiceProvider();
            _tools = _services.GetRequiredService<AssistantTools>();
            _serverLoop = Serve();
        }

        public Task<ToolResult> Call(string tool, JsonElement input, AgentConfig? config = null) => _tools.Find(tool)!
            .Run(input, new TurnScope(config ?? _store.Get(), new WidgetConfig()), CancellationToken.None);

        public string Describe(string tool, JsonElement input) => _tools.Find(tool)!.Describe(input, new TurnScope(_store.Get(), new WidgetConfig()));

        private async Task Serve()
        {
            const string states = """
                [
                  {"entity_id":"light.desk","state":"on","attributes":{"friendly_name":"Desk lamp"}},
                  {"entity_id":"light.read_only","state":"off","attributes":{"friendly_name":"Read only lamp"}},
                  {"entity_id":"light.disabled_page","state":"on","attributes":{"friendly_name":"Disabled page"}},
                  {"entity_id":"media_player.desk","state":"playing","attributes":{"friendly_name":"Speaker"}},
                  {"entity_id":"person.desk","state":"home","attributes":{"friendly_name":"Presence"}}
                ]
                """;
            while (true)
            {
                HttpListenerContext request;
                try { request = await _server.GetContextAsync(); }
                catch (Exception e) when (e is HttpListenerException or ObjectDisposedException) { return; }
                using var reader = new StreamReader(request.Request.InputStream);
                var path = request.Request.Url!.AbsolutePath;
                Requests.Enqueue((request.Request.HttpMethod, path, await reader.ReadToEndAsync()));
                var payload = System.Text.Encoding.UTF8.GetBytes(path == "/api/states" ? states : "[]");
                request.Response.StatusCode = request.Request.Headers["Authorization"] == "Bearer fixture" ? 200 : 401;
                request.Response.ContentType = "application/json";
                await request.Response.OutputStream.WriteAsync(payload);
                request.Response.Close();
            }
        }

        public async ValueTask DisposeAsync()
        {
            _server.Close();
            await _serverLoop;
            await _services.DisposeAsync();
            _dir.Delete(recursive: true);
        }
    }
}
