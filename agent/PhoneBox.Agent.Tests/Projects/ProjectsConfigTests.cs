using System.Text.Json;
using PhoneBox.Agent.Projects;
using Xunit;

namespace PhoneBox.Agent.Tests.Projects;

public sealed class ProjectsConfigTests
{
    private static void WithConfig(string json, Action<ConfigStore> check)
    {
        var path = Path.Combine(Path.GetTempPath(), "phonebox-projects-" + Guid.NewGuid().ToString("N") + ".json");
        File.WriteAllText(path, json);
        try { check(new ConfigStore(path)); }
        finally { File.Delete(path); }
    }

    [Fact]
    public void DefaultsPointAtTheInternetServicesOnly()
    {
        var p = new ProjectsConfig();
        Assert.Equal("https://track-it-3-0.vercel.app/api/v1", p.TrackIt.Url);
        Assert.Equal("https://api.exportinvoice.in", p.Invoice.Url);
        Assert.Null(p.AiDev.Url);
        Assert.Null(p.Cadence.Url);
        Assert.Null(p.ItsAPlan.Url);
        Assert.Null(p.HomeServer.Url);
        Assert.Equal(["trackit", "aidev", "cadence", "itsaplan", "invoice", "homeserver"], p.All().Select(x => x.Id));
    }

    [Fact]
    public void LoadingTrimsAndDropsBadDates() => WithConfig("""
        {"projects":{"aiDev":{"url":" https://home.example.ts.net:8443/ ","key":"  tok  ","keyEnds":"soon"},
                     "itsAPlan":{"url":"","key":" ","keyEnds":"2027-11-30"}}}
        """, store =>
    {
        var p = store.Get().Projects;
        Assert.Equal("https://home.example.ts.net:8443", p.AiDev.Url);
        Assert.Equal("tok", p.AiDev.Key);
        Assert.Null(p.AiDev.KeyEnds);
        Assert.Null(p.ItsAPlan.Url);
        Assert.Null(p.ItsAPlan.Key);
        Assert.Equal("2027-11-30", p.ItsAPlan.KeyEnds);
    });

    [Fact]
    public void RedactLeavesOnlyAHint()
    {
        var c = new AgentConfig();
        c.Projects.TrackIt.Key = "trk_live_abcdefa1b2";
        var node = JsonSerializer.SerializeToNode(c, ConfigStore.WriteOpts)!.AsObject();
        ProjectsConfig.Redact(node);
        var t = node["projects"]!["trackIt"]!.AsObject();
        Assert.False(t.ContainsKey("key"));
        Assert.True((bool)t["keySet"]!);
        Assert.Equal("…a1b2", (string?)t["keyHint"]);
        var a = node["projects"]!["aiDev"]!.AsObject();
        Assert.False((bool)a["keySet"]!);
        Assert.Null((string?)a["keyHint"]);
        Assert.DoesNotContain("trk_live_", node.ToJsonString());
    }

    [Fact]
    public void SaveWithoutKeyKeepsItForTheSameAddressOnly()
    {
        var stored = new ProjectsConfig();
        stored.TrackIt.Key = "k1";
        stored.AiDev.Url = "https://a:8443";
        stored.AiDev.Key = "k2";
        var proposed = new AgentConfig();
        proposed.Projects.AiDev.Url = "https://b:8443";
        Assert.True(ProjectsConfig.KeepKeys(proposed, stored));
        Assert.Equal("k1", proposed.Projects.TrackIt.Key);
        Assert.Null(proposed.Projects.AiDev.Key);
    }

    [Fact]
    public void EmptyKeyClears()
    {
        var stored = new ProjectsConfig();
        stored.TrackIt.Key = "k1";
        var proposed = JsonSerializer.Deserialize<AgentConfig>("""{"projects":{"trackIt":{"key":""}}}""", ConfigStore.ReadOpts)!;
        ProjectsConfig.KeepKeys(proposed, stored);
        Assert.Equal("", proposed.Projects.TrackIt.Key);
        ProjectsConfig.Normalize(proposed.Projects);
        Assert.Null(proposed.Projects.TrackIt.Key);
    }

    [Fact]
    public void KeysNeverReachThePhone()
    {
        var c = new AgentConfig();
        c.Projects.ItsAPlan.Key = "itp_secret_zz99";
        c.Projects.TrackIt.Key = "trk_live_secret";
        var json = JsonSerializer.Serialize(c.ToPublic());
        Assert.DoesNotContain("itp_secret_zz99", json);
        Assert.DoesNotContain("trk_live_secret", json);
    }

    [Fact]
    public void TheHomeServerKeyIsWriteOnly()
    {
        var c = new AgentConfig();
        c.Projects.HomeServer.Url = "https://home-server.example.ts.net:8449";
        c.Projects.HomeServer.Key = "hs-dashboard-key-9z8y";
        var node = JsonSerializer.SerializeToNode(c, ConfigStore.WriteOpts)!.AsObject();
        ProjectsConfig.Redact(node);
        var h = node["projects"]!["homeServer"]!.AsObject();
        Assert.False(h.ContainsKey("key"));
        Assert.True((bool)h["keySet"]!);
        Assert.Equal("…9z8y", (string?)h["keyHint"]);
        Assert.DoesNotContain("hs-dashboard-key", node.ToJsonString());
        Assert.DoesNotContain("hs-dashboard-key", JsonSerializer.Serialize(c.ToPublic()));

        // the settings page never has the key, so a save without one keeps it for the same address
        var proposed = new AgentConfig();
        proposed.Projects.HomeServer.Url = "https://home-server.example.ts.net:8449";
        Assert.True(ProjectsConfig.KeepKeys(proposed, c.Projects));
        Assert.Equal("hs-dashboard-key-9z8y", proposed.Projects.HomeServer.Key);
    }
}
