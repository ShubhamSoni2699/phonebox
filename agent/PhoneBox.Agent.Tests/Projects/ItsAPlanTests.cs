using PhoneBox.Agent.Projects;
using Xunit;

namespace PhoneBox.Agent.Tests.Projects;

public sealed class ItsAPlanTests
{
    [Fact]
    public async Task StartedIssuesAndUnstartedIssuesGiveDistinctCounts()
    {
        using var stub = new StubHandler(r => StubHandler.Json(r.RequestUri!.AbsolutePath switch
        {
            "/api/me" => Fixtures.Read("itsaplan", "me"),
            "/api/issues" => Fixtures.Read("itsaplan", r.RequestUri.Query.Contains("stateTypes=started", StringComparison.Ordinal)
                ? "issues-started" : "issues-open"),
            "/api/projects" => Fixtures.Read("itsaplan", "projects"),
            "/api/notifications" => Fixtures.Read("itsaplan", "notifications"),
            "/api/notifications/unread" => Fixtures.Read("itsaplan", "unread"),
            "/api/cycles" => Fixtures.Read("itsaplan", "cycles"),
            "/api/projects/app/initiatives" => Fixtures.Read("itsaplan", "initiatives"),
            "/api/projects/trk/initiatives" => """{"items":[]}""",
            _ => throw new InvalidOperationException("Unexpected route"),
        }));
        using var reader = new ItsAPlanReader(new ManualTime(new DateTimeOffset(2026, 12, 1, 5, 0, 0, TimeSpan.Zero)), stub);
        var cfg = new AgentConfig { Projects = new() { ItsAPlan = new() { Url = "https://plan.example/api", Key = "fixture" } } };
        var view = Assert.IsType<ItsAPlanView>(await reader.ReadAsync(cfg, default));
        Assert.Equal(new IssueCounts(1, 1, 2, 2, 2), view.Counts);
        Assert.Equal("APP-338", view.Today[0].Key);
        Assert.Equal("Cycle 14", view.Cycle?.Name);
        Assert.Equal(2, view.Unread);
        Assert.Equal("at-risk", Assert.Single(view.Initiatives).Health);
        Assert.Equal(2, stub.Requests.Count(r => r.RequestUri!.AbsolutePath == "/api/issues"));
        Assert.All(stub.Requests, r => Assert.Equal(HttpMethod.Get, r.Method));
    }
}
