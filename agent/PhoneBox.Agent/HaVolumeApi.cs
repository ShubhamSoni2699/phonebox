using System.Globalization;

namespace PhoneBox.Agent;

/// <summary>
/// POST /api/ha/volume/{id}?value=0.4, the Speaker card's slider. The phone sends a speaker's id and a number from 0 to
/// 1, nothing else; <see cref="HomeAssistant.SetVolumeAsync"/> checks the asking widget and the rate before it calls
/// Home Assistant. On the Wi-Fi and USB allow-lists (<see cref="Lan.AllowedOverLan"/>), behind the phone's key like
/// the play key's /api/ha/toggle.
/// </summary>
internal static class HaVolumeApi
{
    private static readonly HomeAssistant.SpeakerRefusal NotANumber =
        new(StatusCodes.Status400BadRequest, "the volume must be a number from 0 to 1");

    public static void Map(IEndpointRouteBuilder app, ValueRateGate rate) =>
        app.MapPost("/api/ha/volume/{id}", async (string id, string? value, HomeAssistant ha) =>
            (Level(value) is { } level ? await ha.SetVolumeAsync(id, level, rate) : NotANumber) is { } refused
                ? Results.Json(new { error = refused.Error }, statusCode: refused.Status)
                : Results.Json(new { }));

    /// <summary>
    /// The query's volume as a plain decimal ("0.4", invariant culture), or null: no sign, exponent, comma or space, and
    /// nothing infinite or NaN.
    /// </summary>
    internal static double? Level(string? value) =>
        double.TryParse(value, NumberStyles.AllowDecimalPoint, CultureInfo.InvariantCulture, out var n) && double.IsFinite(n) ? n : null;
}
