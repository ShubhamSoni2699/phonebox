using System.Text.Json;

namespace PhoneBox.Agent.Projects;

public sealed record AutopilotRow(string Project, string Mode, string? Now);
public sealed record DecisionRow(string Project, string Title, string Urgency, long? DueAt, bool Overdue);
public sealed record JobRow(string Project, string Role, string Task, string? Account, long? StartedAt);
public sealed record QueueView(int Ready, int Blocked, int DoneToday, IReadOnlyList<string> Next);
public sealed record ShippedRow(string Project, string Task, string? Commit, long At);
public sealed record AccountUse(string Label, int? FiveHourPct, long? FiveHourResetAt, int? WeekPct, long? WeekResetAt, int Runs24h);
public sealed record AiDevView(IReadOnlyList<AutopilotRow> Projects, IReadOnlyList<DecisionRow> Waiting, IReadOnlyList<JobRow> Running,
    int Slots, QueueView Queue, IReadOnlyList<ShippedRow> Shipped, IReadOnlyList<AccountUse> Accounts);

public sealed class AiDevReader(TimeProvider time, HttpMessageHandler? handler = null)
    : ProjectReader(time, "aidev", "AI dev platform",
        ["ad-autopilot", "ad-waiting", "ad-running", "ad-queue", "ad-shipped", "ad-subs"], ["/api/state", "/api/usage"], handler)
{
    private const string Dashboard = "/api/state?view=dashboard";
    private AccountUse[] _usage = [];
    private DateTimeOffset? _usageAt;

    protected override ProjectConnection Settings(AgentConfig cfg) => cfg.Projects.AiDev;
    public override TimeSpan Interval(DateTimeOffset now) => TimeSpan.FromSeconds(10);
    protected override void ConnectionChanged() => _usageAt = null;

    protected override async Task<object> ReadViewAsync(AgentConfig cfg, CancellationToken ct)
    {
        var state = await ReadJsonAsync(Dashboard, ct);
        var now = Time.GetUtcNow();
        var coordination = state.GetProperty("coordination");
        var projects = coordination.Rows("projects").ToArray();
        var projectNames = projects.ToDictionary(p => p.Text("id"), p => ProjectJson.Short(p.Text("name")));
        var tasks = coordination.Rows("tasks").ToArray();
        var byTask = tasks.ToDictionary(t => t.Text("id"));
        var workflows = state.Rows("workflows").ToDictionary(w => w.Text("id"));
        var accounts = state.Rows("accounts").ToDictionary(a => a.Text("id"), a => ProjectJson.Short(a.Text("label")));

        string Project(JsonElement task) => task.OptionalText("project_id") is { } id ? projectNames.GetValueOrDefault(id) ?? "" : "";
        var active = state.Rows("jobs").Where(j => j.Text("state") is "running" or "cancelling" or "fencing")
            .Select(j =>
            {
                var workflow = j.OptionalText("workflow_id") is { } id ? workflows.GetValueOrDefault(id) : default;
                var task = workflow.OptionalText("coordination_task_id") is { } taskId ? byTask.GetValueOrDefault(taskId) : default;
                var label = workflow.OptionalText("task") ?? task.OptionalText("title") ?? "Standalone job";
                var account = j.OptionalText("account_id") is { } owner ? accounts.GetValueOrDefault(owner) : null;
                return new JobRow(Project(task), j.OptionalText("workflow_role") ?? "Job", ProjectJson.Short(label), account, j.UnixSeconds("started"));
            }).OrderBy(j => j.StartedAt).ToArray();
        var autopilot = projects.Select(p =>
        {
            var name = projectNames[p.Text("id")];
            return new AutopilotRow(name, p.Text("mode"), active.FirstOrDefault(j => j.Project == name)?.Task);
        }).ToArray();
        var waiting = coordination.Rows("decisions").Where(d => d.Text("state") == "pending").Select(d =>
            new DecisionRow(Project(byTask.GetValueOrDefault(d.Text("task_id"))), ProjectJson.Short(d.Text("question")),
                d.Text("urgency"), d.UnixSeconds("due"), d.Flag("overdue")))
            .OrderByDescending(d => d.Overdue).ThenBy(d => d.DueAt ?? long.MaxValue).ToArray();
        var ready = tasks.Where(t => t.Text("display_state") == "ready").ToArray();
        var localToday = Time.GetLocalNow().Date;
        var shipped = tasks.Where(t => t.Text("state") == "done" && t.UnixSeconds("updated") is { } at &&
                TimeZoneInfo.ConvertTime(DateTimeOffset.FromUnixTimeMilliseconds(at), Time.LocalTimeZone).Date == localToday)
            .Select(t =>
            {
                var commit = t.Maybe("publication").OptionalText("commit_sha");
                return new ShippedRow(Project(t), ProjectJson.Short(t.Text("title")),
                    commit is { Length: >= 7 } ? commit[..7] : null, t.UnixSeconds("updated")!.Value);
            }).OrderByDescending(r => r.At).ToArray();
        var queue = new QueueView(ready.Length, tasks.Count(t => t.Text("display_state") == "blocked"), shipped.Length,
            ready.Take(5).Select(t => ProjectJson.Short(t.Text("title"))).ToArray());

        if (_usageAt is not { } readAt || now - readAt >= TimeSpan.FromMinutes(1))
        {
            var usage = await ReadJsonAsync("/api/usage", ct);
            _usage = usage.Rows("accounts").Select(Usage).ToArray();
            _usageAt = Time.GetUtcNow();
        }
        return new AiDevView(autopilot, waiting, active, state.Count("parallelism"), queue, shipped.Take(6).ToArray(), _usage);
    }

    private static AccountUse Usage(JsonElement account)
    {
        var five = account.Maybe("five_hour");
        var week = account.Maybe("weekly");
        return new(ProjectJson.Short(account.Text("label")), (int?)five.OptionalNumber("used"), five.UnixSeconds("resets"),
            (int?)week.OptionalNumber("used"), week.UnixSeconds("resets"), account.Count("runs"));
    }

    protected override async Task<ProjectTest> ProbeAsync(ProjectClient client, CancellationToken ct)
    {
        (await ReadJsonAsync(client, Dashboard, ct)).GetProperty("coordination").GetProperty("projects");
        return new(true, "Connected to AI dev platform.");
    }
}
