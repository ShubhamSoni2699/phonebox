namespace PhoneBox.Agent;

/// <summary>The voice assistant's routes. Each part of the assistant adds its own routes here.</summary>
internal static class AssistantApi
{
    internal static void Map(WebApplication app)
    {
        MapPrivacy(app);
    }

    private static void MapPrivacy(WebApplication app)
    {
        // The phone reports its switch (phone authentication only, through the paths the phone may reach).
        app.MapPost("/api/panel-home/mic-privacy", (string? value, MicPrivacyState privacy) =>
        {
            if (value is not ("on" or "off")) return Results.StatusCode(400);
            privacy.Report(value == "on");
            return Results.Json(new { ok = true });
        });
        // The Settings page asks for privacy on. Under /api/settings, so local only. There is no route for "off".
        app.MapPost("/api/settings/mic-privacy-on", (MicPrivacyState privacy) => Results.Json(new { request = privacy.RequestOn() }));
        app.MapGet("/api/settings/assistant", (MicPrivacyState privacy) =>
            Results.Json(new { privacy = new { on = privacy.On, reportedAt = privacy.ReportedAt } }));
    }
}
