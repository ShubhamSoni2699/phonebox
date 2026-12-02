using System.Net;
using System.Text.Json;

namespace PhoneBox.Agent.Projects;

/// <summary>The Cadence session and its four read tools.</summary>
public sealed class McpReadClient(ProjectClient client)
{
    private const string Version = "2025-06-18";
    private static readonly HashSet<string> Tools = ["get_today", "get_agenda", "get_goals", "get_scorecard"];
    private string? _session;
    private string? _protocol;
    private int _nextId;

    public async Task<JsonElement> CallAsync(string tool, object? args, CancellationToken ct)
    {
        if (!Tools.Contains(tool)) throw new ProjectFailure("unreadable", "This Cadence tool is outside the read list.");
        if (_protocol is null) await InitializeAsync(ct);
        JsonElement reply;
        var parameters = new { name = tool, arguments = args ?? new { } };
        try { reply = (await RequestAsync("tools/call", parameters, ct)).Result; }
        catch (ProjectFailure ex) when (_session is not null && ex.Status is HttpStatusCode.BadRequest or HttpStatusCode.NotFound)
        {
            await InitializeAsync(ct);
            reply = (await RequestAsync("tools/call", parameters, ct)).Result;
        }

        if (reply.IsTrue("isError")) throw Unreadable();
        var structured = reply.Maybe("structuredContent");
        if (structured.ValueKind == JsonValueKind.Object) return structured;
        var text = reply.Rows("content").FirstOrDefault(c => c.OptionalText("type") == "text").OptionalText("text");
        if (text is null) throw Unreadable();
        using var fallback = JsonDocument.Parse(text);
        return fallback.RootElement.Clone();
    }

    private async Task InitializeAsync(CancellationToken ct)
    {
        _protocol = _session = null;
        var (result, session) = await RequestAsync("initialize", new
        {
            protocolVersion = Version,
            capabilities = new { },
            clientInfo = new { name = "PhoneBox", version = "1.0" },
        }, ct);
        var protocol = result.Text("protocolVersion");
        if (protocol is not (Version or "2025-03-26")) throw Unreadable();

        // Commit the session only after its notification succeeds so that a retry restarts the handshake.
        var (ack, _) = await client.PostRpcAsync("""{"jsonrpc":"2.0","method":"notifications/initialized"}""", Headers(protocol, session), ct);
        using (ack)
        {
            if (ack is not null) throw Unreadable();
        }
        _protocol = protocol;
        _session = session;
    }

    private async Task<(JsonElement Result, string? Session)> RequestAsync(string method, object parameters, CancellationToken ct)
    {
        var id = ++_nextId;
        var json = JsonSerializer.Serialize(new { jsonrpc = "2.0", id, method, @params = parameters });
        var (body, headers) = await client.PostRpcAsync(json, Headers(_protocol, _session), ct, responseId: id);
        using (body)
        {
            if (body is null || body.RootElement.OptionalNumber("id") != id ||
                body.RootElement.Maybe("result") is not { ValueKind: JsonValueKind.Object } result) throw Unreadable();
            return (result.Clone(), headers.TryGetValues("Mcp-Session-Id", out var ids) ? ids.FirstOrDefault() : null);
        }
    }

    private static Dictionary<string, string>? Headers(string? protocol, string? session)
    {
        if (protocol is null) return null;
        var headers = new Dictionary<string, string> { ["MCP-Protocol-Version"] = protocol };
        if (!string.IsNullOrEmpty(session)) headers["Mcp-Session-Id"] = session;
        return headers;
    }

    private static ProjectFailure Unreadable() => new("unreadable", "Can't read Cadence's answer");
}
