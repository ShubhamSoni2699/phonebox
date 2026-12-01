using System.Net;
using System.Text;
using PhoneBox.Agent.Projects;
using Xunit;

namespace PhoneBox.Agent.Tests.Projects;

/// <summary>A scripted HTTP handler that records every request it is sent.</summary>
public sealed class StubHandler(Func<HttpRequestMessage, HttpResponseMessage> answer) : HttpMessageHandler
{
    public List<HttpRequestMessage> Requests { get; } = [];
    public int Calls => Requests.Count;

    protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
    {
        Requests.Add(request);
        return Task.FromResult(answer(request));
    }

    public static HttpResponseMessage Json(string body, HttpStatusCode status = HttpStatusCode.OK, string? etag = null)
    {
        var r = new HttpResponseMessage(status) { Content = new StringContent(body, Encoding.UTF8, "application/json") };
        if (etag is not null) r.Headers.ETag = new System.Net.Http.Headers.EntityTagHeaderValue(etag);
        return r;
    }

    public static StubHandler Ok(string body) => new(_ => Json(body));
}

public sealed class ProjectClientTests
{
    private static ProjectClient Client(HttpMessageHandler handler, string[]? routes = null, Dictionary<string, string>? headers = null) =>
        new("Track-IT", "https://track.example/api/v1", headers ?? new Dictionary<string, string> { ["Authorization"] = "Bearer k" },
            routes ?? ["/me", "/stocks/holdings", "/projects/{key}/initiatives"], handler);

    [Fact]
    public async Task OnlyListedRoutesAreRequested()
    {
        var stub = StubHandler.Ok("{}");
        var c = Client(stub, routes: ["/stocks/holdings"]);
        var e = await Assert.ThrowsAsync<ProjectFailure>(() => c.GetJsonAsync("/cash/transactions", default));
        Assert.Equal("unreadable", e.State);
        Assert.Equal(0, stub.Calls);
    }

    [Fact]
    public async Task ARoutePlaceholderMatchesOneSegment()
    {
        var stub = StubHandler.Ok("[]");
        var c = Client(stub);
        using var _ = await c.GetJsonAsync("/projects/APP/initiatives", default);
        await Assert.ThrowsAsync<ProjectFailure>(() => c.GetJsonAsync("/projects/APP/x/initiatives", default));
        await Assert.ThrowsAsync<ProjectFailure>(() => c.GetJsonAsync("/projects/../initiatives", default));
        Assert.Equal(1, stub.Calls);
    }

    [Fact]
    public async Task QueryStringsAreAllowedAndSent()
    {
        var stub = StubHandler.Ok("{}");
        using var _ = await Client(stub).GetJsonAsync("/stocks/holdings?from=2026-01-01", default);
        Assert.Equal("https://track.example/api/v1/stocks/holdings?from=2026-01-01", stub.Requests[0].RequestUri!.ToString());
    }

    [Fact]
    public async Task EverythingSentIsGetWithTheHeaders()
    {
        var stub = StubHandler.Ok("{}");
        var c = Client(stub);
        using (await c.GetJsonAsync("/me", default)) { }
        using (await c.GetJsonAsync("/stocks/holdings", default)) { }
        Assert.All(stub.Requests, r => Assert.Equal(HttpMethod.Get, r.Method));
        Assert.All(stub.Requests, r => Assert.Equal("Bearer k", r.Headers.Authorization!.ToString()));
    }

    [Fact]
    public async Task RedirectIsNotFollowed()
    {
        var stub = new StubHandler(_ => new HttpResponseMessage(HttpStatusCode.Found) { Headers = { Location = new Uri("https://evil.example/") } });
        var e = await Assert.ThrowsAsync<ProjectFailure>(() => Client(stub).GetJsonAsync("/me", default));
        Assert.Equal("unreachable", e.State);
        Assert.Equal(1, stub.Calls);
    }

    [Fact]
    public void PlainHttpOnlyToLoopback()
    {
        Assert.Throws<ArgumentException>(() => new ProjectClient("X", "http://home-server:8450/api", new Dictionary<string, string>(), ["/me"]));
        Assert.Throws<ArgumentException>(() => new ProjectClient("X", "ftp://127.0.0.1/", new Dictionary<string, string>(), ["/me"]));
        _ = new ProjectClient("X", "http://127.0.0.1:8766", new Dictionary<string, string>(), ["/api/usage"]);
        _ = new ProjectClient("X", "http://localhost:8766", new Dictionary<string, string>(), ["/api/usage"]);
        _ = new ProjectClient("X", "https://home-server.example.ts.net:8443", new Dictionary<string, string>(), ["/api/usage"]);
    }

    [Theory]
    [InlineData(401, "refused")]
    [InlineData(403, "refused")]
    [InlineData(429, "limited")]
    [InlineData(503, "unreachable")]
    [InlineData(404, "unreadable")]
    public async Task StatusesMapToStates(int status, string state)
    {
        var stub = new StubHandler(_ => StubHandler.Json("{}", (HttpStatusCode)status));
        var e = await Assert.ThrowsAsync<ProjectFailure>(() => Client(stub).GetJsonAsync("/me", default));
        Assert.Equal(state, e.State);
        Assert.Contains("Track-IT", e.Message);
    }

    [Fact]
    public async Task RetryAfterIsKept()
    {
        var stub = new StubHandler(_ =>
        {
            var r = StubHandler.Json("{}", HttpStatusCode.TooManyRequests);
            r.Headers.RetryAfter = new System.Net.Http.Headers.RetryConditionHeaderValue(TimeSpan.FromSeconds(120));
            return r;
        });
        var e = await Assert.ThrowsAsync<ProjectFailure>(() => Client(stub).GetJsonAsync("/me", default));
        Assert.Equal(TimeSpan.FromSeconds(120), e.RetryAfter);
    }

    [Fact]
    public async Task UnchangedAnswerComesFromTheCache()
    {
        var n = 0;
        var stub = new StubHandler(r => n++ == 0 ? StubHandler.Json("""{"v":1}""", etag: "\"a\"") : new HttpResponseMessage(HttpStatusCode.NotModified));
        var c = Client(stub);
        using (await c.GetJsonAsync("/me", default)) { }
        using var second = await c.GetJsonAsync("/me", default);
        Assert.Equal("\"a\"", stub.Requests[1].Headers.IfNoneMatch.Single().Tag);
        Assert.Equal(1, second.RootElement.GetProperty("v").GetInt32());
    }

    [Fact]
    public async Task BodyOverFourMegabytesIsUnreadable()
    {
        var big = "\"" + new string('a', 4 * 1024 * 1024) + "\"";
        var e = await Assert.ThrowsAsync<ProjectFailure>(() => Client(StubHandler.Ok(big)).GetJsonAsync("/me", default));
        Assert.Equal("unreadable", e.State);
    }

    [Fact]
    public async Task InvalidJsonIsUnreadable()
    {
        var e = await Assert.ThrowsAsync<ProjectFailure>(() => Client(StubHandler.Ok("<html>")).GetJsonAsync("/me", default));
        Assert.Equal("unreadable", e.State);
    }

    [Fact]
    public async Task TheKeyNeverAppearsInANote()
    {
        var stub = new StubHandler(_ => throw new HttpRequestException("failed https://x/?key=trk_live_SECRET Bearer trk_live_SECRET"));
        var c = Client(stub, headers: new Dictionary<string, string> { ["Authorization"] = "Bearer trk_live_SECRET" });
        var e = await Assert.ThrowsAsync<ProjectFailure>(() => c.GetJsonAsync("/me", default));
        Assert.Equal("unreachable", e.State);
        Assert.DoesNotContain("SECRET", e.Message);
        Assert.Null(e.InnerException);
    }

    [Fact]
    public async Task RpcPostsJsonToTheBaseAddressAndReadsAnEventStream()
    {
        var stub = new StubHandler(_ => new HttpResponseMessage(HttpStatusCode.OK)
        {
            Content = new StringContent("event: message\ndata: {\"jsonrpc\":\"2.0\",\"id\":1,\"result\":{\"ok\":true}}\n\n", Encoding.UTF8, "text/event-stream"),
            Headers = { { "Mcp-Session-Id", "s1" } },
        });
        var c = new ProjectClient("Cadence", "https://cadence.example/mcp", new Dictionary<string, string> { ["Authorization"] = "Bearer t" }, [], stub);
        var (body, headers) = await c.PostRpcAsync("""{"jsonrpc":"2.0","id":1,"method":"initialize"}""", null, default);
        using (body)
        {
            Assert.True(body!.RootElement.GetProperty("result").GetProperty("ok").GetBoolean());
            Assert.Equal("s1", headers.GetValues("Mcp-Session-Id").Single());
        }
        Assert.Equal(HttpMethod.Post, stub.Requests[0].Method);
        Assert.Equal("https://cadence.example/mcp", stub.Requests[0].RequestUri!.ToString());
    }

    [Fact]
    public async Task RpcNotificationAcceptsAnEmptyAcknowledgement()
    {
        using var stub = new StubHandler(_ => new HttpResponseMessage(HttpStatusCode.Accepted));
        var client = Client(stub);
        var (body, _) = await client.PostRpcAsync("""{"jsonrpc":"2.0","method":"notifications/initialized"}""", null, default);
        Assert.Null(body);
    }
}
