using System.Globalization;
using System.Text.Json;

namespace PhoneBox.Agent.Projects;

public sealed record IssueCounts(int Late, int Today, int Urgent, int InProgress, int Next7);
public sealed record IssueRow(string Key, string Title, int Priority, string? Due, string Bucket, string Project);
public sealed record CycleView(string Name, int DaysLeft, int Completed, int Total);
public sealed record InboxRow(string Kind, string Text, long At, bool Unread);
public sealed record ProjectCount(string Key, string Name, int Open, int Late);
public sealed record InitiativeRow(string Name, string Project, string Due, string? Health, decimal? Progress);
public sealed record ItsAPlanView(IssueCounts Counts, IReadOnlyList<IssueRow> Today, CycleView? Cycle, int Unread,
    IReadOnlyList<InboxRow> Inbox, IReadOnlyList<ProjectCount> Projects, IReadOnlyList<InitiativeRow> Initiatives);

public sealed class ItsAPlanReader(TimeProvider time, HttpMessageHandler? handler = null)
    : ProjectReader(time, "itsaplan", "It's a Plan", ["ip-counts", "ip-today", "ip-cycle", "ip-inbox", "ip-projects", "ip-initiatives"],
        ["/me", "/issues", "/notifications", "/notifications/unread", "/projects", "/projects/{key}/initiatives", "/cycles"], handler)
{
    private sealed record Issue(string Key, string Title, int Priority, DateOnly? Due, bool Started, string Project);
    private string? _user;

    protected override ProjectConnection Settings(AgentConfig cfg) => cfg.Projects.ItsAPlan;
    protected override (string Name, string Value) Authorization(string key) => ("x-api-key", key);
    protected override void ConnectionChanged() => _user = null;
    public override TimeSpan Interval(DateTimeOffset now) => TimeSpan.FromMinutes(1);

    protected override async Task<object> ReadViewAsync(AgentConfig cfg, CancellationToken ct)
    {
        var today = DateOnly.FromDateTime(Time.GetLocalNow().DateTime);
        _user ??= (await MeAsync(Client, ct)).Text("id");
        var forUser = $"assigneeUserId={Uri.EscapeDataString(_user)}&limit=200";
        var started = await ReadIssuesAsync($"/issues?{forUser}&stateTypes=started", true, ct);
        var open = await ReadIssuesAsync($"/issues?{forUser}&stateTypes=backlog,unstarted", false, ct);
        var issues = started.Concat(open).DistinctBy(i => i.Key).ToArray();
        var counts = new IssueCounts(issues.Count(i => i.Due < today), issues.Count(i => i.Due == today), issues.Count(i => i.Priority == 4),
            issues.Count(i => i.Started), issues.Count(i => i.Due > today && i.Due <= today.AddDays(7)));
        var rows = issues.Where(i => i.Due <= today || i.Started).OrderBy(i => i.Due < today ? 0 : i.Due == today ? 1 : 2)
            .ThenBy(i => i.Due ?? DateOnly.MaxValue).ThenByDescending(i => i.Priority).Take(12)
            .Select(i => new IssueRow(i.Key, i.Title, i.Priority, i.Due?.Iso(), i.Due < today ? "late" : i.Due == today ? "today" : "doing", i.Project)).ToArray();

        var unread = (await ReadJsonAsync("/notifications/unread", ct)).Count("unread");
        var inbox = (await ReadJsonAsync("/notifications?includeRead=false&limit=8", ct)).Rows("items")
            .Where(n => n.GetProperty("readAt").ValueKind == JsonValueKind.Null).Select(Notification)
            .OrderByDescending(n => n.At).Take(8).ToArray();
        var projects = (await ReadJsonAsync("/projects", ct)).EnumerateArray().Where(p => p.OptionalText("archivedAt") is null)
            .Select(p =>
            {
                var key = p.Text("key");
                var mine = issues.Where(i => i.Project == key).ToArray();
                return (Ref: p.Text("ref"), Count: new ProjectCount(key, ProjectJson.Short(p.Text("name")), mine.Length, mine.Count(i => i.Due < today)));
            }).OrderByDescending(p => p.Count.Open).ToArray();
        var initiatives = new List<InitiativeRow>();
        foreach (var project in projects.Take(6))
        {
            var route = $"/projects/{Uri.EscapeDataString(project.Ref)}/initiatives?status=planned,active&sort=targetDate&pageSize=100";
            var items = (await ReadJsonAsync(route, ct)).Rows("items");
            foreach (var item in items)
            {
                if (item.GetProperty("targetDate").GetString() is not { } target) continue;
                var due = ProjectJson.Day(target);
                if (due < today || due > today.AddDays(14)) continue;
                var progress = item.GetProperty("progress");
                var total = progress.Count("total");
                var health = item.OptionalText("health")?.ToLowerInvariant().Replace('_', '-');
                initiatives.Add(new(ProjectJson.Short(item.Text("title")), project.Count.Name, due.Iso(),
                    health is "on-track" or "at-risk" or "off-track" ? health : null, total > 0 ? 100m * progress.Count("completed") / total : null));
            }
        }

        var cycle = (await ReadJsonAsync("/cycles?status=planned", ct)).EnumerateArray().Where(c => c.Text("status") == "active")
            .OrderBy(c => c.Text("endDate"), StringComparer.Ordinal).FirstOrDefault();
        return new ItsAPlanView(counts, rows, cycle.ValueKind == JsonValueKind.Undefined ? null : Cycle(cycle, today),
            unread, inbox, projects.Select(p => p.Count).ToArray(), initiatives.OrderBy(i => i.Due, StringComparer.Ordinal).ToArray());
    }

    private async Task<Issue[]> ReadIssuesAsync(string path, bool started, CancellationToken ct) =>
        (await ReadJsonAsync(path, ct)).EnumerateArray().Where(i => !i.Flag("archived")).Select(i => new Issue(
            i.Text("identifier"), ProjectJson.Short(i.Text("title")), Priority(i.GetProperty("priority")),
            i.GetProperty("dueDate").GetString() is { } due ? ProjectJson.Day(due) : null, started, i.Text("projectKey"))).ToArray();

    private static int Priority(JsonElement value)
    {
        var label = value.ValueKind == JsonValueKind.String ? value.GetString() : value.GetRawText();
        return label?.ToLowerInvariant() switch
        {
            "urgent" => 4, "high" => 3, "medium" => 2, "low" => 1,
            _ => int.TryParse(label, CultureInfo.InvariantCulture, out var n) ? Math.Clamp(n, 0, 4) : 0,
        };
    }

    private static InboxRow Notification(JsonElement notification)
    {
        var kind = notification.Text("type") switch
        {
            "mentioned" or "mention" => "mention", "assigned" => "assigned", "commented" or "comment" => "comment",
            _ => "status",
        };
        var actor = notification.OptionalText("actorName") ?? "Someone";
        var title = notification.OptionalText("issueTitle") ?? notification.OptionalText("documentTitle") ?? "an issue";
        var text = kind switch
        {
            "mention" => $"{actor} mentioned you on {title}",
            "assigned" => $"{actor} assigned you {title}",
            "comment" => $"{actor} commented on {title}",
            _ => $"{title} changed status",
        };
        var at = ProjectJson.Timestamp(notification.Text("createdAt")) ?? throw new JsonException("Invalid notification time");
        return new(kind, ProjectJson.Short(text), at, true);
    }

    private static CycleView Cycle(JsonElement cycle, DateOnly today)
    {
        var progress = cycle.GetProperty("progress");
        return new(ProjectJson.Short(cycle.Text("name")), Math.Max(0, ProjectJson.Day(cycle.Text("endDate")).DayNumber - today.DayNumber),
            progress.Count("completed"), progress.Count("total"));
    }

    private static async Task<JsonElement> MeAsync(ProjectClient client, CancellationToken ct)
    {
        var me = await ReadJsonAsync(client, "/me", ct);
        if (!me.Flag("authenticated")) throw new ProjectFailure("refused", "It's a Plan refused the key");
        return me.GetProperty("user");
    }

    protected override async Task<ProjectTest> ProbeAsync(ProjectClient client, CancellationToken ct) =>
        new(true, $"Connected as {ProjectJson.Short((await MeAsync(client, ct)).Text("name"))}");
}
