using System.Net;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace PhoneBox.Agent;

public interface IAssistantTurns
{
    Task<ToolResult> RunToolAsync(string name, JsonElement input, CancellationToken ct);
    Task<string> ApproveAsync(string toolName, JsonElement input, CancellationToken ct);
}

internal sealed class NoAssistantTurns : IAssistantTurns
{
    public Task<ToolResult> RunToolAsync(string name, JsonElement input, CancellationToken ct) =>
        Task.FromResult(new ToolResult(false, "No request is active."));

    public Task<string> ApproveAsync(string toolName, JsonElement input, CancellationToken ct) =>
        Task.FromResult("""{"behavior":"deny","message":"PhoneBox allows only its own tools."}""");
}

public sealed class AssistantMcpEndpoint(AssistantTools tools, IAssistantTurns turns, McpToken token, ConfigStore cfg)
{
    private const int MaxBodyBytes = 64 * 1024;
    private const string ApprovalName = "approve";
    private static readonly JsonElement EmptyInput = JsonSerializer.Deserialize<JsonElement>("{}");
    private static readonly JsonDocumentOptions RequestJson = new() { AllowDuplicateProperties = false };
    private static readonly JsonElement ApprovalSchema = JsonSerializer.Deserialize<JsonElement>("""
        {
          "type": "object",
          "properties": {
            "tool_name": { "type": "string" },
            "input": { "type": "object" },
            "tool_use_id": { "type": "string" }
          },
          "required": ["tool_name", "input"],
          "additionalProperties": false
        }
        """);

    public static void Map(WebApplication app, int localPort)
    {
        // This path has its own socket and bearer checks. Answer in routing before RequestGate handles the phone ports.
        app.Map("/mcp/phonebox", (HttpContext ctx, AssistantMcpEndpoint endpoint) => endpoint.ServeAsync(ctx, localPort))
            .ShortCircuit();
    }

    private async Task<IResult> ServeAsync(HttpContext ctx, int localPort)
    {
        var request = ctx.Request;
        if (ctx.Connection.LocalPort != localPort || ctx.Connection.RemoteIpAddress is not { } peer ||
            !IPAddress.IsLoopback(peer) || !Lan.Matches(request.Headers.Authorization, token.Value))
            return Results.NotFound();

        if (request.Host.Host is not ("127.0.0.1" or "localhost") ||
            (request.Headers.TryGetValue("Origin", out var origin) &&
                origin != $"http://127.0.0.1:{localPort}" && origin != $"http://localhost:{localPort}") ||
            BrowserGuard.IsForeign(request.Headers["Sec-Fetch-Site"], request.Headers["Sec-Fetch-Mode"], request.Method, request.Path))
            return Results.StatusCode(StatusCodes.Status403Forbidden);

        ctx.Response.Headers.CacheControl = "no-store";
        if (!HttpMethods.IsPost(request.Method))
        {
            ctx.Response.Headers.Allow = "POST";
            return Results.StatusCode(StatusCodes.Status405MethodNotAllowed);
        }

        if (request.ContentLength is > MaxBodyBytes) return Results.StatusCode(StatusCodes.Status413PayloadTooLarge);
        JsonObject message;
        try
        {
            // Count decoded bytes. Kestrel's limit also counts transfer framing for chunked requests.
            var body = new byte[(int)(request.ContentLength ?? MaxBodyBytes + 1)];
            var read = await request.Body.ReadAtLeastAsync(body, body.Length, throwOnEndOfStream: false, ctx.RequestAborted);
            if (read > MaxBodyBytes) return Results.StatusCode(StatusCodes.Status413PayloadTooLarge);
            using var json = JsonDocument.Parse(body.AsMemory(0, read), RequestJson);
            if (json.RootElement.ValueKind != JsonValueKind.Object)
                return Results.Json(Error(null, -32600, "Invalid Request"));
            DecodeStrings(json.RootElement);
            message = JsonObject.Create(json.RootElement.Clone())!;
        }
        catch (Exception ex) when (ex is JsonException or InvalidOperationException)
        {
            return Results.Json(Error(null, -32700, "Parse error"));
        }
        catch (BadHttpRequestException ex) when (ex.StatusCode == StatusCodes.Status413PayloadTooLarge)
        {
            return Results.StatusCode(StatusCodes.Status413PayloadTooLarge);
        }

        var reply = await HandleAsync(message, ctx.RequestAborted);
        return reply is null ? Results.StatusCode(StatusCodes.Status202Accepted) : Results.Json(reply);
    }

    // JsonDocument decodes strings lazily. Check them here so malformed Unicode can't throw in a handler or reply writer.
    private static void DecodeStrings(JsonElement json)
    {
        switch (json.ValueKind)
        {
            case JsonValueKind.Object:
                foreach (var property in json.EnumerateObject())
                {
                    _ = property.Name;
                    DecodeStrings(property.Value);
                }
                break;
            case JsonValueKind.Array:
                foreach (var entry in json.EnumerateArray()) DecodeStrings(entry);
                break;
            case JsonValueKind.String:
                _ = json.GetString();
                break;
        }
    }

    internal async Task<JsonObject?> HandleAsync(JsonObject request, CancellationToken ct)
    {
        var id = request["id"];
        var hasId = request.ContainsKey("id");
        if (ReadString(request["jsonrpc"]) != "2.0" || ReadString(request["method"]) is not { Length: > 0 } method ||
            (hasId && id?.GetValueKind() is not (JsonValueKind.String or JsonValueKind.Number)))
            return Error(null, -32600, "Invalid Request");

        // Notifications have no reply and cannot run tools.
        if (!hasId) return null;

        var parameters = request["params"] as JsonObject;
        if (parameters is null && request.ContainsKey("params"))
            return Error(id, -32602, "Invalid params");

        return method switch
        {
            "initialize" => Initialize(id, parameters),
            "ping" => Result(id, new JsonObject()),
            "tools/list" => Result(id, ListTools()),
            "tools/call" => Result(id, AsContent(await CallToolAsync(parameters, ct))),
            _ => Error(id, -32601, "Method not found"),
        };
    }

    private static JsonObject Initialize(JsonNode? id, JsonObject? parameters)
    {
        if (ReadString(parameters?["protocolVersion"]) is not { Length: > 0 } version)
            return Error(id, -32602, "Invalid params");
        return Result(id, new JsonObject
        {
            ["protocolVersion"] = version,
            ["capabilities"] = new JsonObject { ["tools"] = new JsonObject() },
            ["serverInfo"] = new JsonObject { ["name"] = "phonebox", ["version"] = AppPaths.Version },
        });
    }

    private JsonObject ListTools()
    {
        var list = new JsonArray();
        foreach (var tool in tools.Visible(cfg.Get().Assistant))
            list.Add(ToolInfo(tool.Name, tool.Description, tool.Schema));
        list.Add(ToolInfo(ApprovalName, "Answer the Claude Code permission prompt", ApprovalSchema));
        return new JsonObject { ["tools"] = list };
    }

    private async Task<ToolResult> CallToolAsync(JsonObject? parameters, CancellationToken ct)
    {
        if (parameters is null || ReadString(parameters["name"]) is not { Length: > 0 } name)
            return new ToolResult(false, "A tool name is required.");
        if (parameters.TryGetPropertyValue("arguments", out var arguments) && arguments is not JsonObject)
            return new ToolResult(false, "Input must be an object.");
        var input = arguments is null ? EmptyInput : JsonSerializer.SerializeToElement(arguments);

        if (name == ApprovalName)
        {
            if (AssistantTools.Validate(ApprovalSchema, input) is { } problem) return new ToolResult(false, problem);
            var toolName = input.GetProperty("tool_name").GetString()!;
            var decision = await turns.ApproveAsync(toolName, input.GetProperty("input"), ct);
            return new ToolResult(true, decision);
        }

        var tool = tools.Visible(cfg.Get().Assistant).FirstOrDefault(candidate => candidate.Name == name);
        if (tool is null) return new ToolResult(false, "That tool is unavailable.");
        if (AssistantTools.Validate(tool, input) is { } error) return new ToolResult(false, error);
        return await turns.RunToolAsync(tool.Name, input, ct);
    }

    private static JsonObject ToolInfo(string name, string description, JsonElement schema) => new()
    {
        ["name"] = name,
        ["description"] = description,
        ["inputSchema"] = JsonNode.Parse(schema.GetRawText()),
    };

    private static JsonObject AsContent(ToolResult result) => new()
    {
        ["content"] = new JsonArray(new JsonObject { ["type"] = "text", ["text"] = result.Text }),
        ["isError"] = !result.Ok,
    };

    private static JsonObject Result(JsonNode? id, JsonObject result) => new()
    {
        ["jsonrpc"] = "2.0", ["id"] = id?.DeepClone(), ["result"] = result,
    };

    private static JsonObject Error(JsonNode? id, int code, string message) => new()
    {
        ["jsonrpc"] = "2.0", ["id"] = id?.DeepClone(), ["error"] = new JsonObject { ["code"] = code, ["message"] = message },
    };

    private static string? ReadString(JsonNode? node) =>
        node is JsonValue value && value.TryGetValue<string>(out var text) ? text : null;
}
