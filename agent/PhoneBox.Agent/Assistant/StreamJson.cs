using System.Text.Json;

namespace PhoneBox.Agent;

public static class StreamJson
{
    public static string UserLine(string text) =>
        JsonSerializer.Serialize(new { type = "user", message = new { role = "user", content = text } });

    public static BrainEvent? Parse(string line)
    {
        try
        {
            using var json = JsonDocument.Parse(line);
            var root = json.RootElement;
            switch (Str(root, "type"))
            {
                case "stream_event":
                    if (Property(root, "parent_tool_use_id").ValueKind == JsonValueKind.String) return null;
                    var frame = Property(root, "event");
                    var delta = Property(frame, "delta");
                    return Str(frame, "type") == "content_block_delta" && Str(delta, "type") == "text_delta" &&
                        Str(delta, "text") is { Length: > 0 } text ? new BrainText(text) : null;
                case "result":
                    if (Property(root, "is_error").ValueKind == JsonValueKind.True ||
                        Str(root, "subtype")?.StartsWith("error_", StringComparison.Ordinal) == true)
                        return new BrainFailed("not-ready", Problem(ErrorText(root)));
                    return Str(root, "result") is { } result ? new BrainDone(result) : null;
                default:
                    return null;
            }
        }
        catch (Exception ex) when (ex is JsonException or InvalidOperationException) { return null; }
    }

    internal static string Problem(string? detail)
    {
        var text = detail?.Trim() ?? "";
        if (text.Length > 200) text = text[..(char.IsHighSurrogate(text[199]) ? 199 : 200)];
        text = text.TrimEnd().TrimEnd('.').TrimEnd();
        return text.Length == 0 ? "Claude Code could not answer" : text;
    }

    private static string? ErrorText(JsonElement root)
    {
        if (Str(root, "result") is { Length: > 0 } result) return result;
        var errors = Property(root, "errors");
        if (errors.ValueKind == JsonValueKind.Array)
            foreach (var error in errors.EnumerateArray())
                if (error.ValueKind == JsonValueKind.String) return error.GetString();
        return null;
    }

    private static JsonElement Property(JsonElement obj, string key) =>
        obj.ValueKind == JsonValueKind.Object && obj.TryGetProperty(key, out var value) ? value : default;

    private static string? Str(JsonElement obj, string key) =>
        Property(obj, key) is { ValueKind: JsonValueKind.String } value ? value.GetString() : null;
}
