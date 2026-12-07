using System.Text.Json;
using Microsoft.AspNetCore.Mvc;

namespace PhoneBox.Agent;

/// <summary>The voice assistant's routes. Each part of the assistant adds its own routes here.</summary>
internal static class AssistantApi
{
    private const int MaxBodyBytes = 16_384;
    private const int MaxTextLength = 2000;

    internal static void Map(WebApplication app)
    {
        MapPrivacy(app);
        MapTurns(app);
    }

    private static void MapPrivacy(WebApplication app)
    {
        // The phone reports its switch (phone authentication only, through the paths the phone may reach).
        app.MapPost("/api/panel-home/mic-privacy", (string? value, [FromServices] MicPrivacyState privacy) =>
        {
            if (value is not ("on" or "off")) return Results.StatusCode(400);
            privacy.Report(value == "on");
            return Results.Json(new { ok = true });
        });
        // The Settings page asks for privacy on. Under /api/settings, so local only. There is no route for "off".
        app.MapPost("/api/settings/mic-privacy-on", ([FromServices] MicPrivacyState privacy) => Results.Json(new { request = privacy.RequestOn() }));
        // The owner's MCP servers that the settings page offers: their names only, never an entry (it can hold secrets).
        app.MapGet("/api/settings/assistant/mcp-servers", ([FromServices] AssistantPaths paths) =>
        {
            var names = OwnerMcpServers.Names(paths.ClaudeJson);
            return Results.Json(new { found = names is not null, servers = names ?? [] });
        });
        app.MapGet("/api/settings/assistant", ([FromServices] MicPrivacyState privacy, [FromServices] IAssistantBrain brain, [FromServices] AssistantTools tools) =>
        {
            var status = brain.Status;
            return Results.Json(new
            {
                privacy = new { on = privacy.On, reportedAt = privacy.ReportedAt },
                brain = new { ready = status.Ready, text = status.Text },
                // Every registry tool in registry order, with its default tier: the settings page builds its tier list from it.
                tools = AssistantTools.Names.Select(name => new
                {
                    name,
                    @default = (tools.Find(name)?.Default ?? Tier.Auto).ToString().ToLowerInvariant(),
                }),
            });
        });
    }

    /// <summary>The grouped Home widget with Voice command, while the assistant is on; else null (403).</summary>
    private static WidgetConfig? Gate(HttpRequest req, AgentConfig cfg) =>
        cfg.Assistant.Enabled && PanelHome.GroupWidget(req, cfg) is { } widget && widget.Bool("voiceControl") == true ? widget : null;

    private sealed record AskBody(string? Text, string? Lang);

    private static void MapTurns(WebApplication app)
    {
        app.MapGet("/api/panel-home/assistant", (HttpRequest req, [FromServices] ConfigStore cfg, [FromServices] IAssistantBrain brain) =>
        {
            var config = cfg.Get();
            if (Gate(req, config) is null) return Results.StatusCode(403);
            var status = brain.Status;
            return Results.Json(new
            {
                mode = config.Assistant.Mode,
                followUpSeconds = config.Assistant.FollowUpSeconds,
                brain = new { ready = status.Ready, text = status.Text },
            });
        });

        app.MapPost("/api/panel-home/assistant", async (HttpRequest req, [FromServices] ConfigStore cfg, [FromServices] AssistantService assistant,
            Guid id, string? mode, Guid conv) =>
        {
            var config = cfg.Get();
            if (Gate(req, config) is not { } widget) return Results.StatusCode(403);
            if (req.ContentLength is null or > MaxBodyBytes) return Results.StatusCode(413);
            if (id == Guid.Empty || conv == Guid.Empty || mode is not ("review" or "direct"))
                return Error("Invalid assistant request.", 400);
            if (mode == "direct" && config.Assistant.Mode != "direct") return Error("Direct mode is off.", 409);

            AskBody? body;
            try { body = await req.ReadFromJsonAsync<AskBody>(req.HttpContext.RequestAborted); }
            catch (Exception e) when (e is JsonException or InvalidOperationException) { return Error("Invalid assistant request.", 400); }
            var text = body?.Text?.Trim();
            if (text is not { Length: > 0 and <= MaxTextLength } || text.Any(c => char.IsControl(c) && c != '\n' && c != '\t'))
                return Error("Say a request of at most 2000 characters.", 400);

            assistant.Start(id, conv, mode == "direct" ? TurnMode.Direct : TurnMode.Review, text, new TurnScope(config, widget));
            // the reply will be spoken: load the laptop voice now, while the brain thinks (optional: a host without it skips)
            if (config.Assistant.Voice == "laptop" && req.HttpContext.RequestServices.GetService<VoiceModelStore>() is { IsReady: true })
                req.HttpContext.RequestServices.GetService<IVoiceSynth>()?.Warm();
            return Results.Json(new { turn = id }, statusCode: StatusCodes.Status202Accepted);
        });

        // The answer to a spoken confirmation (Direct mode): yes or no, one time per id.
        app.MapPost("/api/panel-home/assistant-confirm", (HttpRequest req, [FromServices] ConfigStore cfg, [FromServices] AssistantService assistant,
            Guid id, string? value) =>
        {
            if (Gate(req, cfg.Get()) is null) return Results.StatusCode(403);
            if (value is not ("yes" or "no")) return Error("Answer yes or no.", 400);
            return assistant.Confirm(id, value == "yes") ? Results.Json(new { ok = true }) : Results.StatusCode(404);
        });

        app.MapPost("/api/panel-home/assistant-cancel", (HttpRequest req, [FromServices] ConfigStore cfg, [FromServices] AssistantService assistant, Guid id) =>
        {
            if (Gate(req, cfg.Get()) is null) return Results.StatusCode(403);
            return assistant.Cancel(id) ? Results.Json(new { ok = true }) : Results.StatusCode(404);
        });
    }

    private static IResult Error(string message, int status) => Results.Json(new { error = message }, statusCode: status);
}
