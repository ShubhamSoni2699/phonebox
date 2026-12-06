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
        Assert.Equal(expected, tools.Visible(new AssistantConfig()).Take(expected.Length).Select(t => (t.Name, t.Default)));
        Assert.Equal(expected.Select(t => t.Name), AssistantTools.Names.Take(expected.Length));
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

    [Fact]
    public void PhaseFiveToolsHaveTheirTiers()
    {
        using var services = new ServiceCollection().BuildServiceProvider();
        var tools = new AssistantTools(services);
        (string Name, Tier Tier)[] expected =
        [
            ("send_ai_followup", Tier.Confirm), ("speaker_volume", Tier.Auto), ("speaker_skip", Tier.Auto), ("announce", Tier.Confirm),
            ("ai_task_background", Tier.Confirm), ("docker_action", Tier.Tap), ("kill_process", Tier.Tap), ("type_on_laptop", Tier.Confirm),
        ];
        Assert.Equal(expected.Select(t => t.Name), AssistantTools.Names.Skip(11));
        Assert.Equal(expected, expected.Select(t => (t.Name, tools.Find(t.Name)!.Default)));
    }

    [Theory]
    [InlineData("docker_action", """{"container":"a1b2c3d4e5f6","action":"restart"}""", "auto")]
    [InlineData("docker_action", """{"container":"a1b2c3d4e5f6","action":"start"}""", "confirm")]
    [InlineData("kill_process", """{"name":"firefox"}""", "auto")]
    [InlineData("kill_process", """{"pid":4242}""", "confirm")]
    public void DockerAndKillCannotGoBelowTap(string name, string input, string setting)
    {
        using var services = new ServiceCollection().BuildServiceProvider();
        var tools = new AssistantTools(services);
        var cfg = new AssistantConfig { Tiers = new() { [name] = setting } };
        Assert.Equal(Tier.Tap, tools.TierFor(tools.Find(name)!, Json(input), cfg));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task AnnounceIsHiddenWithoutTts(bool tts)
    {
        await using var ha = new HaFixture(tts);
        Assert.True((await ha.Call("ha_states", Json("{}"))).Ok); // a states read: it finds the text-to-speech engine, or none
        Assert.Equal(tts, ha.Tools.Visible(new AssistantConfig()).Any(t => t.Name == "announce"));
    }

    [Fact]
    public void AnnounceIsHiddenWithoutHomeAssistant()
    {
        using var services = new ServiceCollection().BuildServiceProvider();
        Assert.DoesNotContain(new AssistantTools(services).Visible(new AssistantConfig()), t => t.Name == "announce");
    }

    [Fact]
    public async Task SendAiFollowupNeedsALiveSession()
    {
        await using var services = new ServiceCollection()
            .AddSingleton(_ => new SessionMonitor(NullLogger<SessionMonitor>.Instance))
            .BuildServiceProvider();
        var result = await new AssistantTools(services).Find("send_ai_followup")!.Run(
            Json("""{"session":"phonebox","text":"run the tests"}"""), new TurnScope(new AgentConfig(), new WidgetConfig()), CancellationToken.None);
        Assert.False(result.Ok);
        Assert.Equal("That session is no longer available.", result.Text);
    }

    [Fact]
    public async Task SpeakerVolumeUsesTheWidgetCheck()
    {
        await using var ha = new HaFixture();
        var result = await ha.Call("speaker_volume", Json("""{"entity":"media_player.wifi","level":40}"""));
        Assert.True(result.Ok, result.Text);
        var call = Assert.Single(ha.Requests);
        Assert.Equal(("POST", "/api/services/media_player/volume_set"), (call.Method, call.Path));
        Assert.Contains("\"volume_level\":0.4", call.Body);

        Assert.False((await ha.Call("speaker_volume", Json("""{"entity":"media_player.no_control","level":40}"""))).Ok);
        Assert.Single(ha.Requests);
    }

    [Fact]
    public async Task SpeakerSkipUsesTheWidgetCheck()
    {
        await using var ha = new HaFixture();
        var result = await ha.Call("speaker_skip", Json("""{"entity":"media_player.wifi","direction":"prev"}"""));
        Assert.True(result.Ok, result.Text);
        var call = Assert.Single(ha.Requests);
        Assert.Equal(("POST", "/api/services/media_player/media_previous_track"), (call.Method, call.Path));
        Assert.Equal("media_player.wifi", Json(call.Body).GetProperty("entity_id").GetString());

        Assert.False((await ha.Call("speaker_skip", Json("""{"entity":"media_player.no_control","direction":"next"}"""))).Ok);
        Assert.Single(ha.Requests);
    }

    [Fact]
    public async Task AnnounceCallsTtsSpeak()
    {
        await using var ha = new HaFixture(tts: true);
        var result = await ha.Call("announce", Json("""{"text":"Dinner is ready","target":"media_player.wifi"}"""));
        Assert.True(result.Ok, result.Text);
        var call = Assert.Single(ha.Requests, r => r.Path.StartsWith("/api/services/", StringComparison.Ordinal));
        Assert.Equal(("POST", "/api/services/tts/speak"), (call.Method, call.Path));
        var body = Json(call.Body);
        Assert.Equal("tts.home", body.GetProperty("entity_id").GetString());
        Assert.Equal("media_player.wifi", body.GetProperty("media_player_entity_id").GetString());
        Assert.Equal("Dinner is ready", body.GetProperty("message").GetString());

        // a speaker that its widget does not let the phone control
        Assert.False((await ha.Call("announce", Json("""{"text":"Dinner is ready","target":"media_player.no_control"}"""))).Ok);
        Assert.Single(ha.Requests, r => r.Path.StartsWith("/api/services/", StringComparison.Ordinal));
    }

    [Fact]
    public async Task AnnounceRefusesWithoutTts()
    {
        await using var ha = new HaFixture();
        Assert.False((await ha.Call("announce", Json("""{"text":"Dinner is ready","target":"media_player.wifi"}"""))).Ok);
        Assert.DoesNotContain(ha.Requests, r => r.Path.StartsWith("/api/services/", StringComparison.Ordinal));
    }

    [Fact]
    public async Task BackgroundTaskEndsWithANotice()
    {
        var dir = Directory.CreateTempSubdirectory("pb-background-");
        try
        {
            var project = Directory.CreateDirectory(Path.Combine(dir.FullName, "phonebox")).FullName;
            var release = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            var runs = new ConcurrentQueue<(string Cwd, string Prompt)>();
            await using var services = new ServiceCollection()
                .AddSingleton(_ => new PushStore(NullLogger<PushStore>.Instance))
                .AddSingleton(sp => new BackgroundTasks(sp.GetRequiredService<PushStore>(), NullLogger<BackgroundTasks>.Instance)
                {
                    Executable = () => "/opt/fake/claude",
                    Runner = async (_, cwd, prompt, ct) =>
                    {
                        runs.Enqueue((cwd, prompt));
                        await release.Task.WaitAsync(ct);
                        return "All tests passed. 12 files.";
                    },
                })
                .BuildServiceProvider();
            var widget = new WidgetConfig();
            widget.Set("voiceWorkspace", project);
            var result = await new AssistantTools(services).Find("ai_task_background")!.Run(
                Json("""{"prompt":"run the tests","workspace":"project"}"""), new TurnScope(new AgentConfig(), widget), CancellationToken.None);
            Assert.True(result.Ok, result.Text); // at once: the run goes on after the turn

            var push = services.GetRequiredService<PushStore>();
            Assert.DoesNotContain(push.Since(0), e => e.Kind == "assistant");
            release.SetResult();
            await services.GetRequiredService<BackgroundTasks>().Current.WaitAsync(TimeSpan.FromSeconds(10));
            var notice = Assert.Single(push.Since(0), e => e.Kind == "assistant").Data!.Value;
            Assert.Equal("notice", notice.GetProperty("type").GetString());
            Assert.Equal("phonebox: All tests passed.", notice.GetProperty("text").GetString());
            Assert.False(notice.TryGetProperty("turn", out _));
            Assert.Equal([(project, "run the tests")], runs);
        }
        finally { dir.Delete(recursive: true); }
    }

    [Theory]
    [InlineData("All tests passed. 12 files.", "All tests passed.")]
    [InlineData("Done!\nThe build is green.", "Done!")]
    [InlineData("Version 2.5 is out", "Version 2.5 is out")]
    [InlineData("  ", "")]
    public void FirstSentenceEndsAtTheFirstStop(string text, string expected) =>
        Assert.Equal(expected, BackgroundTasks.FirstSentence(text));

    // The owner's own settings can select a mode that runs tools with no prompt ("auto"): the run asks for each one.
    [Fact]
    public void BackgroundTaskAsksForEachPermission() =>
        Assert.Equal(["-p", "--output-format", "json", "--permission-mode", "default", "--", "Tidy the notes"],
            BackgroundTasks.Args("Tidy the notes"));

    private const string DockerPs = "{\"ID\":\"a1b2c3d4e5f6\",\"Image\":\"redis:7\",\"Names\":\"cache-1\",\"State\":\"running\",\"Status\":\"Up 5 minutes\"}\n";

    [Fact]
    public async Task DockerActionUsesTheMonitor()
    {
        var dir = Directory.CreateTempSubdirectory("pb-docker-tool-");
        try
        {
            var path = Path.Combine(dir.FullName, "config.json");
            File.WriteAllText(path, JsonSerializer.Serialize(new { pages = new object[] { new { id = "p1", title = "Main", enabled = true,
                widgets = new object[] { new { id = "d1", type = "docker", x = 0, y = 0, w = 6, h = 4, options = new { control = true } } } } } }));
            var store = new ConfigStore(path);
            var actions = new ConcurrentQueue<string>();
            var docker = new DockerMonitor(store, NullLogger<DockerMonitor>.Instance)
            {
                CliOverride = "docker",
                RunnerOverride = async (_, _, args) =>
                {
                    await Task.Yield();
                    if (args is ["ps", ..]) return (0, DockerPs, "");
                    if (args is ["start" or "stop" or "restart", ..]) actions.Enqueue(string.Join(' ', args));
                    return (0, "", "");
                },
            };
            await using var services = new ServiceCollection().AddSingleton(store).AddSingleton(docker).BuildServiceProvider();
            var tool = new AssistantTools(services).Find("docker_action")!;
            var scope = new TurnScope(store.Get(), new WidgetConfig());
            var result = await tool.Run(Json("""{"container":"a1b2c3d4e5f6","action":"restart"}"""), scope, CancellationToken.None);
            Assert.True(result.Ok, result.Text);
            Assert.Equal(["restart a1b2c3d4e5f6"], actions);
            // the name that the Docker widget shows works too
            Assert.True((await tool.Run(Json("""{"container":"cache-1","action":"stop"}"""), scope, CancellationToken.None)).Ok);
            Assert.Equal(["restart a1b2c3d4e5f6", "stop a1b2c3d4e5f6"], actions);
        }
        finally { dir.Delete(recursive: true); }
    }

    [Theory]
    [InlineData("{}")]
    [InlineData("""{"pid":1,"name":"x"}""")]
    public async Task KillProcessNeedsPidOrName(string input)
    {
        await using var kill = new KillFixture(allowKill: true);
        var result = await kill.Call(Json(input));
        Assert.False(result.Ok);
        Assert.Equal("Give either a pid or a name.", result.Text);
    }

    [Fact]
    public async Task KillProcessFollowsTheSettingAndTheProtectedList()
    {
        await using (var off = new KillFixture(allowKill: false))
        {
            var refused = await off.Call(Json("""{"name":"kernel_task"}"""));
            Assert.False(refused.Ok);
            Assert.StartsWith("Terminating processes is disabled in the settings", refused.Text);
        }
        await using var on = new KillFixture(allowKill: true);
        var result = await on.Call(Json("""{"name":"kernel_task"}"""));
        Assert.False(result.Ok);
        Assert.Contains("protected", result.Text, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public async Task TypeOnLaptopTypesThroughTheDictationPath()
    {
        await using var typing = new TypingFixture();
        var result = await typing.Call(Json("""{"text":"meeting moved to three"}"""));
        Assert.True(result.Ok, result.Text);
        Assert.Equal(["meeting moved to three "], typing.Typed);
        Assert.Empty(typing.Keys); // never Enter, even with the dictation widget's Enter option on
    }

    [Fact]
    public async Task TypeOnLaptopRefusesControlCharacters()
    {
        await using var typing = new TypingFixture();
        Assert.False((await typing.Call(Json("{\"text\":\"a\\u001bb\"}"))).Ok);
        Assert.Empty(typing.Typed);
        Assert.Empty(typing.Keys);
    }

    private sealed class KillFixture : IAsyncDisposable
    {
        private readonly DirectoryInfo _dir = Directory.CreateTempSubdirectory("pb-kill-tool-");
        private readonly ServiceProvider _services;
        private readonly ConfigStore _store;

        public KillFixture(bool allowKill)
        {
            var path = Path.Combine(_dir.FullName, "config.json");
            File.WriteAllText(path, JsonSerializer.Serialize(new { pages = new object[] { new { id = "p1", title = "Main", enabled = true,
                widgets = new object[] { new { id = "pr", type = "processes", x = 0, y = 0, w = 6, h = 4, options = new { allowKill } } } } } }));
            _store = new ConfigStore(path);
            _services = new ServiceCollection()
                .AddSingleton(_store)
                .AddSingleton(_ => new ProcessMonitor(NullLogger<ProcessMonitor>.Instance, new SessionMonitor(NullLogger<SessionMonitor>.Instance)))
                .BuildServiceProvider();
        }

        public Task<ToolResult> Call(JsonElement input) => new AssistantTools(_services).Find("kill_process")!
            .Run(input, new TurnScope(_store.Get(), new WidgetConfig()), CancellationToken.None);

        public async ValueTask DisposeAsync()
        {
            await _services.DisposeAsync();
            _dir.Delete(recursive: true);
        }
    }

    private sealed class TypingFixture : IAsyncDisposable
    {
        private readonly DirectoryInfo _dir = Directory.CreateTempSubdirectory("pb-type-tool-");
        private readonly ServiceProvider _services;
        private readonly ConfigStore _store;
        public ConcurrentQueue<string> Typed { get; } = new();
        public ConcurrentQueue<string> Keys { get; } = new();

        public TypingFixture()
        {
            var path = Path.Combine(_dir.FullName, "config.json");
            File.WriteAllText(path, JsonSerializer.Serialize(new { pages = new object[] { new { id = "p", title = "P", enabled = true,
                widgets = new object[] { new { id = "d", type = "dictate", x = 0, y = 0, w = 4, h = 3, options = new { control = true, enter = true } } } } } }));
            _store = new ConfigStore(path);
            _services = new ServiceCollection()
                .AddSingleton(_store)
                .AddSingleton(_ => new Dictation(_store, NullLogger<Dictation>.Instance)
                {
                    TypeText = (text, _) => { Typed.Enqueue(text); return true; },
                    SendCombo = combo => { Keys.Enqueue(string.Join("+", combo)); return true; },
                    Focused = () => new FocusedApp("notepad", false),
                    CheckElevation = true,
                    AgentElevated = false,
                })
                .BuildServiceProvider();
        }

        public Task<ToolResult> Call(JsonElement input) => new AssistantTools(_services).Find("type_on_laptop")!
            .Run(input, new TurnScope(_store.Get(), new WidgetConfig()), CancellationToken.None);

        public async ValueTask DisposeAsync()
        {
            await _services.DisposeAsync();
            _dir.Delete(recursive: true);
        }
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

        private readonly bool _tts;

        public HaFixture(bool tts = false)
        {
            _tts = tts;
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
                        Widget("speaker", "ha-player", ("media_player.desk", true), ("media_player.wifi", true), ("media_player.no_control", false)),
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

        public AssistantTools Tools => _tools;

        public Task<ToolResult> Call(string tool, JsonElement input, AgentConfig? config = null) => _tools.Find(tool)!
            .Run(input, new TurnScope(config ?? _store.Get(), new WidgetConfig()), CancellationToken.None);

        public string Describe(string tool, JsonElement input) => _tools.Find(tool)!.Describe(input, new TurnScope(_store.Get(), new WidgetConfig()));

        private async Task Serve()
        {
            // a text-to-speech engine is an entity of its own; it is in no widget
            var tts = _tts ? """{"entity_id":"tts.home","state":"unknown","attributes":{"friendly_name":"Home voice"}},""" : "";
            var states = "[" + tts + """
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
