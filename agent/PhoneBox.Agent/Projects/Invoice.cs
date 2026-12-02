using System.Globalization;
using System.Text.Json;

namespace PhoneBox.Agent.Projects;

public sealed record AgeingBucket(string Bucket, int Count, decimal Amount);
public sealed record FyMonth(string Period, decimal Gst, decimal Export);
public sealed record InvoiceRow(string Number, string Customer, decimal Amount, string Paid, string Date);
public sealed record InvoiceView(decimal MonthTotal, decimal? MonthChangePct, decimal FyTotal, decimal Outstanding, int OutstandingCount,
    decimal Overdue, int OverdueCount, string OverdueBasis, string Currency, IReadOnlyList<AgeingBucket> Ageing,
    IReadOnlyList<FyMonth> Year, IReadOnlyList<InvoiceRow> Recent);

public sealed class InvoiceReader(TimeProvider time, HttpMessageHandler? handler = null)
    : ProjectReader(time, "invoice", "Export Invoice", ["ei-month", "ei-receivables", "ei-ageing", "ei-year", "ei-recent"],
        ["/v1/dashboard/facts"], handler)
{
    protected override ProjectConnection Settings(AgentConfig cfg) => cfg.Projects.Invoice;
    public override TimeSpan Interval(DateTimeOffset now) => TimeSpan.FromMinutes(15);

    protected override async Task<object> ReadViewAsync(AgentConfig cfg, CancellationToken ct)
    {
        var today = DateOnly.FromDateTime(ProjectJson.IndiaTime(Time.GetUtcNow()).DateTime);
        var start = FinancialYear(today);
        var data = await ReadFactsAsync(Client, start, today, ct);
        var currency = data.Text("currency");
        if (currency.Length != 3 || !currency.All(char.IsAsciiLetterUpper)) throw new JsonException("Invalid currency");
        var facts = data.GetProperty("facts");
        var kpis = facts.GetProperty("kpis");
        var firstMonth = start.Month();
        var currentMonth = today.Month();
        var year = facts.Rows("revenueMonthly").Select(m => new FyMonth(Period(m.Text("month"), start), m.Number("gst"), m.Number("export")))
            .Where(m => string.CompareOrdinal(m.Period, firstMonth) >= 0 && string.CompareOrdinal(m.Period, currentMonth) <= 0)
            .OrderBy(m => m.Period, StringComparer.Ordinal).ToArray();
        var month = year.FirstOrDefault(m => m.Period == currentMonth);
        var ageing = facts.Rows("aging").Select(a => new AgeingBucket(a.Text("bucket"), a.Count("count"), a.Number("amount")))
            .ToDictionary(a => a.Bucket);
        var receivables = facts.Maybe("receivables");
        var dueDateAgeing = receivables.ValueKind == JsonValueKind.Object;
        string[] buckets = dueDateAgeing ? ["CURRENT", "1-30", "31-60", "61-90", "90+"] : ["0-30", "31-60", "60+"];
        var ordered = buckets.Select(b => ageing[b]).ToArray();
        var recent = facts.Rows("recentInvoices").Select(i => new InvoiceRow(ProjectJson.Short(i.Text("invoiceNumber"), 24),
            ProjectJson.Short(i.Text("buyerName"), 18), i.Number("total"), i.Text("paymentStatus").ToLowerInvariant() switch
            {
                "paid" => "paid", "partially_paid" or "partial" => "part", "unpaid" or "pending" => "unpaid",
                _ => "unknown",
            }, i.Text("date"))).OrderByDescending(i => i.Date, StringComparer.Ordinal).Take(8).ToArray();
        var older = ordered.Skip(1).ToArray();
        return new InvoiceView(month is null ? 0 : month.Gst + month.Export, kpis.Number("momGrowthPercent"), year.Sum(m => m.Gst + m.Export),
            dueDateAgeing ? receivables.Number("outstandingTotal") : ordered.Sum(a => a.Amount),
            dueDateAgeing ? receivables.Count("outstandingCount") : ordered.Sum(a => a.Count),
            dueDateAgeing ? receivables.Number("overdueTotal") : older.Sum(a => a.Amount),
            dueDateAgeing ? receivables.Count("overdueCount") : older.Sum(a => a.Count),
            dueDateAgeing ? "due" : "age", currency, ordered, year, recent);
    }

    private static string Period(string label, DateOnly start)
    {
        if (!DateTime.TryParseExact(label.Trim(), "MMM", CultureInfo.InvariantCulture, DateTimeStyles.None, out var month))
            return ProjectJson.Month(label);
        return new DateOnly(start.Year + (month.Month < start.Month ? 1 : 0), month.Month, 1).Month();
    }

    private static DateOnly FinancialYear(DateOnly today) => new(today.Month < 4 ? today.Year - 1 : today.Year, 4, 1);

    private static async Task<JsonElement> ReadFactsAsync(ProjectClient client, DateOnly start, DateOnly today, CancellationToken ct)
    {
        var payload = (await ReadJsonAsync(client, $"/v1/dashboard/facts?{ProjectJson.Range(start, today)}", ct)).GetProperty("data");
        if (payload.GetProperty("completeness").Text("state") != "SOURCE_MODEL_LOADED")
            throw new ProjectFailure("unreadable", "Export Invoice reports are incomplete");
        return payload;
    }

    protected override async Task<ProjectTest> ProbeAsync(ProjectClient client, CancellationToken ct)
    {
        var today = DateOnly.FromDateTime(ProjectJson.IndiaTime(Time.GetUtcNow()).DateTime);
        (await ReadFactsAsync(client, FinancialYear(today), today, ct)).GetProperty("facts");
        return new(true, "Connected to Export Invoice.");
    }
}
