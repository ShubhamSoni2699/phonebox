using System.Text.Json;
using Microsoft.Extensions.Logging.Abstractions;
using PhoneBox.Agent.Projects;
using Xunit;

namespace PhoneBox.Agent.Tests.Projects;

public sealed class HaExtrasTests
{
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
