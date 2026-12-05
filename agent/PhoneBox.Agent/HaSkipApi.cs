namespace PhoneBox.Agent;

/// <summary>
/// POST /api/ha/skip/{id}?to=next or ?to=previous, the Speaker card's track keys. The phone sends a speaker's id and one
/// of the two words, nothing else; <see cref="HomeAssistant.SkipTrackAsync"/> checks the asking widget and the rate before
/// it calls Home Assistant. On the Wi-Fi and USB allow-lists (<see cref="Lan.AllowedOverLan"/>), behind the phone's key
/// like the volume slider's /api/ha/volume.
/// </summary>
internal static class HaSkipApi
{
    private static readonly HomeAssistant.SpeakerRefusal NoDirection =
        new(StatusCodes.Status400BadRequest, "to must be next or previous");

    public static void Map(IEndpointRouteBuilder app, ValueRateGate rate) =>
        app.MapPost("/api/ha/skip/{id}", async (string id, string? to, HomeAssistant ha) =>
            (Direction(to) is { } next ? await ha.SkipTrackAsync(id, next, rate) : NoDirection) is { } refused
                ? Results.Json(new { error = refused.Error }, statusCode: refused.Status)
                : Results.Json(new { }));

    /// <summary>True for "next", false for "previous", null for anything else (the card sends the words exactly).</summary>
    internal static bool? Direction(string? to) => to switch
    {
        "next" => true,
        "previous" => false,
        _ => null,
    };
}
