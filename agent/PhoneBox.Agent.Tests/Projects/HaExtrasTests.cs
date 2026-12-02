using System.Text.Json;
using Microsoft.Extensions.Logging.Abstractions;
using PhoneBox.Agent.Projects;
using Xunit;

namespace PhoneBox.Agent.Tests.Projects;

public sealed class HaExtrasTests
{
    private sealed class HaHandler(Task readAllowed) : HttpMessageHandler
    {
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            await readAllowed.WaitAsync(ct);
            var fixture = request.RequestUri!.AbsolutePath == "/api/states" ? "states" : "history";
            return StubHandler.Json(Fixtures.Read("ha", fixture));
        }
    }

    [Theory]
    [InlineData(false, false)]
    [InlineData(false, true)]
    [InlineData(true, false)]
    [InlineData(true, true)]
    public async Task RemovingAnEntityOrAttentionDropsCachedAndInFlightSnapshots(bool changeDuringRead, bool removeAttention)
    {
        const string original = """
            {"homeAssistant":{"url":"https://ha.example","token":"fixture"},
             "pages":[{"id":"ha","widgets":[{"type":"ha-climate","options":{"entities":"sensor.living_temperature"}},
                                            {"type":"ha-attention"}]}]}
            """;
        var path = Path.GetTempFileName();
        try
        {
            File.WriteAllText(path, original);
            var config = new ConfigStore(path);
            var time = new ManualTime(new DateTimeOffset(2026, 12, 1, 5, 0, 0, TimeSpan.Zero));
            var allowRead = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            using var handler = new HaHandler(allowRead.Task);
            using var reader = new HaExtrasReader(time, handler);
            using var hub = new ProjectsHub(config, [reader], time, NullLogger<ProjectsHub>.Instance);
            hub.Get("ha");
            var read = hub.TickAsync(default);
            if (!changeDuringRead)
            {
                allowRead.SetResult();
                await read;
                var previous = Assert.IsType<HaView>(hub.Get("ha")!.Data);
                Assert.Single(previous.Climate);
                Assert.NotEmpty(previous.Attention.LowBattery);
            }

            var updated = removeAttention ? original.Replace("ha-attention", "clock")
                : original.Replace("sensor.living_temperature", "sensor.bedroom_temperature");
            Assert.Null(config.Save(updated));
            if (changeDuringRead)
            {
                allowRead.SetResult();
                await read;
            }
            Assert.Null(hub.Get("ha")!.Data);
            await hub.TickAsync(default);
            var current = Assert.IsType<HaView>(hub.Get("ha")!.Data);
            if (removeAttention) Assert.Empty(current.Attention.LowBattery);
            else Assert.Equal("sensor.bedroom_temperature", Assert.Single(current.Climate).Entity);
        }
        finally { File.Delete(path); File.Delete(path + ".bak"); }
    }

    [Fact]
    public async Task AReadOnlyWidgetCannotEnableSwitching()
    {
        var path = Path.GetTempFileName();
        try
        {
            File.WriteAllText(path, """
                {"pages":[{"widgets":[{"type":"ha-media","options":{"items":[{"id":"media_player.room","control":true}]}}]}]}
                """);
            var config = new ConfigStore(path);
            Assert.Contains(config.Get().Widgets(), w => w.Type == "ha-media");
            var ha = new HomeAssistant(config, NullLogger<HomeAssistant>.Instance);
            Assert.Equal("switching this entity is not allowed in the widget's settings", await ha.ToggleAsync("media_player.room"));
        }
        finally { File.Delete(path); }
    }

    [Fact]
    public async Task ClimateHistoryIsLimitedToPickedEntitiesAndAttentionHasBatteryNames()
    {
        using var stub = new StubHandler(r => StubHandler.Json(Fixtures.Read("ha", r.RequestUri!.AbsolutePath == "/api/states" ? "states" : "history")));
        using var reader = new HaExtrasReader(new ManualTime(new DateTimeOffset(2026, 12, 1, 5, 0, 0, TimeSpan.Zero)), stub);
        var cfg = new AgentConfig
        {
            HomeAssistant = new() { Url = "https://ha.example", Token = "fixture" },
            Pages =
            [
                new() { Widgets =
                [
                    new() { Type = "ha-climate", Options = JsonSerializer.Deserialize<Dictionary<string, JsonElement>>(
                        """{"items":[{"id":"sensor.living_temperature"}]}""") },
                    new() { Type = "ha-attention" },
                ] },
            ],
        };
        var view = Assert.IsType<HaView>(await reader.ReadAsync(cfg, default));
        Assert.Equal(24, Assert.Single(view.Climate).Hourly.Count);
        Assert.Equal(22.1, view.Climate[0].Hourly[0]!.Value, 6);
        Assert.Equal(12, Assert.Single(view.Attention.LowBattery).Pct);
        Assert.Contains("filter_entity_id=sensor.living_temperature", stub.Requests[0].RequestUri!.Query);
        Assert.All(stub.Requests, r => Assert.Equal(HttpMethod.Get, r.Method));
    }
}
