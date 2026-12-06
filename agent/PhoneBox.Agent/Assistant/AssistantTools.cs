using System.Text.Json;

namespace PhoneBox.Agent;

public enum Tier { Off, Auto, Confirm, Tap }
public sealed record ToolResult(bool Ok, string Text);
public sealed record TurnScope(AgentConfig Config, WidgetConfig HomeWidget);
public sealed record AssistantTool(string Name, string Description, JsonElement Schema, Tier Default,
    Func<JsonElement, Tier> Floor, Func<JsonElement, TurnScope, string> Describe,
    Func<JsonElement, TurnScope, CancellationToken, Task<ToolResult>> Run, Func<bool>? Available = null);

public sealed class AssistantTools
{
    private const string EmptySchema = """{"type":"object","additionalProperties":false}""";

    // Derive the settings' names and the runtime tools from the same registrations. Services are resolved on use.
    private static readonly (string Name, Func<IServiceProvider, AssistantTool> Bind)[] BuiltIns =
    [
        Register("get_status", "Read the laptop's CPU, memory, battery and uptime",
            (sp, _, _, _) => Task.FromResult(LaptopStatus(sp))),
        Register("now_playing", "Read the laptop's current media playback",
            (sp, _, _, _) => Task.FromResult(NowPlaying(sp))),
        Register("media_control", "Play, pause or change tracks on the laptop", ControlMedia,
            """
            {"type":"object","properties":{"action":{"type":"string","enum":["playpause","next","prev"]}},
             "required":["action"],"additionalProperties":false}
            """,
            describe: (_, input, _) => StringArg(input, "action") switch
            {
                "next" => "Skip to the next track",
                "prev" => "Go back to the previous track",
                _ => "Toggle media playback",
            }),
        Register("set_volume", "Set the laptop volume from 0 to 100",
            (sp, input, _, _) => Task.FromResult(SetVolume(sp, input.GetProperty("level").GetInt32())),
            """
            {"type":"object","properties":{"level":{"type":"integer","minimum":0,"maximum":100}},
             "required":["level"],"additionalProperties":false}
            """,
            describe: (_, input, _) => $"Set the laptop volume to {input.GetProperty("level").GetInt32()} %"),
        Register("run_shortcut", "Run a configured laptop shortcut by its label",
            (sp, input, scope, _) => Task.FromResult(RunShortcut(sp, scope.Config, StringArg(input, "name"))),
            """
            {"type":"object","properties":{"name":{"type":"string","maxLength":100}},
             "required":["name"],"additionalProperties":false}
            """,
            Tier.Confirm, (_, input, _) => $"Run the shortcut {StringArg(input, "name").Trim()}"),
        Register("list_ai_sessions", "List Claude Code, Codex and Antigravity sessions and their states",
            (sp, _, _, _) => Task.FromResult(ListSessions(sp))),
        Register("start_ai_task", "Start a task in Claude Code, Codex or Antigravity in a laptop terminal", StartAiTask,
            """
            {"type":"object","properties":{"client":{"type":"string","enum":["claude","codex","agy"]},
             "prompt":{"type":"string","maxLength":2000},"workspace":{"type":"string","enum":["home","project"]}},
             "required":["client","prompt"],"additionalProperties":false}
            """,
            Tier.Confirm, (_, input, _) =>
            {
                var client = ClientName(StringArg(input, "client"));
                var prompt = StringArg(input, "prompt").Trim();
                var preview = prompt.Length <= 60 ? prompt : prompt[..60] + "…";
                return $"Start a {client} task: {preview}";
            }),
        Register("calendar_today", "Read the remaining events on today's calendar",
            (sp, _, _, _) => Task.FromResult(CalendarToday(sp))),
        Register("ha_states", "Read states of Home Assistant entities in the enabled switch and speaker widgets", ReadHomeStates),
        Register("ha_switch", "Control a Home Assistant entity when its widget allows switching", SwitchHomeEntity,
            """
            {"type":"object","properties":{"entity":{"type":"string","maxLength":255},
             "on":{"type":"boolean","description":"True turns on, locks, opens a cover or plays. False turns off, unlocks, closes a cover or pauses."}},
             "required":["entity","on"],"additionalProperties":false}
            """,
            Tier.Confirm, (sp, input, scope) =>
            {
                var id = StringArg(input, "entity");
                var on = input.GetProperty("on").GetBoolean();
                var name = sp.GetRequiredService<HomeAssistant>().CachedSwitchName(scope.Config, id) ?? id;
                return $"{HomeAssistant.WidgetSwitchAction(id, on).Verb} {name}";
            }, HomeSwitchFloor),
        Register("service_status", "Check reachability of the configured home-server services", ReadServiceStatus),
    ];

    private readonly AssistantTool[] _tools;

    public AssistantTools(IServiceProvider services) : this(BuiltIns.Select(entry => entry.Bind(services))) { }

    internal AssistantTools(IEnumerable<AssistantTool> tools) => _tools = tools.ToArray();

    public static IReadOnlyList<string> Names { get; } = Array.AsReadOnly(BuiltIns.Select(entry => entry.Name).ToArray());

    public AssistantTool? Find(string name) => _tools.FirstOrDefault(tool => tool.Name == name);

    public IEnumerable<AssistantTool> Visible(AssistantConfig cfg) =>
        _tools.Where(tool => ConfiguredTier(tool, cfg) != Tier.Off && tool.Available?.Invoke() != false);

    public Tier TierFor(AssistantTool tool, JsonElement input, AssistantConfig cfg)
    {
        var tier = ConfiguredTier(tool, cfg);
        if (tier == Tier.Off) return Tier.Off;
        var floor = tool.Floor(input);
        return tier >= floor ? tier : floor;
    }

    private static Tier ConfiguredTier(AssistantTool tool, AssistantConfig cfg) =>
        cfg.Tiers?.GetValueOrDefault(tool.Name) switch
        {
            "off" => Tier.Off,
            "auto" => Tier.Auto,
            "confirm" => Tier.Confirm,
            "tap" => Tier.Tap,
            _ => tool.Default,
        };

    private static Tier HomeSwitchFloor(JsonElement input)
    {
        if (input.ValueKind != JsonValueKind.Object || !input.TryGetProperty("entity", out var entity) ||
            entity.ValueKind != JsonValueKind.String) return Tier.Auto;
        var id = entity.GetString()!;
        return id.StartsWith("lock.", StringComparison.OrdinalIgnoreCase) ||
               id.StartsWith("cover.", StringComparison.OrdinalIgnoreCase) ||
               id.StartsWith("siren.", StringComparison.OrdinalIgnoreCase) ? Tier.Tap : Tier.Auto;
    }

    private static (string Name, Func<IServiceProvider, AssistantTool> Bind) Register(string name, string description,
        Func<IServiceProvider, JsonElement, TurnScope, CancellationToken, Task<ToolResult>> run, string schema = EmptySchema,
        Tier tier = Tier.Auto, Func<IServiceProvider, JsonElement, TurnScope, string>? describe = null,
        Func<JsonElement, Tier>? floor = null)
    {
        using var doc = JsonDocument.Parse(schema);
        var inputSchema = doc.RootElement.Clone();
        return (name, sp => new AssistantTool(name, description, inputSchema, tier, floor ?? (_ => Tier.Auto),
            (input, scope) => describe?.Invoke(sp, input, scope) ?? description,
            (input, scope, ct) =>
            {
                ct.ThrowIfCancellationRequested();
                return run(sp, input, scope, ct);
            }));
    }

    public static string? Validate(AssistantTool tool, JsonElement input) => Validate(tool.Schema, input);

    internal static string? Validate(JsonElement schema, JsonElement input) => CheckValue(schema, input, "Input");

    private static string? CheckValue(JsonElement schema, JsonElement value, string field)
    {
        switch (schema.GetProperty("type").GetString())
        {
            case "object":
                if (value.ValueKind != JsonValueKind.Object) return $"{field} must be an object.";
                if (CheckObject(schema, value) is { } error) return error;
                break;
            case "string":
                if (value.ValueKind != JsonValueKind.String) return $"{field} must be a string.";
                if (schema.TryGetProperty("maxLength", out var length) && value.GetString()!.Length > length.GetInt32())
                    return $"{field} must be at most {length.GetInt32()} characters.";
                break;
            case "integer":
                if (value.ValueKind != JsonValueKind.Number || !value.TryGetInt32(out var number)) return $"{field} must be an integer.";
                if (schema.TryGetProperty("minimum", out var min) && number < min.GetInt32()) return $"{field} must be at least {min.GetInt32()}.";
                if (schema.TryGetProperty("maximum", out var max) && number > max.GetInt32()) return $"{field} must be at most {max.GetInt32()}.";
                break;
            case "boolean":
                if (value.ValueKind is not (JsonValueKind.True or JsonValueKind.False)) return $"{field} must be true or false.";
                break;
            default:
                return "This tool uses an unsupported input type.";
        }
        if (schema.TryGetProperty("enum", out var choices) && !choices.EnumerateArray().Any(choice => JsonElement.DeepEquals(choice, value)))
            return $"{field} must be one of the allowed values.";
        return null;
    }

    private static string? CheckObject(JsonElement schema, JsonElement value)
    {
        if (schema.TryGetProperty("required", out var required))
            foreach (var entry in required.EnumerateArray())
                if (!value.TryGetProperty(entry.GetString()!, out _)) return $"Missing required property '{entry.GetString()}'.";

        schema.TryGetProperty("properties", out var properties);
        var allowExtra = !schema.TryGetProperty("additionalProperties", out var extra) || extra.ValueKind != JsonValueKind.False;
        var seen = new HashSet<string>(StringComparer.Ordinal);
        foreach (var property in value.EnumerateObject())
        {
            if (!seen.Add(property.Name)) return "A property is supplied more than once.";
            if (properties.ValueKind == JsonValueKind.Object && properties.TryGetProperty(property.Name, out var declared))
            {
                if (CheckValue(declared, property.Value, $"'{property.Name}'") is { } error) return error;
            }
            else if (!allowExtra) return "The input contains an unknown property.";
        }
        return null;
    }

    private static string StringArg(JsonElement input, string key) => input.GetProperty(key).GetString()!;

    private static ToolResult LaptopStatus(IServiceProvider sp)
    {
        var snapshot = sp.GetRequiredService<SystemMonitor>().Snapshot();
        if (snapshot is null) return new(false, "Laptop statistics are still loading.");
        var parts = new List<string>();
        if (snapshot.Cpu is { } cpu) parts.Add($"CPU {cpu:0} %");
        parts.Add($"memory {snapshot.RamUsedGb:0.#} of {snapshot.RamTotalGb:0.#} GB");
        if (sp.GetRequiredService<BatteryMonitor>().Snapshot().FirstOrDefault(b => b.Kind == "laptop") is { } battery)
            parts.Add($"battery {battery.Level} %");
        var uptime = TimeSpan.FromSeconds(snapshot.UptimeSec);
        parts.Add($"uptime {(long)uptime.TotalHours} h {uptime.Minutes} min");
        return new(true, $"The laptop reports {string.Join(", ", parts)}.");
    }

    private static ToolResult NowPlaying(IServiceProvider sp)
    {
        var media = sp.GetRequiredService<MediaMonitor>();
        var current = sp.GetRequiredService<ControlDeck>().EffectiveMedia(media.Snapshot());
        if (current is null) return new(true, "Nothing is playing on the laptop.");
        var title = string.IsNullOrWhiteSpace(current.Title) ? current.App : current.Title;
        if (!string.IsNullOrWhiteSpace(current.Artist)) title += $" by {current.Artist}";
        return new(true, $"{(current.Playing ? "Playing" : "Paused on")} {title}.");
    }

    private static async Task<ToolResult> ControlMedia(IServiceProvider sp, JsonElement input, TurnScope scope, CancellationToken ct)
    {
        var action = StringArg(input, "action");
        var (ok, _) = await Program.MediaAction(action, null, sp.GetRequiredService<MediaMonitor>(), sp.GetRequiredService<ControlDeck>(), ct);
        if (!ok) return new(false, "The laptop could not control media playback.");
        return new(true, action switch
        {
            "next" => "Skipped to the next track.",
            "prev" => "Went back to the previous track.",
            _ => "Toggled media playback.",
        });
    }

    private static ToolResult SetVolume(IServiceProvider sp, int level)
    {
        if (!sp.GetRequiredService<AudioControl>().SetVolume(level)) return new(false, "The laptop volume could not be set.");
        StateSignal.Poke();
        return new(true, $"Set the laptop volume to {level} %.");
    }

    private static ToolResult RunShortcut(IServiceProvider sp, AgentConfig cfg, string name)
    {
        var shortcut = AssistantRules.FindShortcut(cfg, name.Trim());
        if (shortcut is null) return new(false, "There is no shortcut with that name.");
        var error = Shortcuts.Run(cfg, shortcut.Id, sp.GetRequiredService<ILogger<Program>>(),
            sp.GetRequiredService<PushStore>(), sp.GetRequiredService<AudioControl>());
        return error is null ? new(true, $"Ran the shortcut {shortcut.Label.Trim()}.") : new(false, Program.HintOrGeneric(error));
    }

    private static ToolResult ListSessions(IServiceProvider sp)
    {
        var rows = sp.GetRequiredService<SessionMonitor>().Snapshot()
            .Where(s => s.Tool is "claude" or "codex" or "antigravity")
            .Select(s => $"{ClientName(s.Tool)} {s.Name} is {s.Status}").ToArray();
        return new(true, rows.Length == 0 ? "No AI sessions are running." : string.Join(", ", rows) + ".");
    }

    private static async Task<ToolResult> StartAiTask(IServiceProvider sp, JsonElement input, TurnScope scope, CancellationToken ct)
    {
        var client = StringArg(input, "client");
        var workspace = input.TryGetProperty("workspace", out var dir) ? dir.GetString() : "home";
        var task = new PanelHome.VoiceTask(client, StringArg(input, "prompt"), workspace, null);
        var (opened, error) = await PanelHome.StartTaskAsync(scope.HomeWidget, task, sp.GetRequiredService<SessionMonitor>());
        return opened ? new(true, $"Started a {ClientName(client)} task in a laptop terminal.") : new(false, error!);
    }

    private static string ClientName(string client) => client switch
    {
        "claude" => "Claude Code",
        "codex" => "Codex",
        "agy" or "antigravity" => "Antigravity",
        _ => client,
    };

    private static ToolResult CalendarToday(IServiceProvider sp)
    {
        var clock = sp.GetRequiredService<TimeProvider>();
        var now = clock.GetLocalNow();
        var events = sp.GetRequiredService<CalendarMonitor>().Snapshot().Events
            .Where(e => e.End > now.ToUnixTimeMilliseconds())
            .Select(e => (Event: e, Start: TimeZoneInfo.ConvertTime(DateTimeOffset.FromUnixTimeMilliseconds(e.Start), clock.LocalTimeZone)))
            .Where(e => e.Start.Date <= now.Date)
            .Select(e => e.Event.AllDay ? e.Event.Title : $"{e.Event.Title} at {e.Start:t}").ToArray();
        return new(true, events.Length == 0 ? "You have no more events today." : $"You have {string.Join(", ", events)} today.");
    }

    private static async Task<ToolResult> ReadHomeStates(IServiceProvider sp, JsonElement input, TurnScope scope, CancellationToken ct)
    {
        // Read the current widget list and matching connection settings together.
        var cfg = sp.GetRequiredService<ConfigStore>().Get();
        var ids = cfg.Widgets(enabledPagesOnly: true).Where(w => w.Type is "ha" or "ha-player")
            .SelectMany(HomeAssistant.EntitiesOf).Distinct().ToArray();
        if (ids.Length == 0) return new(true, "No Home Assistant entities are configured in the enabled widgets.");
        var (configured, error, entities) = await sp.GetRequiredService<HomeAssistant>().StatesAsync(cfg, ids, ct);
        if (!configured) return new(false, "Set up Home Assistant in Settings › General.");
        if (error is not null) return new(false, "Home Assistant states are unavailable.");
        var states = entities.Select(e => $"{e.Name} is {e.State}{(string.IsNullOrWhiteSpace(e.Unit) ? "" : " " + e.Unit)}");
        return new(true, string.Join(", ", states) + ".");
    }

    private static async Task<ToolResult> SwitchHomeEntity(IServiceProvider sp, JsonElement input, TurnScope scope, CancellationToken ct)
    {
        var id = StringArg(input, "entity");
        var on = input.GetProperty("on").GetBoolean();
        var ha = sp.GetRequiredService<HomeAssistant>();
        var name = ha.CachedSwitchName(scope.Config, id) ?? id;
        var verb = HomeAssistant.WidgetSwitchAction(id, on).Verb.ToLowerInvariant();
        return await ha.SwitchAsync(id, on, scope.Config, ct) switch
        {
            null => new(true, $"Home Assistant accepted the request to {verb} {name}."),
            HomeAssistant.SwitchNotAllowed => new(false, "Switching this entity is disabled in the widget settings."),
            HomeAssistant.SwitchSettingsChanged => new(false, "Home Assistant settings changed. Try again."),
            _ => new(false, "Home Assistant could not switch that entity."),
        };
    }

    private static async Task<ToolResult> ReadServiceStatus(IServiceProvider sp, JsonElement input, TurnScope scope, CancellationToken ct)
    {
        var urls = PanelHome.Services(scope.Config);
        if (urls.Count == 0) return new(true, "No home-server services are configured.");
        var results = await Task.WhenAll(urls.Select(async pair =>
        {
            var status = await PanelHome.Probe(pair.Value, ct) switch
            {
                401 => "requires sign-in",
                403 => "denied access",
                >= 200 and < 400 => "is reachable",
                0 => "is unreachable",
                var code => $"returned HTTP {code}",
            };
            var name = pair.Key switch
            {
                "control" => "Home server",
                "assistant" => "Home Assistant",
                "intercom" => "Intercom",
                "dev" => "AI Dev",
                "cadence" => "Cadence",
                "plan" => "It's a Plan",
                _ => pair.Key,
            };
            return $"{name} {status}";
        }));
        ct.ThrowIfCancellationRequested();
        return new(true, string.Join(", ", results) + ".");
    }
}
