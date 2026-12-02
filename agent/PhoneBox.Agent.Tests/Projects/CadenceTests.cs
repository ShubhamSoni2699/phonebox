using System.Net;
using System.Text.Json;
using PhoneBox.Agent.Projects;
using Xunit;

namespace PhoneBox.Agent.Tests.Projects;

public sealed class CadenceTests
{
    [Fact]
    public async Task TheTodayViewReusesItsSessionAndKeepsSevenAgendaDays()
    {
        var methods = new List<string>();
        using var stub = new StubHandler(r =>
        {
            using var request = JsonDocument.Parse(r.Content!.ReadAsStream());
            var root = request.RootElement;
            var method = root.GetProperty("method").GetString()!;
            methods.Add(method);
            if (method != "initialize")
            {
                Assert.Equal("fixture-session", r.Headers.GetValues("Mcp-Session-Id").Single());
                Assert.Equal("2025-06-18", r.Headers.GetValues("MCP-Protocol-Version").Single());
            }
            if (method == "notifications/initialized") return new HttpResponseMessage(HttpStatusCode.Accepted);
            var fixture = method == "initialize" ? method : root.GetProperty("params").GetProperty("name").GetString()!;
            using var reply = JsonDocument.Parse(Fixtures.Read("cadence", fixture));
            var response = StubHandler.Json(JsonSerializer.Serialize(new
            {
                jsonrpc = "2.0",
                id = root.GetProperty("id").GetInt32(),
                result = reply.RootElement.GetProperty("result"),
            }));
            if (method == "initialize") response.Headers.Add("Mcp-Session-Id", "fixture-session");
            return response;
        });
        var time = new ManualTime(new DateTimeOffset(2026, 12, 1, 5, 0, 0, TimeSpan.Zero));
        using var reader = new CadenceReader(time, stub);
        var cfg = new AgentConfig { Projects = new() { Cadence = new() { Url = "https://cadence.example/mcp", Key = "fixture" } } };
        var view = Assert.IsType<CadenceView>(await reader.ReadAsync(cfg, default));
        Assert.Equal(3, view.Today.Done);
        Assert.True(view.Today.CheckinDone);
        Assert.Equal(7, view.Week.Count);
        Assert.Empty(view.Week[1].Todos);
        Assert.Equal("Read 6 books", view.Goals[0].Title);
        Assert.Equal(0.33m, view.Goals[0].Progress);
        Assert.Equal(0.68m, view.Goals[0].PaceTarget);

        time.Advance(TimeSpan.FromMinutes(1));
        await reader.ReadAsync(cfg, default);
        Assert.Single(methods, m => m == "initialize");
        Assert.Equal(5, methods.Count(m => m == "tools/call"));
    }

    [Fact]
    public async Task AToolOutsideTheReadListIsRefusedBeforeConnecting()
    {
        using var stub = StubHandler.Ok("{}");
        using var client = new ProjectClient("Cadence", "https://cadence.example/mcp", new Dictionary<string, string>(), [], stub);
        await Assert.ThrowsAsync<ProjectFailure>(() => new McpReadClient(client).CallAsync("unknown", null, default));
        Assert.Empty(stub.Requests);
    }
}
