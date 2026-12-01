using System.Globalization;
using System.Text.Json;

namespace PhoneBox.Agent.Projects;

public sealed record MonthReturn(string Period, decimal Pnl, decimal? Pct, bool Partial);
public sealed record Point(string Period, decimal Value);
public sealed record HoldingRow(string Ticker, string Name, decimal Value, decimal DayPnl, decimal DayPct, decimal TotalPnl, decimal TotalPct);
public sealed record StocksView(decimal Value, decimal Invested, decimal TodayPnl, decimal TodayPct, decimal XirrPct,
    decimal TotalPnl, decimal TotalPct, MonthReturn? LastMonth, IReadOnlyList<MonthReturn> Months, IReadOnlyList<Point> Line,
    IReadOnlyList<HoldingRow> Movers, IReadOnlyList<HoldingRow> Biggest, bool MarketOpen, string AsOfDate);
public sealed record DaySpend(string Date, decimal Spent);
public sealed record CategoryShare(string Name, decimal Total, decimal Pct);
public sealed record TxnRow(string Date, string Category, decimal Amount, string Kind, string? Account);
public sealed record AccountRow(string Name, string? Last4, decimal Balance);
public sealed record MonthFlow(string Period, decimal Income, decimal Expense);
public sealed record CashView(decimal Today, decimal Week, decimal Month, IReadOnlyList<DaySpend> Days, decimal CategoryTotal,
    IReadOnlyList<CategoryShare> Categories, IReadOnlyList<CategoryShare>? CategoriesThisMonth, IReadOnlyList<TxnRow> Recent,
    decimal Balance, IReadOnlyList<AccountRow> Accounts, IReadOnlyList<MonthFlow> Months, decimal? SavingPct);

/// <summary>Shares the daily /me result across Stocks and Cash.</summary>
public sealed class TrackItKeyExpiry : IDisposable
{
    private sealed record Expiry((string? Url, string? Key) Connection, DateOnly Date, string? Ends);
    private readonly SemaphoreSlim _gate = new(1, 1);
    private volatile Expiry? _latest;

    internal string? Ending((string? Url, string? Key) connection) =>
        _latest is { } latest && latest.Connection == connection ? latest.Ends : null;

    internal async Task RefreshAsync((string? Url, string? Key) connection, DateOnly date, ProjectClient client, CancellationToken ct)
    {
        await _gate.WaitAsync(ct);
        try
        {
            if (_latest is { } latest && latest.Connection == connection && latest.Date == date) return;
            using var document = await client.GetJsonAsync("/me", ct);
            _latest = new(connection, date, ReadExpiry(document.RootElement.GetProperty("data").GetProperty("key")));
        }
        finally { _gate.Release(); }
    }

    internal static string? ReadExpiry(JsonElement key) =>
        DateTimeOffset.TryParse(key.OptionalText("expiresAt"), CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var expires)
            ? DateOnly.FromDateTime(ProjectJson.IndiaTime(expires).DateTime).Iso() : null;

    public void Dispose() => _gate.Dispose();
}

public abstract class TrackItReader(TimeProvider time, string id, string[] widgets, string[] routes, HttpMessageHandler? handler,
    TrackItKeyExpiry? keyExpiry) : ProjectReader(time, id, "Track-IT", widgets, routes, handler)
{
    private readonly TrackItKeyExpiry _keyExpiry = keyExpiry ?? new();

    protected override ProjectConnection Settings(AgentConfig cfg) => cfg.Projects.TrackIt;

    public override string? KeyEnds(AgentConfig cfg) => _keyExpiry.Ending(Connection(cfg)) ?? base.KeyEnds(cfg);

    protected Task RefreshExpiryAsync(AgentConfig cfg, DateOnly today, CancellationToken ct) =>
        _keyExpiry.RefreshAsync(Connection(cfg), today, Client, ct);

    protected async Task<JsonElement> ReadDataAsync(string path, CancellationToken ct) =>
        (await ReadJsonAsync(path, ct)).GetProperty("data");

    protected override async Task<ProjectTest> ProbeAsync(ProjectClient client, CancellationToken ct)
    {
        var me = (await ReadJsonAsync(client, "/me", ct)).GetProperty("data");
        var key = me.GetProperty("key");
        var scopes = key.Rows("scopes").Select(s => s.GetString() ?? "").ToArray();
        var ends = TrackItKeyExpiry.ReadExpiry(key);
        if (!(scopes.Contains("stocks") && scopes.Contains("cash")))
            return new(false, "The Track-IT key needs the stocks and cash scopes.", scopes, ends);
        var extra = scopes.Where(s => s is not ("stocks" or "cash")).ToArray();
        var workspace = ProjectJson.Short(me.GetProperty("workspace").Text("name"));
        return new(true, extra.Length == 0 ? $"Connected as {workspace}" :
            $"Connected as {workspace}. This key can also read {string.Join(", ", extra)}. Make one with stocks and cash only.", scopes, ends);
    }
}

public sealed class TrackItStocksReader(TimeProvider time, HttpMessageHandler? handler = null, TrackItKeyExpiry? keyExpiry = null)
    : TrackItReader(time, "trackit-stocks", ["tk-today", "tk-returns", "tk-movers", "tk-monthly", "tk-holdings"],
        ["/stocks/analytics", "/stocks/holdings", "/me"], handler, keyExpiry)
{
    private static bool MarketOpen(DateTimeOffset now)
    {
        var india = ProjectJson.IndiaTime(now);
        return india.DayOfWeek is not (DayOfWeek.Saturday or DayOfWeek.Sunday) &&
            india.TimeOfDay >= new TimeSpan(9, 15, 0) && india.TimeOfDay < new TimeSpan(15, 30, 0);
    }

    public override TimeSpan Interval(DateTimeOffset now) => TimeSpan.FromMinutes(MarketOpen(now) ? 5 : 30);

    protected override async Task<object> ReadViewAsync(AgentConfig cfg, CancellationToken ct)
    {
        var now = Time.GetUtcNow();
        var today = DateOnly.FromDateTime(ProjectJson.IndiaTime(now).DateTime);
        var from = new DateOnly(today.Year, today.Month, 1).AddMonths(-11);
        var analytics = await ReadDataAsync($"/stocks/analytics?{ProjectJson.Range(from, today)}", ct);
        var holdings = (await ReadDataAsync("/stocks/holdings", ct)).EnumerateArray().Select(h => new HoldingRow(
            h.Text("ticker"), ProjectJson.Short(h.Text("name")), h.Number("currentValue"), h.Number("todaysChange"),
            h.Number("todaysChangePercent"), h.Number("unrealisedPnl"), h.Number("unrealisedPnlPercent"))).ToArray();
        await RefreshExpiryAsync(cfg, today, ct);

        var monthly = analytics.GetProperty("monthly");
        var line = Series(monthly, "currentValue");
        var months = MonthlyReturns(monthly, today.Month());
        var invested = analytics.Number("invested");
        var total = analytics.Number("unrealisedPnl");
        return new StocksView(analytics.Number("currentValue"), invested, analytics.Number("todaysPnl"), analytics.Number("todaysPnlPercent"),
            analytics.Number("xirrPercent"), total, invested > 0 ? total / invested * 100 : 0, months.LastOrDefault(m => !m.Partial),
            months, line, holdings.OrderByDescending(h => Math.Abs(h.DayPct)).Take(6).ToArray(),
            holdings.OrderByDescending(h => h.Value).Take(5).ToArray(), MarketOpen(now), today.Iso());
    }

    private static Point[] Series(JsonElement monthly, string series) =>
        monthly.Rows(series).Select(row => new Point(ProjectJson.Month(row.Text("period")), row.Number("value")))
            .OrderBy(p => p.Period, StringComparer.Ordinal).ToArray();

    internal static MonthReturn[] MonthlyReturns(JsonElement monthly, string currentMonth)
    {
        var unrealised = Series(monthly, "unrealisedPnl").ToDictionary(p => p.Period, p => p.Value);
        var realised = Series(monthly, "realisedPnl").ToDictionary(p => p.Period, p => p.Value);
        var values = Series(monthly, "currentValue");
        return values.Zip(values.Skip(1), (opening, ending) =>
        {
            var pnl = unrealised[ending.Period] - unrealised[opening.Period] + realised.GetValueOrDefault(ending.Period);
            return new MonthReturn(ending.Period, pnl, opening.Value > 0 ? pnl / opening.Value * 100 : null, ending.Period == currentMonth);
        }).ToArray();
    }
}

public sealed class TrackItCashReader(TimeProvider time, HttpMessageHandler? handler = null, TrackItKeyExpiry? keyExpiry = null)
    : TrackItReader(time, "trackit-cash", ["tk-spend", "tk-categories", "tk-recent", "tk-balance", "tk-months"],
        ["/cash/dashboard", "/cash/categories", "/cash/transactions", "/accounts", "/me"], handler, keyExpiry)
{
    public override TimeSpan Interval(DateTimeOffset now) => TimeSpan.FromMinutes(15);

    protected override async Task<object> ReadViewAsync(AgentConfig cfg, CancellationToken ct)
    {
        var today = DateOnly.FromDateTime(ProjectJson.IndiaTime(Time.GetUtcNow()).DateTime);
        var monthStart = new DateOnly(today.Year, today.Month, 1);
        var rolling = ProjectJson.Range(today.AddDays(-29), today);
        var dashboard = await ReadDataAsync($"/cash/dashboard?{ProjectJson.Range(monthStart.AddMonths(-5), today)}", ct);
        var categories = await ReadDataAsync($"/cash/categories?{rolling}", ct);
        var calendar = cfg.Widgets(enabledPagesOnly: true).Any(w => w.Type == "tk-categories" && w.Str("window") == "month")
            ? Shares(await ReadDataAsync($"/cash/categories?{ProjectJson.Range(monthStart, today)}", ct)) : null;
        var transactions = await ReadDataAsync($"/cash/transactions?{rolling}&page=1&pageSize=8", ct);
        var accounts = (await ReadDataAsync("/accounts", ct)).EnumerateArray().ToArray();
        await RefreshExpiryAsync(cfg, today, ct);

        var byDate = dashboard.Rows("daily").ToDictionary(row => ProjectJson.Day(row.Text("date")), row => row.Number("spent"));
        var days = Enumerable.Range(-6, 7).Select(i => today.AddDays(i))
            .Select(d => new DaySpend(d.Iso(), byDate.GetValueOrDefault(d))).ToArray();
        var last4 = accounts.ToDictionary(a => a.Text("id"), LastFour);
        var recent = transactions.EnumerateArray().OrderByDescending(t => t.Text("date"), StringComparer.Ordinal).Take(8).Select(t =>
        {
            var number = t.OptionalText("accountId") is { } id ? last4.GetValueOrDefault(id) : null;
            return new TxnRow(t.Text("date"), ProjectJson.Short(t.OptionalText("category") ?? "Uncategorised"), t.Number("amount"),
                t.Flag("isTransfer") ? "transfer" : t.Text("type").ToLowerInvariant(), number is null ? null : $"••{number}");
        }).ToArray();
        var balances = accounts.Where(a => a.Flag("isActive") && a.Text("type") is ("savings" or "current" or "wallet"))
            .Select(a => new AccountRow(CultureInfo.InvariantCulture.TextInfo.ToTitleCase(a.Text("type")), LastFour(a), a.Number("currentBalance")))
            .OrderByDescending(a => a.Balance).ToArray();
        var months = dashboard.Rows("monthly").Select(m => new MonthFlow(ProjectJson.Month(m.Text("period")), m.Number("income"), m.Number("expense")))
            .OrderBy(m => m.Period, StringComparer.Ordinal).TakeLast(6).ToArray();
        var lastComplete = months.LastOrDefault(m => string.CompareOrdinal(m.Period, today.Month()) < 0);
        return new CashView(days[^1].Spent, days.Sum(d => d.Spent), byDate.Where(d => d.Key >= today.AddDays(-29) && d.Key <= today).Sum(d => d.Value),
            days, categories.Number("expense"), Shares(categories), calendar, recent, balances.Sum(a => a.Balance), balances, months,
            lastComplete is { Income: > 0 } ? (lastComplete.Income - lastComplete.Expense) / lastComplete.Income * 100 : null);
    }

    private static string? LastFour(JsonElement account) =>
        account.OptionalText("numberLast4") is { Length: 4 } value && value.All(char.IsAsciiDigit) ? value : null;

    private static CategoryShare[] Shares(JsonElement categories) => categories.Rows("categories").Select(c =>
        new CategoryShare(ProjectJson.Short(c.Text("name")), c.Number("total"), c.Number("percent"))).OrderByDescending(c => c.Total).ToArray();
}
