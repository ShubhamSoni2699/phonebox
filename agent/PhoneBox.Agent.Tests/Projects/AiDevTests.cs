using System.Text.Json;
using PhoneBox.Agent.Projects;
using Xunit;

namespace PhoneBox.Agent.Tests.Projects;

public sealed class AiDevTests
{
    [Fact]
    public async Task DashboardShowsOverdueDecisionsFirstAndReusesTheUsageView()
    {
        var time = new ManualTime(new DateTimeOffset(2026, 12, 1, 5, 0, 0, TimeSpan.Zero));
        using var stub = new StubHandler(r => StubHandler.Json(Fixtures.Read("aidev", r.RequestUri!.PathAndQuery switch
        {
            "/api/state?view=dashboard" => "state",
            "/api/usage" => "usage",
            _ => throw new InvalidOperationException("Unexpected route"),
        })));
        using var reader = new AiDevReader(time, stub);
        var cfg = new AgentConfig { Projects = new() { AiDev = new() { Url = "https://pilot.example", Key = "dashboard-fixture" } } };

        var view = Assert.IsType<AiDevView>(await reader.ReadAsync(cfg, default));
        Assert.True(view.Waiting[0].Overdue);
        Assert.Equal(2, view.Running.Count);
        Assert.Equal(3, view.Slots);
        Assert.Equal(93, view.Accounts[1].FiveHourPct);
        Assert.DoesNotContain("dashboard-fixture", JsonSerializer.Serialize(view));

        time.Advance(TimeSpan.FromSeconds(10));
        await reader.ReadAsync(cfg, default);
        Assert.Single(stub.Requests, r => r.RequestUri!.AbsolutePath == "/api/usage");
        Assert.All(stub.Requests, r => Assert.Equal(HttpMethod.Get, r.Method));
    }
}
