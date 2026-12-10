using System.Text;
using System.Text.Json;

namespace PhoneBox.Agent.Projects;

/// <summary>The server's own readings. Each is null until the control center has it (CPU and network rates need a
/// second sample after the service wakes up, and some machines have no temperature sensor).</summary>
public sealed record HomeServerVitals(double? CpuPct, int? Cores, double? Load1, string CpuStatus,
    double? MemPct, long? MemUsed, long? MemTotal, long? SwapUsed, long? SwapTotal, string MemStatus,
    double? TempC, double? TempWarn, string TempStatus, double? RxBps, double? TxBps, string NetStatus, long? UptimeSeconds);
/// <summary>A shared filesystem (a second mount of one already listed) has no totals of its own.</summary>
public sealed record HomeServerDisk(string Mount, long? Total, long? Used, double? Pct, string Status, bool Shared);
public sealed record HomeServerService(string Name, string Status, string? Active, string? Result, long? LastRun, long? NextRun);
public sealed record HomeServerContainer(string Name, string Status, string? State, string? Text, bool Required);
public sealed record HomeServerBackup(string Name, string Status, long? LastSuccess, bool? Verified, string? Result);
public sealed record HomeServerApp(string Name, string? Icon, string Status);
/// <summary>Kind is resource, storage, service, container, missing (a required container that is not there) or backup.</summary>
public sealed record HomeServerProblem(string Kind, string Name, string Status);
/// <summary>Every status is healthy, warning, critical or unknown; times are Unix milliseconds.</summary>
public sealed record HomeServerView(long At, string Status, HomeServerVitals Vitals,
    string StorageStatus, IReadOnlyList<HomeServerDisk> Disks,
    string ServicesStatus, IReadOnlyList<HomeServerService> Services,
    string ContainersStatus, int? Running, int? Stopped, int? Unhealthy, IReadOnlyList<HomeServerContainer> Containers,
    IReadOnlyList<string> Missing,
    string BackupsStatus, IReadOnlyList<HomeServerBackup> Backups,
    IReadOnlyList<HomeServerApp> Apps, IReadOnlyList<HomeServerProblem> Problems);

/// <summary>
/// The owner's home server control center (Home-Server-Dashboard): GET-only and behind the tailnet. The reader signs in
/// as the control center's "dashboard" user and reads its six summary routes one after another, since the server
/// answers only a few requests at a time. It keeps names, states and numbers, and leaves behind unit names, addresses,
/// links, descriptions, interface and sensor names, disk devices, image names, error codes and Tailscale details.
/// </summary>
public sealed class HomeServerReader(TimeProvider time, HttpMessageHandler? handler = null)
    : ProjectReader(time, "homeserver", "Home Server",
        ["hs-vitals", "hs-storage", "hs-status", "hs-apps", "hs-services", "hs-containers", "hs-backups"], Routes, handler)
{
    internal static readonly string[] Routes =
        ["/api/resources", "/api/storage", "/api/services", "/api/docker", "/api/backups", "/api/applications"];

    protected override ProjectConnection Settings(AgentConfig cfg) => cfg.Projects.HomeServer;
    protected override (string Name, string Value) Authorization(string key) =>
        ("Authorization", "Basic " + Convert.ToBase64String(Encoding.UTF8.GetBytes("dashboard:" + key)));
    public override TimeSpan Interval(DateTimeOffset now) => TimeSpan.FromSeconds(30);

    protected override async Task<object> ReadViewAsync(AgentConfig cfg, CancellationToken ct)
    {
        var answers = new JsonElement[Routes.Length];
        for (var i = 0; i < Routes.Length; i++) answers[i] = await ReadJsonAsync(Routes[i], ct);
        return Build(answers[0], answers[1], answers[2], answers[3], answers[4], answers[5], Time.GetUtcNow().ToUnixTimeMilliseconds());
    }

    protected override async Task<ProjectTest> ProbeAsync(ProjectClient client, CancellationToken ct)
    {
        (await ReadJsonAsync(client, "/api/resources", ct)).GetProperty("observed_at").GetInt64();
        return new(true, "Connected to Home Server.");
    }

    private static readonly string[] Severities = ["healthy", "unknown", "warning", "critical"]; // health::worst's order

    internal static HomeServerView Build(JsonElement resources, JsonElement storage, JsonElement services, JsonElement docker,
        JsonElement backups, JsonElement applications, long now)
    {
        var vitals = Vitals(resources);
        var disks = Items(storage, "filesystems").Select(Disk).OfType<HomeServerDisk>().ToList();
        var serviceRows = Items(services, "services").Select(s => (Id: s.OptionalText("id"), Row: Service(s))).ToList();
        var containers = Items(docker, "containers").Select(Container).OfType<HomeServerContainer>().ToList();
        var missing = docker.Maybe("required_missing") is { ValueKind: JsonValueKind.Array } m
            ? m.EnumerateArray().Select(x => x.ValueKind == JsonValueKind.String ? Clean(x.GetString(), 40) : null).OfType<string>().ToList()
            : [];
        var backupRows = Items(backups, "backups").Concat(Items(backups, "pending_backups")).Select(Backup).OfType<HomeServerBackup>().ToList();

        // an app is as well as its container, else its service; a required container that is gone takes it down
        var byContainer = containers.GroupBy(c => c.Name, StringComparer.Ordinal).ToDictionary(g => g.Key, g => g.First().Status, StringComparer.Ordinal);
        var byService = serviceRows.Where(s => s.Id is not null && s.Row is not null).GroupBy(s => s.Id!, StringComparer.Ordinal)
            .ToDictionary(g => g.Key, g => g.First().Row!.Status, StringComparer.Ordinal);
        var apps = Items(applications, "applications").Select(a =>
        {
            if (Clean(a.OptionalText("name"), 40) is not { } name) return null;
            var container = a.OptionalText("container");
            var service = a.OptionalText("service_id");
            var status = container is not null && byContainer.TryGetValue(container, out var c) ? c
                : container is not null && missing.Contains(container, StringComparer.Ordinal) ? "critical"
                : service is not null && byService.TryGetValue(service, out var s) ? s
                : "unknown";
            return new HomeServerApp(name, Word(a.OptionalText("icon"), 24), status);
        }).OfType<HomeServerApp>().Take(24).ToList();
        var serviceList = serviceRows.Select(s => s.Row).OfType<HomeServerService>().ToList();

        List<HomeServerProblem> problems =
        [
            .. new[] { ("CPU", vitals.CpuStatus), ("Memory", vitals.MemStatus), ("Temperature", vitals.TempStatus), ("Network", vitals.NetStatus) }
                .Select(v => new HomeServerProblem("resource", v.Item1, v.Item2)),
            .. disks.Select(d => new HomeServerProblem("storage", d.Mount, d.Status)),
            .. serviceList.Select(s => new HomeServerProblem("service", s.Name, s.Status)),
            .. containers.Select(c => new HomeServerProblem("container", c.Name, c.Status)),
            .. missing.Select(name => new HomeServerProblem("missing", name, "critical")),
            .. backupRows.Select(b => new HomeServerProblem("backup", b.Name, b.Status)),
        ];

        var observed = new[] { resources, storage, services, docker, backups, applications }
            .Select(a => Whole(a, "observed_at")).Where(t => t > 0).Max();
        return new HomeServerView(
            observed is { } at ? at * 1000 : now,
            Worst([Status(resources), Status(storage), Status(services), Status(docker), Status(backups)]),
            vitals,
            Status(storage), [.. disks.Take(12)],
            Status(services), [.. ProblemsFirst(serviceList, s => s.Status).Take(40)],
            Status(docker), Count(docker, "running"), Count(docker, "stopped"), Count(docker, "unhealthy"),
            [.. ProblemsFirst(containers, c => c.Status).Take(40)], [.. missing.Take(12)],
            Status(backups), [.. ProblemsFirst(backupRows, b => b.Status).Take(12)],
            apps,
            [.. problems.Where(p => Rank(p.Status) >= 2).OrderByDescending(p => Rank(p.Status))
                .ThenBy(p => p.Name, StringComparer.OrdinalIgnoreCase).Take(20)]);
    }

    private static HomeServerVitals Vitals(JsonElement r)
    {
        var cpu = r.Maybe("cpu");
        var memory = r.Maybe("memory");
        var data = memory.Maybe("data");
        var temperature = r.Maybe("temperature");
        var network = r.Maybe("network");
        var load = cpu.Maybe("load") is { ValueKind: JsonValueKind.Array } l && l.GetArrayLength() > 0 && l[0].ValueKind == JsonValueKind.Number
            ? Finite(l[0].GetDouble()) : null;
        return new(
            Round(Num(cpu, "percent"), 1), Whole(cpu, "cores") is { } cores && cores is > 0 and <= 4096 ? (int)cores : null,
            Round(load, 2), Status(cpu),
            Round(Num(data, "percent"), 1), Whole(data, "used"), Whole(data, "total"), Whole(data, "swap_used"), Whole(data, "swap_total"),
            Status(memory),
            Round(Num(temperature, "celsius"), 1), Round(Num(temperature, "warning"), 1), Status(temperature),
            Round(Num(network, "receive_bps"), 0), Round(Num(network, "transmit_bps"), 0), Status(network),
            Whole(r, "uptime_seconds"));
    }

    private static HomeServerDisk? Disk(JsonElement d) => Clean(d.OptionalText("mount"), 40) is { } mount
        ? new(mount, Whole(d, "total"), Whole(d, "used"), Round(Num(d, "percent"), 1), Status(d), d.IsTrue("shared"))
        : null;

    private static HomeServerService? Service(JsonElement s) => Clean(s.OptionalText("name"), 40) is { } name
        ? new(name, Status(s), Word(s.OptionalText("active"), 24), Word(s.OptionalText("result"), 24), Ms(s, "last_run"), Ms(s, "next_run"))
        : null;

    private static HomeServerContainer? Container(JsonElement c) => Clean(c.OptionalText("name"), 40) is { } name
        ? new(name, Status(c), Word(c.OptionalText("state"), 16), Clean(c.OptionalText("status_text"), 60), c.IsTrue("required"))
        : null;

    private static HomeServerBackup? Backup(JsonElement b)
    {
        if (Clean(b.OptionalText("name"), 40) is not { } name) return null;
        var evidence = b.Maybe("evidence");
        bool? verified = evidence.OptionalText("verification") switch { "verified" => true, "failed" => false, _ => null };
        return new(name, Status(b), Ms(evidence, "last_success"), verified, Word(evidence.OptionalText("result"), 24));
    }

    /// <summary>Critical, then warning, then the rest, each in the control center's (the owner's) order.</summary>
    private static IEnumerable<T> ProblemsFirst<T>(IEnumerable<T> items, Func<T, string> status) =>
        items.OrderBy(i => Rank(status(i)) switch { 3 => 0, 2 => 1, _ => 2 });

    private static IEnumerable<JsonElement> Items(JsonElement json, string name) =>
        json.Maybe(name) is { ValueKind: JsonValueKind.Array } items
            ? items.EnumerateArray().Where(i => i.ValueKind == JsonValueKind.Object).ToList()
            : [];

    private static int Rank(string status) => Array.IndexOf(Severities, status);
    private static string Status(JsonElement json) => json.OptionalText("status") is { } s && Rank(s) >= 0 ? s : "unknown";
    private static string Worst(IEnumerable<string> states) => states.MaxBy(Rank) ?? "unknown";

    private static double? Finite(double value) => double.IsFinite(value) ? value : null;
    private static double? Num(JsonElement json, string name) =>
        json.Maybe(name) is { ValueKind: JsonValueKind.Number } n && n.TryGetDouble(out var d) ? Finite(d) : null;
    private static double? Round(double? value, int digits) => value is { } v ? Math.Round(v, digits) : null;
    private static long? Whole(JsonElement json, string name) => json.Maybe(name) is { ValueKind: JsonValueKind.Number } n
        ? n.TryGetInt64(out var whole) ? whole : n.TryGetDouble(out var d) && double.IsFinite(d) && Math.Abs(d) < 9e15 ? (long)d : null
        : null;
    private static int? Count(JsonElement json, string name) => Whole(json, name) is { } n && n is >= 0 and <= 100_000 ? (int)n : null;
    private static long? Ms(JsonElement json, string name) => Whole(json, name) is { } s && s is > 0 and < 100_000_000_000 ? s * 1000 : null;

    private static string? Clean(string? text, int length) =>
        string.IsNullOrWhiteSpace(text) ? null : ProjectJson.Short(new string(text.Where(c => !char.IsControl(c)).ToArray()), length);

    /// <summary>A state word such as "active", "exit-code" or "running"; anything else is dropped.</summary>
    private static string? Word(string? text, int length) =>
        text is { Length: > 0 } && text.Length <= length && text.All(c => c is (>= 'a' and <= 'z') or (>= '0' and <= '9') or '-' or '_')
            ? text : null;
}
