using System.Text.Json;

namespace PhoneBox.Agent.Projects;

public sealed record FocusItem(string Title, bool Done, string? Source);
public sealed record TodayView(int Done, int Total, bool CheckinDone, int Streak);
public sealed record AgendaDay(string Date, IReadOnlyList<string> Todos, IReadOnlyList<string> Due);
public sealed record PlateItem(string Title, string Bucket, int Moved);
public sealed record GoalRow(string Title, string Horizon, decimal? Progress, string Pace, decimal? PaceTarget);
public sealed record ScoreWeek(string Week, decimal? Average);
public sealed record CadenceView(IReadOnlyList<FocusItem> Top3, TodayView Today, IReadOnlyList<AgendaDay> Week,
    IReadOnlyList<PlateItem> Plate, IReadOnlyList<GoalRow> Goals, IReadOnlyList<ScoreWeek> Scorecard);

public sealed class CadenceReader(TimeProvider time, HttpMessageHandler? handler = null)
    : ProjectReader(time, "cadence", "Cadence", ["cd-top3", "cd-today", "cd-week", "cd-plate", "cd-goals", "cd-scorecard"], [], handler)
{
    private sealed record Extras(DateOnly Date, DateTimeOffset At, AgendaDay[] Week, bool CheckedIn, GoalRow[] Goals, int Streak, ScoreWeek[] Scorecard);

    private McpReadClient? _rpc;
    private Extras? _extras;

    protected override ProjectConnection Settings(AgentConfig cfg) => cfg.Projects.Cadence;
    public override TimeSpan Interval(DateTimeOffset now) => TimeSpan.FromMinutes(1);
    protected override void ConnectionChanged() { _rpc = null; _extras = null; }

    protected override async Task<object> ReadViewAsync(AgentConfig cfg, CancellationToken ct)
    {
        var rpc = _rpc ??= new(Client);
        var today = await DataAsync(rpc, "get_today", null, ct);
        var date = ProjectJson.Day(today.Text("date"));
        if (_extras is null || _extras.Date != date || Time.GetUtcNow() - _extras.At >= TimeSpan.FromMinutes(5))
            _extras = await ReadExtrasAsync(rpc, date, ct);

        var top = today.Rows("focus").Take(3).Select(item => new FocusItem(ProjectJson.Short(item.Text("title")),
            item.IsTrue("done"), item.OptionalText("project") ?? (item.Text("kind") == "work" ? "It's a Plan" : "Cadence"))).ToArray();
        var plan = today.GetProperty("plan");
        var plate = Plate(today, "mustDo", "must").Concat(Plate(today, "inProgress", "doing"))
            .Concat(Plate(today, "fromYesterday", "leftover")).ToArray();
        return new CadenceView(top, new(plan.Count("done"), plan.Count("total"), _extras.CheckedIn, _extras.Streak),
            _extras.Week, plate, _extras.Goals, _extras.Scorecard);
    }

    private async Task<Extras> ReadExtrasAsync(McpReadClient rpc, DateOnly date, CancellationToken ct)
    {
        var agenda = await DataAsync(rpc, "get_agenda", new { from = date.Iso(), days = 7 }, ct);
        var days = agenda.Rows("days").ToDictionary(d => d.Text("date"));
        var week = Enumerable.Range(0, 7).Select(i => date.AddDays(i).Iso()).Select(day =>
        {
            if (!days.TryGetValue(day, out var entry)) return new AgendaDay(day, [], []);
            var items = entry.Rows("items").ToArray();
            var todos = items.Where(a => a.Text("kind") == "todo").Select(a => ProjectJson.Short(a.Text("title"))).ToArray();
            var due = items.Where(a => a.Text("kind") == "work").Select(a => ProjectJson.Short(a.Text("title")))
                .Concat(entry.Rows("markers").Select(m => ProjectJson.Short(m.Text("label")))).ToArray();
            return new AgendaDay(day, todos, due);
        }).ToArray();
        var goals = (await DataAsync(rpc, "get_goals", new { at = date.Iso() }, ct)).Rows("goals").Select(g =>
        {
            // The panel represents goal progress as fractions. Cadence reports percentages.
            var progress = g.OptionalNumber("progress") / 100m;
            var target = g.OptionalNumber("pace") / 100m;
            var pace = g.IsTrue("behind") ? "behind" : progress > target ? "ahead" : "on";
            return new GoalRow(ProjectJson.Short(g.Text("title")), g.Text("horizon"), progress, pace, target);
        }).OrderByDescending(g => g.Pace == "behind").ToArray();
        var scores = await DataAsync(rpc, "get_scorecard", new { to = date.Iso(), groupBy = "week" }, ct);
        var weeks = scores.Rows("rows").Select(r => new ScoreWeek(r.Text("label"), r.OptionalNumber("total"))).TakeLast(8).ToArray();
        var checkedIn = days.GetValueOrDefault(date.Iso()).Maybe("checkin").ValueKind == JsonValueKind.Object;
        return new Extras(date, Time.GetUtcNow(), week, checkedIn, goals, scores.Count("streak"), weeks);
    }

    private static IEnumerable<PlateItem> Plate(JsonElement today, string block, string bucket) =>
        today.Rows(block).Select(item => new PlateItem(ProjectJson.Short(item.Text("title")), bucket, (int)(item.OptionalNumber("moved") ?? 0)));

    private static async Task<JsonElement> DataAsync(McpReadClient rpc, string tool, object? args, CancellationToken ct)
    {
        var result = await rpc.CallAsync(tool, args, ct);
        if (!result.Flag("ok")) throw new ProjectFailure("unreadable", "Can't read Cadence's answer");
        return result.GetProperty("data");
    }

    protected override async Task<ProjectTest> ProbeAsync(ProjectClient client, CancellationToken ct)
    {
        (await DataAsync(new McpReadClient(client), "get_today", null, ct)).Text("date");
        return new(true, "Connected to Cadence.");
    }
}
