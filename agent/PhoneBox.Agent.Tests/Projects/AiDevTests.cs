using System.Text.Json;
using System.Text.Json.Nodes;
using PhoneBox.Agent.Projects;
using Xunit;

namespace PhoneBox.Agent.Tests.Projects;

public sealed class AiDevTests
{
    [Fact]
    public async Task RunningAndAutopilotShowTaskTitlesWithoutWorkflowInstructions()
    {
        var state = JsonNode.Parse(Fixtures.Read("aidev", "state"))!;
        var workflows = state["workflows"]!.AsArray();
        workflows[0]!["task"] = "Private instructions for the linked workflow";
        workflows[1]!["task"] = "Private instructions for the standalone workflow";
        workflows[1]!.AsObject().Remove("coordination_task_id");
        using var stub = new StubHandler(r => StubHandler.Json(r.RequestUri!.AbsolutePath == "/api/state"
            ? state.ToJsonString() : Fixtures.Read("aidev", "usage")));
        using var reader = new AiDevReader(TimeProvider.System, stub);
        var cfg = new AgentConfig { Projects = new() { AiDev = new() { Url = "https://pilot.example", Key = "fixture" } } };

        var view = Assert.IsType<AiDevView>(await reader.ReadAsync(cfg, default));

        Assert.Equal("Add ETag cache to the reader", Assert.Single(view.Running, j => j.Role == "builder").Task);
        Assert.Equal("Add ETag cache to the reader", Assert.Single(view.Projects, p => p.Project == "track-it").Now);
        Assert.Equal("Standalone job", Assert.Single(view.Running, j => j.Role == "reviewer").Task);
        Assert.DoesNotContain("Private instructions", JsonSerializer.Serialize(view));
    }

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
