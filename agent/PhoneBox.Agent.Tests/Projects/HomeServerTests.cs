using System.Net;
using System.Text.Json;
using PhoneBox.Agent.Projects;
using Xunit;

namespace PhoneBox.Agent.Tests.Projects;

public sealed class HomeServerTests
{
    private const long Observed = 1796101200; // the fixtures' observed_at: Tuesday 1 December 2026, 05:00 UTC
    private static readonly DateTimeOffset Now = DateTimeOffset.FromUnixTimeSeconds(Observed + 30);

    /// <summary>The control center: each /api/{name} answers with Fixtures/{folder}/{name}.json.</summary>
    private static StubHandler Server(string folder = "homeserver") =>
        new(r => StubHandler.Json(Fixtures.Read(folder, r.RequestUri!.AbsolutePath["/api/".Length..])));

    private static AgentConfig Settings() => new()
    {
        Projects = new() { HomeServer = new() { Url = "https://home-server.example.ts.net:8449", Key = "fixture" } },
    };

    private static async Task<HomeServerView> Read(HttpMessageHandler stub)
    {
        using var reader = new HomeServerReader(new ManualTime(Now), stub);
        return Assert.IsType<HomeServerView>(await reader.ReadAsync(Settings(), default));
    }

    [Fact]
    public async Task TheSampleReadsIntoTheView()
    {
        using var stub = Server();
        var view = await Read(stub);

        // one route after another: the control center answers at most eight requests at a time
        Assert.Equal(["/api/resources", "/api/storage", "/api/services", "/api/docker", "/api/backups", "/api/applications"],
            stub.Requests.Select(r => r.RequestUri!.AbsolutePath));
        Assert.Equal(Observed * 1000, view.At);
        Assert.Equal("critical", view.Status);

        var v = view.Vitals;
        Assert.Equal(23.4, v.CpuPct);
        Assert.Equal(8, v.Cores);
        Assert.Equal(1.12, v.Load1);
        Assert.Equal("healthy", v.CpuStatus);
        Assert.Equal(61.2, v.MemPct);
        Assert.Equal(10L * 1024 * 1024 * 1024, v.MemUsed);
        Assert.Equal(16L * 1024 * 1024 * 1024, v.MemTotal);
        Assert.Equal(78.0, v.TempC);
        Assert.Equal(75.0, v.TempWarn);
        Assert.Equal("warning", v.TempStatus);
        Assert.Equal(182000.0, v.RxBps);
        Assert.Equal(64000.0, v.TxBps);
        Assert.Equal(1234567, v.UptimeSeconds);

        Assert.Equal("warning", view.StorageStatus);
        Assert.Equal(3, view.Disks.Count);
        Assert.Equal(47.5, view.Disks.Single(d => d.Mount == "/").Pct);
        Assert.True(view.Disks.Single(d => d.Mount == "/home").Shared);

        // problems first, the owner's order otherwise
        Assert.Equal(["Notes API", "Forgejo", "Notes sync", "Media scan"], view.Services.Select(s => s.Name));
        Assert.Equal((Observed - 120) * 1000, view.Services[0].LastRun);
        Assert.Equal((Observed + 1800) * 1000, view.Services.Single(s => s.Name == "Notes sync").NextRun);
        Assert.Equal("unknown", view.Services[^1].Status);

        Assert.Equal("critical", view.ContainersStatus);
        Assert.Equal((3, 1, 1), (view.Running, view.Stopped, view.Unhealthy));
        Assert.Equal("ledger", view.Containers[0].Name);
        Assert.Equal("Up 2 hours (unhealthy)", view.Containers[0].Text);
        Assert.Equal(["vault"], view.Missing);

        var photos = view.Backups.Single(b => b.Name == "Photos backup");
        Assert.Equal(("critical", (Observed - 2 * 86400) * 1000, "failed"), (photos.Status, photos.LastSuccess, photos.Result));
        Assert.True(view.Backups.Single(b => b.Name == "Notes backup").Verified);
        Assert.Equal("unknown", view.Backups.Single(b => b.Name == "Forgejo dump").Status);

        var apps = view.Apps.ToDictionary(a => a.Name, a => a.Status);
        Assert.Equal("healthy", apps["Forgejo"]);        // its container
        Assert.Equal("warning", apps["Notes"]);          // its service
        Assert.Equal("unknown", apps["Jellyfin"]);       // running, but without a health check
        Assert.Equal("critical", apps["Ledger"]);
        Assert.Equal("critical", apps["Vault"]);         // its required container is gone
        Assert.Equal("unknown", apps["System monitor"]); // neither
        Assert.Equal("code", view.Apps[0].Icon);

        Assert.Equal([
            ("container", "ledger", "critical"), ("backup", "Photos backup", "critical"), ("missing", "vault", "critical"),
            ("storage", "/srv/media", "warning"), ("service", "Notes API", "warning"), ("resource", "Temperature", "warning"),
        ], view.Problems.Select(p => (p.Kind, p.Name, p.Status)));
    }

    [Fact]
    public async Task UnknownGroupsAndMissingReadingsStayEmpty()
    {
        using var stub = Server("homeserver/empty");
        var view = await Read(stub);

        Assert.Equal("unknown", view.Status);
        Assert.Equal("unknown", view.ContainersStatus);
        Assert.Empty(view.Containers);
        Assert.Empty(view.Missing);
        Assert.Null(view.Running);
        Assert.Null(view.Vitals.CpuPct);
        Assert.Null(view.Vitals.TempC);
        Assert.Null(view.Vitals.RxBps);
        Assert.Null(view.Vitals.UptimeSeconds);
        Assert.Equal(37.5, view.Vitals.MemPct);
        var shared = view.Disks.Single(d => d.Shared);
        Assert.Equal(("/home", null, null, null, "unknown"), (shared.Mount, shared.Total, shared.Used, shared.Pct, shared.Status));
        Assert.Empty(view.Services);
        Assert.Empty(view.Backups);
        Assert.Empty(view.Apps);
        Assert.Empty(view.Problems);
    }

    [Fact]
    public async Task ItSignsInAsTheDashboardUser()
    {
        using var stub = Server();
        await Read(stub);
        Assert.Equal(6, stub.Calls);
        Assert.All(stub.Requests, r => Assert.Equal("Basic ZGFzaGJvYXJkOmZpeHR1cmU=", r.Headers.GetValues("Authorization").Single()));
    }

    [Theory]
    [InlineData(HttpStatusCode.Unauthorized, "error-401", "refused")]
    [InlineData(HttpStatusCode.TooManyRequests, "error-429", "limited")]
    public async Task A401IsRefusedAndA429IsLimited(HttpStatusCode status, string body, string state)
    {
        using var stub = new StubHandler(_ => StubHandler.Json(Fixtures.Read("common", body), status));
        using var reader = new HomeServerReader(new ManualTime(Now), stub);
        var e = await Assert.ThrowsAsync<ProjectFailure>(() => reader.ReadAsync(Settings(), default));
        Assert.Equal(state, e.State);
        Assert.Equal(1, stub.Calls); // the first refusal ends the read
    }

    [Fact]
    public async Task ARouteOutsideTheReadListIsRefusedBeforeConnecting()
    {
        using var stub = StubHandler.Ok("{}");
        using var client = new ProjectClient("Home Server", "https://home-server.example.ts.net:8449",
            new Dictionary<string, string>(), HomeServerReader.Routes, stub);
        foreach (var path in new[] { "/api/security", "/api/system", "/api/docker/stats", "/api/backups/status", "/api/backups/notes/start" })
        {
            var e = await Assert.ThrowsAsync<ProjectFailure>(() => client.GetJsonAsync(path, default));
            Assert.Equal("unreadable", e.State);
        }
        Assert.Equal(0, stub.Calls);
    }

    [Fact]
    public async Task NoUnitNamesAddressesOrLinksReachThePanel()
    {
        using var stub = Server();
        var json = JsonSerializer.Serialize<object>(await Read(stub), new JsonSerializerOptions(JsonSerializerDefaults.Web));
        foreach (var leak in new[] { ".service", ".timer", "https://", "example", "allowed_origins", "allowedOrigins", "for the house",
                     "enp3s0", "coretemp", "Package id", "nvme0n1", "rclone_exit_7", "backup_failed", "registry", "a1b2c3d4" })
            Assert.DoesNotContain(leak, json);
    }
}
