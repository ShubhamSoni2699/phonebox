using PhoneBox.Agent.Projects;
using Xunit;

namespace PhoneBox.Agent.Tests.Projects;

public sealed class ProjectTestRouteTests
{
    [Fact]
    public async Task TestUsesTheSavedKeyOnlyForTheSameAddress()
    {
        using var stub = StubHandler.Ok(Fixtures.Read("trackit", "me"));
        using var reader = new TrackItStocksReader(TimeProvider.System, stub);
        var saved = new ProjectConnection { Url = "https://track.example/api/v1", Key = "fixture" };

        var changed = ProjectsConfig.ForTest(saved, new("https://track.example/API/v1", null));
        Assert.False((await reader.TestAsync(changed, default)).Ok);
        Assert.Empty(stub.Requests);

        var matching = ProjectsConfig.ForTest(saved, new("https://TRACK.example/api/v1/", null));
        Assert.True((await reader.TestAsync(matching, default)).Ok);
        Assert.Equal("fixture", Assert.Single(stub.Requests).Headers.Authorization!.Parameter);
        Assert.False(Lan.AllowedOverLan("/api/settings/projects/trackit/test"));
    }
}
