using System.Text.Json;
using PhoneBox.Agent.Projects;
using Xunit;

namespace PhoneBox.Agent.Tests.Projects;

public sealed class TrackItTests
{
    private static readonly DateTimeOffset Now = new(2026, 12, 1, 5, 0, 0, TimeSpan.Zero);
    private static AgentConfig Settings() => new() { Projects = new() { TrackIt = new() { Url = "https://track.example/api/v1", Key = "fixture" } } };

    private static StubHandler Track(params (string Path, string Fixture)[] fixtures) =>
        new(r => StubHandler.Json(Fixtures.Read("trackit", fixtures.Single(p => r.RequestUri!.AbsolutePath == "/api/v1" + p.Path).Fixture)));

    [Fact]
    public async Task StocksUseTheOpeningValueAndShowTheCurrentSession()
    {
        using var handler = Track(("/stocks/analytics", "analytics"), ("/stocks/holdings", "holdings"), ("/me", "me"));
        using var reader = new TrackItStocksReader(new ManualTime(Now), handler);
        var view = Assert.IsType<StocksView>(await reader.ReadAsync(Settings(), default));
        Assert.True(view.MarketOpen);
        Assert.Equal(TimeSpan.FromMinutes(5), reader.Interval(Now));
        Assert.Equal(11, view.Months.Count);
        Assert.True(view.Months[^1].Partial);
        Assert.Equal("2026-11", view.LastMonth!.Period);
        Assert.Equal(54200m, view.LastMonth.Pnl);
        Assert.Equal(2.52m, decimal.Round(view.LastMonth.Pct!.Value, 2));
        Assert.All(handler.Requests, r => Assert.Equal(HttpMethod.Get, r.Method));
    }

    [Fact]
    public async Task CashUsesRollingWindowsAndOmitsAccountIds()
    {
        using var handler = Track(("/cash/dashboard", "dashboard"), ("/cash/categories", "categories"),
            ("/cash/transactions", "transactions"), ("/accounts", "accounts"), ("/me", "me"));
        using var reader = new TrackItCashReader(new ManualTime(Now), handler);
        var view = Assert.IsType<CashView>(await reader.ReadAsync(Settings(), default));
        Assert.Equal("2026-11-25", view.Days[0].Date);
        Assert.Equal(7, view.Days.Count);
        Assert.Equal(487000m, view.Balance);
        Assert.Equal("••4821", view.Recent[0].Account);
        Assert.DoesNotContain("a_sav", JsonSerializer.Serialize(view));
        Assert.Null(view.CategoriesThisMonth);
        Assert.Single(handler.Requests, r => r.RequestUri!.AbsolutePath.EndsWith("/cash/categories"));
    }

    [Fact]
    public async Task AChangedStockSchemaIsUnreadable()
    {
        using var handler = new StubHandler(r => StubHandler.Json(r.RequestUri!.AbsolutePath.EndsWith("/me")
            ? Fixtures.Read("trackit", "me") : """{"data":{}}"""));
        using var reader = new TrackItStocksReader(new ManualTime(Now), handler);
        var failure = await Assert.ThrowsAsync<ProjectFailure>(() => reader.ReadAsync(Settings(), default));
        Assert.Equal("unreadable", failure.State);
    }
}
