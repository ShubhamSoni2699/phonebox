using System.Text.Json;
using System.Text.Json.Nodes;
using PhoneBox.Agent.Projects;
using Xunit;

namespace PhoneBox.Agent.Tests.Projects;

public sealed class InvoiceTests
{
    [Fact]
    public void AddingTheInvoiceTemplateKeepsItDisabledAndUpright()
    {
        var path = Path.GetTempFileName();
        try
        {
            File.WriteAllText(path, """{"pages":[{"template":"home"},{"template":"export-invoice"}]}""");
            var config = new ConfigStore(path);
            var invoice = config.Get().Pages.Single(p => p.Id == "export-invoice");
            Assert.False(invoice.Enabled);
            Assert.True(invoice.Upright);
            Assert.All(invoice.Widgets!, widget => Assert.NotNull(widget.Upright));
        }
        finally { File.Delete(path); }
    }

    [Theory]
    [InlineData(2027, 2, 10, "2026-04-01")]
    [InlineData(2026, 12, 1, "2026-04-01")]
    [InlineData(2026, 3, 31, "2025-04-01")]
    public async Task ReadsTheFinancialYearStartingInApril(int year, int month, int day, string from)
    {
        using var stub = StubHandler.Ok(Fixtures.Read("invoice", "facts"));
        using var reader = new InvoiceReader(new ManualTime(new DateTimeOffset(year, month, day, 5, 0, 0, TimeSpan.Zero)), stub);
        var view = Assert.IsType<InvoiceView>(await reader.ReadAsync(Settings(), default));
        Assert.Contains($"from={from}&to={year:D4}-{month:D2}-{day:D2}", Assert.Single(stub.Requests).RequestUri!.Query);
        Assert.Equal(3, view.Ageing.Count);
        Assert.Equal(135500m, view.Overdue);
        Assert.Equal("age", view.OverdueBasis);
        Assert.DoesNotContain("Handelsgesellschaft", JsonSerializer.Serialize(view));
    }

    [Fact]
    public async Task ShowsDueDateAgeingWhenTheApiProvidesIt()
    {
        using var stub = StubHandler.Ok(Fixtures.Read("invoice", "facts-current"));
        using var reader = new InvoiceReader(new ManualTime(new DateTimeOffset(2026, 12, 1, 5, 0, 0, TimeSpan.Zero)), stub);
        var view = Assert.IsType<InvoiceView>(await reader.ReadAsync(Settings(), default));
        Assert.Equal(5, view.Ageing.Count);
        Assert.Equal("due", view.OverdueBasis);
        Assert.Equal(215500m, view.Overdue);
        Assert.Equal(85000m, view.MonthTotal);
        Assert.Equal(3935000m, view.FyTotal);
        Assert.Equal(9, view.Year.Count);
        Assert.Equal("2026-12", view.Year[^1].Period);
    }

    [Fact]
    public async Task TheYearIncludesCreditNotesAndZeroMonthsThroughToday()
    {
        var response = JsonNode.Parse(Fixtures.Read("invoice", "facts-current"))!;
        response["data"]!["facts"]!["revenueMonthly"] = JsonNode.Parse("""
            [
              {"month":"Jul","gst":0,"export":0},
              {"month":"Apr","gst":100,"export":50},
              {"month":"May","gst":0,"export":0},
              {"month":"Jun","gst":-40,"export":-15}
            ]
            """);
        using var stub = StubHandler.Ok(response.ToJsonString());
        using var reader = new InvoiceReader(new ManualTime(new DateTimeOffset(2026, 6, 30, 5, 0, 0, TimeSpan.Zero)), stub);
        var view = Assert.IsType<InvoiceView>(await reader.ReadAsync(Settings(), default));

        Assert.Equal(-55m, view.MonthTotal);
        Assert.Equal(95m, view.FyTotal);
        Assert.Equal(new[] { "2026-04", "2026-05", "2026-06" }, view.Year.Select(month => month.Period));
    }

    private static AgentConfig Settings() => new()
    {
        Projects = new() { Invoice = new() { Url = "https://invoice.example", Key = "fixture" } },
    };
}
