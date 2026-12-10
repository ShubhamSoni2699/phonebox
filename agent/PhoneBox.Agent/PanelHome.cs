using System.Diagnostics;
using System.Net.Http.Headers;
using System.Text.Json;

namespace PhoneBox.Agent;

internal static class PanelHome
{
    private static readonly HttpClient Intercom = new(new HttpClientHandler { AllowAutoRedirect = false, UseCookies = false })
        { Timeout = TimeSpan.FromSeconds(18) };
    private static readonly Dictionary<Guid, long> Sent = [];
    private static readonly string Home = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);

    internal static void Map(WebApplication app)
    {
        app.MapGet("/api/panel-home/time", () => Results.Json(new { unixMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() }));
        app.MapGet("/api/panel-home/services", (HttpRequest req, ConfigStore cfg) =>
            GroupWidget(req, cfg.Get()) is null ? Results.StatusCode(403) : Results.Json(Services(cfg.Get())));
        // Browser previews cannot read status codes from cross-origin services. Android probes directly from the phone.
        app.MapGet("/api/panel-home/service-status", async (HttpRequest req, ConfigStore cfg, CancellationToken ct) =>
        {
            var config = cfg.Get();
            if (GroupWidget(req, config) is null) return Results.StatusCode(403);
            var checks = Services(config).Select(async pair =>
                KeyValuePair.Create(pair.Key, await Probe(pair.Value, ct)));
            return Results.Json((await Task.WhenAll(checks)).ToDictionary());
        });
        app.MapGet("/api/panel-home/voice", (HttpRequest req, ConfigStore cfg) =>
        {
            var widget = GroupWidget(req, cfg.Get());
            return widget?.Bool("voiceControl") == true ? Results.Json(new {
                workspaces = Workspaces(widget).Select(k => new { id = k.Key, name = k.Key == "home" ? "Laptop home" : Path.GetFileName(k.Value) }),
                clients = new[] { "claude", "codex", "agy" }.Where(c => Executable(c) != null && OperatingSystem.IsLinux())
            }) : Results.StatusCode(403);
        });
        app.MapPost("/api/panel-home/voice", Launch);
        app.MapPost("/api/panel-home/intercom", Upload);
    }

    private static IEnumerable<WidgetConfig> Widgets(HttpRequest req, AgentConfig cfg) =>
        cfg.PagesFor(req.Headers["X-PhoneBox-Device"].ToString()).Where(p => p.Enabled).SelectMany(p => p.Widgets ?? []);
    internal static WidgetConfig? GroupWidget(HttpRequest req, AgentConfig cfg) =>
        Widgets(req, cfg).FirstOrDefault(w => w.Type == "pagebuttons" && w.Bool("grouped") == true);

    internal static Dictionary<string, string> Services(AgentConfig cfg)
    {
        var urls = new Dictionary<string, string>();
        if (!Uri.TryCreate(cfg.Projects.HomeServer.Url, UriKind.Absolute, out var server) ||
            server.Scheme != "https" || !server.Host.EndsWith(".ts.net", StringComparison.OrdinalIgnoreCase) || server.UserInfo.Length > 0)
            return urls;
        void Add(string id, string? address, string path = "/")
        {
            if (Uri.TryCreate(address, UriKind.Absolute, out var u) && u.Scheme == "https" && u.UserInfo.Length == 0 && u.Host == server.Host)
                urls[id] = new Uri(u, path).AbsoluteUri;
        }
        Add("control", server.AbsoluteUri);
        Add("assistant", cfg.HomeAssistant.Url);
        Add("intercom", new UriBuilder("https", server.Host).Uri.AbsoluteUri, "/intercom/");
        Add("dev", cfg.Projects.AiDev.Url);
        Add("cadence", cfg.Projects.Cadence.Url);
        Add("plan", cfg.Projects.ItsAPlan.Url);
        return urls;
    }

    internal static async Task<int> Probe(string url, CancellationToken ct)
    {
        using var deadline = CancellationTokenSource.CreateLinkedTokenSource(ct);
        deadline.CancelAfter(TimeSpan.FromSeconds(4));
        try
        {
            async Task<int> Status(HttpMethod method)
            {
                using var request = new HttpRequestMessage(method, url);
                using var reply = await Intercom.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, deadline.Token);
                return (int)reply.StatusCode;
            }
            var status = await Status(HttpMethod.Head);
            return status is 405 or 501 ? await Status(HttpMethod.Get) : status;
        }
        catch (Exception ex) when (ex is HttpRequestException or OperationCanceledException) { return 0; }
    }

    // The native transport can retry over Wi-Fi after an ambiguous USB failure.
    private static bool Claim(Guid id)
    {
        lock (Sent)
        {
            var now = Environment.TickCount64;
            foreach (var key in Sent.Where(x => now - x.Value > 600_000).Select(x => x.Key).ToArray()) Sent.Remove(key);
            return id != Guid.Empty && Sent.Count < 1024 && Sent.TryAdd(id, now);
        }
    }

    private static async Task<IResult> Upload(HttpRequest req, ConfigStore config, Guid id)
    {
        var cfg = config.Get();
        if (!Widgets(req, cfg).Any(w => w.Type == "shortcuts" && w.Bool("recordVoice") == true) ||
            !Services(cfg).TryGetValue("intercom", out var url)) return Results.StatusCode(403);
        if (req.ContentLength is null or < 1 or > 2_000_000) return Results.StatusCode(413);
        if (!MediaTypeHeaderValue.TryParse(req.ContentType, out var mime) || mime.MediaType is not ("audio/webm" or "audio/ogg" or "audio/mp4"))
            return Results.StatusCode(415);
        if (!Claim(id)) return Error("This recording was already submitted. Check recent announcements.", 409);
        try
        {
            using var content = new StreamContent(req.Body);
            content.Headers.ContentType = mime;
            using var response = await Intercom.PostAsync(new Uri(new Uri(url), "upload"), content, req.HttpContext.RequestAborted);
            if (!response.IsSuccessStatusCode) return Error($"Intercom returned HTTP {(int)response.StatusCode}.", 502);
            using var receipt = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
            return Results.Json(new { announced = receipt.RootElement.TryGetProperty("announcement_sent", out var sent) && sent.ValueKind == JsonValueKind.True });
        }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException or JsonException)
        { return Error("Could not confirm delivery. Check recent announcements.", 502); }
    }

    private static IResult Error(string message, int status) => Results.Json(new { error = message }, statusCode: status);
    internal static Dictionary<string, string> Workspaces(WidgetConfig widget)
    {
        var dirs = new Dictionary<string, string> { ["home"] = Home };
        if (widget.Str("voiceWorkspace") is { } dir && Path.IsPathFullyQualified(dir) && Directory.Exists(dir)) dirs["project"] = dir;
        return dirs;
    }
    internal static string? Executable(string client) => client is "claude" or "codex" or "agy"
        ? ToolProcess.Find(client) ?? (File.Exists(Path.Combine(Home, ".local", "bin", client)) ? Path.Combine(Home, ".local", "bin", client) : null) : null;
    internal sealed record VoiceTask(string? Client, string? Prompt, string? Workspace, string? Session);

    private static async Task<IResult> Launch(HttpRequest req, ConfigStore config, SessionMonitor monitor, Guid id)
    {
        var widget = GroupWidget(req, config.Get());
        if (widget?.Bool("voiceControl") != true) return Results.StatusCode(403);
        if (req.ContentLength is null or < 1 or > 16_384) return Results.StatusCode(413);
        VoiceTask? task;
        try { task = await req.ReadFromJsonAsync<VoiceTask>(); }
        catch (Exception e) when (e is JsonException or InvalidOperationException) { return Error("Invalid voice request.", 400); }
        var (start, status, error) = PrepareTask(widget, task, monitor);
        if (start == null) return Error(error!, status);
        if (!Claim(id)) return Error("This task was already submitted. Check the laptop terminal.", 409);
        return OpenTerminal(start) is { } failure ? Error(failure, 500) : Results.Json(new { opened = true });
    }

    internal static (ProcessStartInfo? Start, int Status, string? Error) PrepareTask(WidgetConfig widget, VoiceTask? task, SessionMonitor monitor)
    {
        if (task?.Client is not ("claude" or "codex" or "agy") || task.Prompt?.Trim() is not { Length: > 0 and <= 2000 } prompt ||
            prompt.Any(c => char.IsControl(c) && c != '\n' && c != '\t')) return (null, 400, "Choose a client and review the transcript.");
        var executable = Executable(task.Client);
        if (!OperatingSystem.IsLinux() || executable == null) return (null, 409, "The selected CLI is unavailable on this laptop.");
        var dirs = Workspaces(widget);
        string? cwd, session = null;
        if (!string.IsNullOrEmpty(task.Session))
        {
            var row = monitor.Snapshot().FirstOrDefault(s => s.Id == task.Session && s.Tool == (task.Client == "agy" ? "antigravity" : task.Client));
            if (row?.VoiceSession is null) return (null, 409, "That session is no longer available.");
            if (row.Status is "busy" or "waiting" or "shell") return (null, 409, "Wait for the current turn to finish before sending.");
            session = row.VoiceSession;
            cwd = row.VoiceDirectory;
        }
        else dirs.TryGetValue(task.Workspace ?? "", out cwd);
        if (cwd == null || !Path.IsPathFullyQualified(cwd) || !Directory.Exists(cwd)) return (null, 409, "That workspace is unavailable.");
        var terminal = ToolProcess.Find("ptyxis") ?? ToolProcess.Find("xterm");
        if (terminal == null) return (null, 409, "Install Ptyxis or xterm to open an interactive CLI.");
        var start = new ProcessStartInfo(terminal) { UseShellExecute = false, WorkingDirectory = cwd };
        if (Path.GetFileName(terminal) == "ptyxis")
        {
            start.ArgumentList.Add("--working-directory=" + cwd);
            start.ArgumentList.Add("--");
        }
        else start.ArgumentList.Add("-e");
        start.ArgumentList.Add(executable);
        if (session != null)
        {
            start.ArgumentList.Add(task.Client switch { "codex" => "resume", "claude" => "--resume", _ => "--conversation" });
            start.ArgumentList.Add(session);
        }
        if (task.Client == "agy") start.ArgumentList.Add("--prompt-interactive=" + prompt);
        else { start.ArgumentList.Add("--"); start.ArgumentList.Add(prompt); }
        return (start, 200, null);
    }

    internal static string? OpenTerminal(ProcessStartInfo start)
    {
        try
        {
            using var process = Process.Start(start);
            return process == null ? "The terminal could not be opened." : null;
        }
        catch (Exception e) when (e is System.ComponentModel.Win32Exception or InvalidOperationException)
        { return "The terminal could not be opened."; }
    }

    internal static Task<(bool Opened, string? Error)> StartTaskAsync(WidgetConfig widget, VoiceTask task, SessionMonitor monitor)
    {
        var (start, _, error) = PrepareTask(widget, task, monitor);
        if (start != null) error = OpenTerminal(start);
        return Task.FromResult((error is null, error));
    }
}
