using System.Net;
using System.Net.Http.Headers;
using System.Security.Cryptography.X509Certificates;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using PhoneBox.Agent;
using Xunit;

namespace PhoneBox.Agent.Tests;

public sealed class AssistantMcpEndpointTests : IDisposable
{
    private readonly DirectoryInfo _folder = Directory.CreateTempSubdirectory("pb-mcp-unit-");
    private readonly ServiceProvider _services = new ServiceCollection().BuildServiceProvider();
    private readonly FakeTurns _turns = new();
    private readonly ConfigStore _config;
    private readonly AssistantTools _tools;

    public AssistantMcpEndpointTests()
    {
        _config = new ConfigStore(Path.Combine(_folder.FullName, "config.json"));
        File.WriteAllText(_config.Path, "{}");
        _tools = new AssistantTools(_services);
    }

    [Fact]
    public void TokenIs32RandomBytesAndChangesBetweenInstances()
    {
        var token = new McpToken();
        Assert.True(token.Value.Length == 64 && token.Value.All(Uri.IsHexDigit));
        Assert.True(!string.Equals(token.Value, new McpToken().Value, StringComparison.Ordinal));
    }

    [Fact]
    public async Task InitializeEchoesTheClientVersion()
    {
        var reply = (await Handle("""
            {"jsonrpc":"2.0","id":17,"method":"initialize","params":{"protocolVersion":"2025-11-25"}}
            """))!;

        Assert.Equal("2.0", reply["jsonrpc"]!.GetValue<string>());
        Assert.Equal(17, reply["id"]!.GetValue<int>());
        var result = reply["result"]!;
        Assert.Equal("2025-11-25", result["protocolVersion"]!.GetValue<string>());
        Assert.Empty(result["capabilities"]!["tools"]!.AsObject());
        Assert.Equal("phonebox", result["serverInfo"]!["name"]!.GetValue<string>());
        Assert.Equal(AppPaths.Version, result["serverInfo"]!["version"]!.GetValue<string>());
    }

    [Theory]
    [InlineData("""{"jsonrpc":"2.0","id":2,"method":"tools/list"}""")]
    [InlineData("""{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}""")]
    public async Task ToolsListShowsVisibleToolsAndApprove(string message)
    {
        DisableVolume();
        var tools = new AssistantTools([
            _tools.Find("get_status")!, _tools.Find("set_volume")!, _tools.Find("calendar_today")! with { Available = () => false },
        ]);
        var reply = await Handle(message, tools);
        var list = reply!["result"]!["tools"]!.AsArray();

        Assert.Equal(new[] { "get_status", "approve" }, list.Select(tool => tool!["name"]!.GetValue<string>()));
        Assert.Equal("object", list[0]!["inputSchema"]!["type"]!.GetValue<string>());
        var approval = list[1]!["inputSchema"]!["properties"]!;
        Assert.Equal("string", approval["tool_name"]!["type"]!.GetValue<string>());
        Assert.Equal("object", approval["input"]!["type"]!.GetValue<string>());
        Assert.Equal("string", approval["tool_use_id"]!["type"]!.GetValue<string>());
    }

    [Fact]
    public async Task ToolsCallGoesThroughTheTurns()
    {
        var reply = (await Handle("""
            {"jsonrpc":"2.0","id":"vol","method":"tools/call","params":{"name":"set_volume","arguments":{"level":42},"_meta":{"claudecode/toolUseId":"fake-id"}}}
            """))!;

        Assert.Equal("vol", reply["id"]!.GetValue<string>());
        AssertToolResult(reply, isError: false, "Done.");
        var call = Assert.Single(_turns.Calls);
        Assert.Equal("set_volume", call.Name);
        Assert.Equal(42, call.Input.GetProperty("level").GetInt32());
    }

    [Fact]
    public async Task AToolWithNoArgumentsReceivesAnEmptyObject()
    {
        var reply = (await Handle("""
            {"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"get_status"}}
            """))!;

        AssertToolResult(reply, isError: false, "Done.");
        Assert.Empty(Assert.Single(_turns.Calls).Input.EnumerateObject());
    }

    [Fact]
    public async Task PermissionPromptReceivesTheRecordedArguments()
    {
        var reply = (await Handle("""
            {"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"approve","arguments":{"tool_name":"mcp__demo__read","input":{"limit":1},"tool_use_id":"fake-id"}}}
            """))!;

        AssertToolResult(reply, isError: false, """{"behavior":"deny","message":"No permission."}""");
        var approval = Assert.Single(_turns.Approvals);
        Assert.Equal("mcp__demo__read", approval.Name);
        Assert.Equal(1, approval.Input.GetProperty("limit").GetInt32());
        Assert.Empty(_turns.Calls);
    }

    [Theory]
    [InlineData("""{"name":"set_volume","arguments":{"level":"loud"}}""")]
    [InlineData("""{"name":"set_volume","arguments":null}""")]
    [InlineData("""{"name":"approve","arguments":{"tool_name":"mcp__demo__read","input":"wrong"}}""")]
    public async Task InvalidInputIsAToolErrorNotAThrow(string parameters)
    {
        var reply = (await Handle($$"""{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{{parameters}}}"""))!;

        Assert.True(reply["result"]!["isError"]!.GetValue<bool>());
        Assert.Empty(_turns.Calls);
        Assert.Empty(_turns.Approvals);
    }

    [Theory]
    [InlineData("set_volume")]
    [InlineData("unknown")]
    public async Task DisabledOrUnknownToolsCannotBeCalled(string name)
    {
        DisableVolume();
        var reply = (await Handle($$$"""
            {"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"{{{name}}}","arguments":{"level":25}} }
            """))!;

        Assert.True(reply["result"]!["isError"]!.GetValue<bool>());
        Assert.Empty(_turns.Calls);
    }

    [Fact]
    public async Task UnknownMethodIs32601()
    {
        var reply = (await Handle("""{"jsonrpc":"2.0","id":"server-discover-probe-1","method":"server/discover"}"""))!;

        Assert.Equal("server-discover-probe-1", reply["id"]!.GetValue<string>());
        Assert.Equal(-32601, reply["error"]!["code"]!.GetValue<int>());
    }

    [Theory]
    [InlineData("ping", "[]")]
    [InlineData("ping", "null")]
    [InlineData("tools/list", "false")]
    [InlineData("tools/list", "42")]
    public async Task NonObjectParamsAre32602(string method, string parameters)
    {
        var reply = (await Handle($$"""
            {"jsonrpc":"2.0","id":"invalid-params","method":"{{method}}","params":{{parameters}}}
            """))!;

        Assert.Equal("invalid-params", reply["id"]!.GetValue<string>());
        Assert.Equal(-32602, reply["error"]!["code"]!.GetValue<int>());
    }

    [Theory]
    [InlineData("""{"jsonrpc":"2.0","method":"notifications/initialized"}""")]
    [InlineData("""{"jsonrpc":"2.0","method":"tools/call","params":{"name":"set_volume","arguments":{"level":42}}}""")]
    public async Task NotificationGetsNoBody(string message)
    {
        Assert.Null(await Handle(message));
        Assert.Empty(_turns.Calls);
    }

    [Fact]
    public async Task StubTurnsRefuseUntilTheServiceExists()
    {
        IAssistantTurns stub = new NoAssistantTurns();
        var empty = JsonSerializer.SerializeToElement(new JsonObject());

        Assert.Equal(new ToolResult(false, "No request is active."),
            await stub.RunToolAsync("get_status", empty, CancellationToken.None));
        var approval = JsonNode.Parse(await stub.ApproveAsync("get_status", empty, CancellationToken.None))!;
        Assert.Equal("deny", approval["behavior"]!.GetValue<string>());
        Assert.Equal("PhoneBox allows only its own tools.", approval["message"]!.GetValue<string>());
    }

    private void DisableVolume() => File.WriteAllText(_config.Path, """{"assistant":{"tiers":{"set_volume":"off"}}}""");

    private Task<JsonObject?> Handle(string json, AssistantTools? tools = null) =>
        new AssistantMcpEndpoint(tools ?? _tools, _turns, new McpToken(), _config)
            .HandleAsync(JsonNode.Parse(json)!.AsObject(), CancellationToken.None);

    private static void AssertToolResult(JsonObject reply, bool isError, string expectedText)
    {
        var result = reply["result"]!;
        var content = Assert.Single(result["content"]!.AsArray())!;
        Assert.Equal("text", content["type"]!.GetValue<string>());
        Assert.Equal(expectedText, content["text"]!.GetValue<string>());
        Assert.Equal(isError, result["isError"]!.GetValue<bool>());
    }

    public void Dispose()
    {
        _services.Dispose();
        _folder.Delete(recursive: true);
    }

    private sealed class FakeTurns : IAssistantTurns
    {
        public List<(string Name, JsonElement Input)> Calls { get; } = [];
        public List<(string Name, JsonElement Input)> Approvals { get; } = [];

        public Task<ToolResult> RunToolAsync(string name, JsonElement input, CancellationToken ct)
        {
            Calls.Add((name, input));
            return Task.FromResult(new ToolResult(true, "Done."));
        }

        public Task<string> ApproveAsync(string toolName, JsonElement input, CancellationToken ct)
        {
            Approvals.Add((toolName, input));
            return Task.FromResult("""{"behavior":"deny","message":"No permission."}""");
        }
    }
}

public sealed class AssistantMcpEndpointSocketTests(AssistantMcpEndpointSocketTests.Server server) : IClassFixture<AssistantMcpEndpointSocketTests.Server>
{
    private const string Ping = """{"jsonrpc":"2.0","id":1,"method":"ping"}""";

    [Fact]
    public async Task WrongTokenIs404()
    {
        using var request = server.Request(HttpMethod.Post, body: Ping);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", new McpToken().Value);
        using var reply = await server.SendAsync(request);
        Assert.Equal(HttpStatusCode.NotFound, reply.StatusCode);
    }

    [Fact]
    public async Task MissingTokenIs404()
    {
        using var request = server.Request(HttpMethod.Post, body: Ping);
        request.Headers.Authorization = null;
        using var reply = await server.SendAsync(request);
        Assert.Equal(HttpStatusCode.NotFound, reply.StatusCode);
    }

    [Fact]
    public async Task WifiPortIs404()
    {
        using var request = server.Request(HttpMethod.Post, via: "wifi", body: Ping);
        using var reply = await server.SendAsync(request);
        Assert.Equal(HttpStatusCode.NotFound, reply.StatusCode);
    }

    [Fact]
    public async Task UsbPortIs404()
    {
        using var request = server.Request(HttpMethod.Post, via: "usb", body: Ping);
        using var reply = await server.SendAsync(request);
        Assert.Equal(HttpStatusCode.NotFound, reply.StatusCode);
    }

    [Fact]
    public async Task ARemotePeerIs404EvenOnTheLocalPort()
    {
        using var request = server.Request(HttpMethod.Post, body: Ping);
        request.Headers.Add("X-Test-Remote-Peer", "true");
        using var reply = await server.SendAsync(request);
        Assert.Equal(HttpStatusCode.NotFound, reply.StatusCode);
    }

    [Theory]
    [InlineData(Ping)]
    [InlineData("""{"jsonrpc":"2.0","id":1,"method":"ping","params":{}}""")]
    public async Task LocalPortWithTheTokenWorks(string message)
    {
        using var request = server.Request(HttpMethod.Post, body: message);
        using var reply = await server.SendAsync(request);
        Assert.Equal(HttpStatusCode.OK, reply.StatusCode);
        Assert.Equal("application/json", reply.Content.Headers.ContentType?.MediaType);
        var json = JsonNode.Parse(await reply.Content.ReadAsStringAsync())!;
        Assert.Equal(1, json["id"]!.GetValue<int>());
        Assert.Empty(json["result"]!.AsObject());
    }

    [Fact]
    public async Task LocalGetWithTheTokenIs405()
    {
        using var request = server.Request(HttpMethod.Get);
        using var reply = await server.SendAsync(request);
        Assert.Equal(HttpStatusCode.MethodNotAllowed, reply.StatusCode);
        Assert.Equal("POST", Assert.Single(reply.Content.Headers.Allow));
    }

    [Theory]
    [InlineData("Origin", "http://foreign.example")]
    [InlineData("Origin", "null")]
    [InlineData("Origin", "")]
    [InlineData("Host", "foreign.example")]
    [InlineData("Sec-Fetch-Site", "cross-site")]
    public async Task ForeignBrowserRequestIs403(string header, string value)
    {
        using var request = server.Request(HttpMethod.Post, body: Ping);
        request.Headers.Add(header, value);
        using var reply = await server.SendAsync(request);
        Assert.Equal(HttpStatusCode.Forbidden, reply.StatusCode);
    }

    [Fact]
    public async Task InitializedNotificationReturns202WithAnEmptyBody()
    {
        using var request = server.Request(HttpMethod.Post, body: """{"jsonrpc":"2.0","method":"notifications/initialized"}""");
        using var reply = await server.SendAsync(request);
        Assert.Equal(HttpStatusCode.Accepted, reply.StatusCode);
        Assert.Empty(await reply.Content.ReadAsStringAsync());
    }

    [Theory]
    [InlineData("{", -32700)]
    [InlineData("""{"jsonrpc":"2.0","id":1,"method":"ping","method":"ping"}""", -32700)]
    [InlineData("""{"jsonrpc":"2.0","id":"\uD800","method":"ping"}""", -32700)]
    [InlineData("""{"jsonrpc":"2.0","id":1,"method":"\uD800"}""", -32700)]
    [InlineData("""{"jsonrpc":"2.0","id":1,"method":"ping","params":{"\uD800":1}}""", -32700)]
    [InlineData("""{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"set_volume","arguments":{"level":"\uD800"}}}""", -32700)]
    [InlineData("[]", -32600)]
    [InlineData("""{"jsonrpc":"2.0","id":null,"method":"ping"}""", -32600)]
    [InlineData("""{"jsonrpc":"2.0","id":1,"method":["ping"]}""", -32600)]
    public async Task InvalidMessagesReturnRpcErrors(string body, int code)
    {
        using var request = server.Request(HttpMethod.Post, body: body);
        using var reply = await server.SendAsync(request);
        Assert.Equal(HttpStatusCode.OK, reply.StatusCode);
        var json = JsonNode.Parse(await reply.Content.ReadAsStringAsync())!;
        Assert.Equal("application/json", reply.Content.Headers.ContentType?.MediaType);
        Assert.Equal(code, json["error"]!["code"]!.GetValue<int>());
    }

    [Theory]
    [InlineData(false, 65536, HttpStatusCode.OK)]
    [InlineData(true, 65536, HttpStatusCode.OK)]
    [InlineData(false, 65537, HttpStatusCode.RequestEntityTooLarge)]
    [InlineData(true, 65537, HttpStatusCode.RequestEntityTooLarge)]
    public async Task BodyIsLimitedTo64KiB(bool chunked, int bytes, HttpStatusCode status)
    {
        using var request = server.Request(HttpMethod.Post, body: Ping.PadRight(bytes));
        if (chunked) request.Headers.TransferEncodingChunked = true;
        using var reply = await server.SendAsync(request);
        Assert.Equal(status, reply.StatusCode);
    }

    public sealed class Server : IAsyncLifetime
    {
        private readonly DirectoryInfo _folder = Directory.CreateTempSubdirectory("pb-mcp-sockets-");
        private readonly McpToken _token = new();
        private WebApplication? _app;
        private X509Certificate2? _cert;
        private HttpClient? _client;
        private int _local, _usb, _wifi;

        public async Task InitializeAsync()
        {
            _cert = Lan.Certificate(_folder.FullName);
            var config = new ConfigStore(Path.Combine(_folder.FullName, "config.json"));
            File.WriteAllText(config.Path, "{}");
            for (var attempt = 0; ; attempt++)
            {
                (_local, _usb, _wifi) = (UsbLink.FreeLoopbackPort(), UsbLink.FreeLoopbackPort(), UsbLink.FreeLoopbackPort());
                if (_local == _usb || _local == _wifi || _usb == _wifi) continue;
                var app = Build(config);
                try
                {
                    await app.StartAsync();
                    _app = app;
                    break;
                }
                catch (IOException) when (attempt < 5) { await app.DisposeAsync(); }
            }

            var thumbprint = _cert.Thumbprint;
            _client = new HttpClient(new SocketsHttpHandler
            {
                UseProxy = false,
                SslOptions = { RemoteCertificateValidationCallback = (_, cert, _, _) => cert?.GetCertHashString() == thumbprint },
            }) { Timeout = TimeSpan.FromSeconds(15) };
        }

        private WebApplication Build(ConfigStore config)
        {
            var builder = WebApplication.CreateSlimBuilder();
            builder.Logging.ClearProviders();
            builder.WebHost.UseKestrelHttpsConfiguration();
            builder.WebHost.ConfigureKestrel(k =>
            {
                k.Listen(IPAddress.Loopback, _local);
                k.Listen(IPAddress.Loopback, _usb, opt => opt.UseHttps(_cert!));
                k.Listen(IPAddress.Loopback, _wifi, opt => opt.UseHttps(_cert!));
            });
            builder.Services.AddSingleton(config);
            builder.Services.AddSingleton(_token);
            builder.Services.AddSingleton<AssistantTools>();
            builder.Services.AddSingleton<IAssistantTurns, NoAssistantTurns>();
            builder.Services.AddSingleton<AssistantMcpEndpoint>();
            var app = builder.Build();
            var usb = new UsbLink(_usb, "test-pin");
            var gate = new RequestGate(_local, [$"http://127.0.0.1:{_local}", $"http://localhost:{_local}"],
                usb, _wifi, config, _ => false, NullLogger.Instance);
            app.Use((ctx, next) =>
            {
                if (ctx.Request.Headers.ContainsKey("X-Test-Remote-Peer")) ctx.Connection.RemoteIpAddress = IPAddress.Parse("192.0.2.10");
                return next(ctx);
            });
            app.UseRouting();
            app.Use(gate.InvokeAsync);
            AssistantMcpEndpoint.Map(app, _local);
            return app;
        }

        public HttpRequestMessage Request(HttpMethod method, string via = "local", string? body = null)
        {
            var address = via switch
            {
                "local" => $"http://127.0.0.1:{_local}",
                "usb" => $"https://127.0.0.1:{_usb}",
                "wifi" => $"https://127.0.0.1:{_wifi}",
                _ => throw new ArgumentOutOfRangeException(nameof(via)),
            };
            var request = new HttpRequestMessage(method, address + "/mcp/phonebox");
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", _token.Value);
            if (body is not null) request.Content = new StringContent(body, Encoding.UTF8, "application/json");
            return request;
        }

        public Task<HttpResponseMessage> SendAsync(HttpRequestMessage request) => _client!.SendAsync(request);

        public async Task DisposeAsync()
        {
            _client?.Dispose();
            if (_app is not null) { await _app.StopAsync(); await _app.DisposeAsync(); }
            _cert?.Dispose();
            _folder.Delete(recursive: true);
        }
    }
}
