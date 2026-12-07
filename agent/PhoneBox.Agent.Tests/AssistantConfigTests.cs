using System.Text.Json;
using Xunit;

namespace PhoneBox.Agent.Tests;

public class AssistantConfigTests
{
    private static AssistantConfig Normalized(Action<AssistantConfig> set)
    {
        var c = new AssistantConfig();
        set(c);
        c.Normalize();
        return c;
    }

    [Fact]
    public void DefaultsMatchTheSpec()
    {
        var c = new AssistantConfig();
        Assert.False(c.Enabled);
        Assert.False(c.WakeWord);
        Assert.Equal("dexter", c.Phrase);
        Assert.Equal("normal", c.Sensitivity);
        Assert.Equal("review", c.Mode);
        Assert.Equal("claude-code", c.Brain);
        Assert.Equal("", c.CliModel);
        Assert.Equal("low", c.Effort);
        Assert.True(c.SpeakReplies);
        Assert.Equal(120, c.FollowUpSeconds);
        Assert.Empty(c.Tiers);
        Assert.Empty(c.McpServers);
    }

    [Fact]
    public void UnknownValuesFallBack()
    {
        var c = Normalized(x => { x.Phrase = "hey-siri"; x.Sensitivity = "max"; x.Mode = "auto"; x.Brain = "gpt"; x.Effort = "ultra"; });
        Assert.Equal("dexter", c.Phrase);
        Assert.Equal("normal", c.Sensitivity);
        Assert.Equal("review", c.Mode);
        Assert.Equal("claude-code", c.Brain);
        Assert.Equal("low", c.Effort);
    }

    [Fact]
    public void KnownValuesStay()
    {
        var c = Normalized(x => { x.Phrase = "hey-jarvis"; x.Sensitivity = "high"; x.Mode = "direct"; x.Brain = "rules"; x.Effort = "high"; });
        Assert.Equal("hey-jarvis", c.Phrase);
        Assert.Equal("high", c.Sensitivity);
        Assert.Equal("direct", c.Mode);
        Assert.Equal("rules", c.Brain);
        Assert.Equal("high", c.Effort);
    }

    [Theory]
    [InlineData(5, 30)]
    [InlineData(9999, 600)]
    [InlineData(120, 120)]
    public void FollowUpIsClamped(int given, int expected) =>
        Assert.Equal(expected, Normalized(x => x.FollowUpSeconds = given).FollowUpSeconds);

    [Fact]
    public void TiersKeepOnlyKnownToolsAndValues()
    {
        var c = Normalized(x => x.Tiers = new()
        {
            ["ha_switch"] = "auto",
            ["get_status"] = "yolo",
            ["unknown_tool"] = "tap",
        });
        Assert.Equal(new Dictionary<string, string> { ["ha_switch"] = "auto" }, c.Tiers);
    }

    [Fact]
    public void DuplicateTrimmedTierKeysDoNotThrow()
    {
        var c = Normalized(x => x.Tiers = new() { [" ha_switch"] = "off", ["ha_switch"] = "auto" });
        Assert.Equal(new Dictionary<string, string> { ["ha_switch"] = "auto" }, c.Tiers);
    }

    [Theory]
    [InlineData("claude-haiku-5-5", "claude-haiku-5-5")]
    [InlineData("opus[1m]", "opus[1m]")]
    [InlineData("x --dangerously-skip-permissions", "")]
    [InlineData("--dangerously-skip-permissions", "")]
    [InlineData("", "")]
    public void CliModelIsOneSafeWord(string given, string expected) =>
        Assert.Equal(expected, Normalized(x => x.CliModel = given).CliModel);

    [Fact]
    public void PhoneSeesNoTiersModelOrServers()
    {
        var json = JsonSerializer.Serialize(new AssistantConfig { CliModel = "opus", McpServers = ["x"] }.ForPhone(), ConfigStore.WriteOpts);
        Assert.DoesNotContain("tiers", json, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("cliModel", json, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("mcpServers", json, StringComparison.OrdinalIgnoreCase);
        using var doc = JsonDocument.Parse(json);
        Assert.Equal("dexter", doc.RootElement.GetProperty("phrase").GetString());
        Assert.Equal(120, doc.RootElement.GetProperty("followUpSeconds").GetInt32());
    }

    [Fact]
    public void PublicConfigCarriesTheAssistant()
    {
        using var doc = JsonDocument.Parse(JsonSerializer.Serialize(new AgentConfig().ToPublic(), ConfigStore.WriteOpts));
        Assert.Equal(JsonValueKind.False, doc.RootElement.GetProperty("assistant").GetProperty("enabled").ValueKind);
    }

    [Fact]
    public void TheStoreNormalizesTheSavedSection()
    {
        var path = Path.Combine(Path.GetTempPath(), "pb-assistant-" + Guid.NewGuid().ToString("N") + ".json");
        try
        {
            File.WriteAllText(path, """{"assistant":{"enabled":true,"mode":"auto","followUpSeconds":1}}""");
            var cfg = new ConfigStore(path).Get();
            Assert.True(cfg.Assistant.Enabled);
            Assert.Equal("review", cfg.Assistant.Mode);
            Assert.Equal(30, cfg.Assistant.FollowUpSeconds);
            File.WriteAllText(path, """{"assistant":null}""");
            Assert.False(new ConfigStore(path).Get().Assistant.Enabled);
        }
        finally { File.Delete(path); }
    }

    [Fact]
    public void AssistantVoiceDefaultsAndClamps()
    {
        var d = new AssistantConfig();
        d.Normalize();
        Assert.Equal("laptop", d.Voice);
        Assert.Equal("af_heart", d.LaptopVoice);
        Assert.Equal(1.0, d.LaptopSpeed);
        Assert.Equal("", d.PhoneEngine);
        Assert.Equal("", d.PhoneVoice);
        Assert.Equal(1.0, d.PhoneSpeed);
        Assert.Equal(1.0, d.PhonePitch);
        Assert.True(d.WakeReply);
        Assert.Equal(["Yes?", "Mm-hmm?", "I'm listening."], d.WakeReplies);

        Assert.Equal(1.3, Normalized(x => x.LaptopSpeed = 3).LaptopSpeed);
        Assert.Equal(0.8, Normalized(x => x.LaptopSpeed = 0.1).LaptopSpeed);
        Assert.Equal(2.0, Normalized(x => x.PhoneSpeed = 9).PhoneSpeed);
        Assert.Equal(0.5, Normalized(x => x.PhonePitch = 0).PhonePitch);
        Assert.Equal(1.0, Normalized(x => x.LaptopSpeed = double.NaN).LaptopSpeed);
        Assert.Equal("af_heart", Normalized(x => x.LaptopVoice = "zf_xiaobei").LaptopVoice); // not an English voice
        Assert.Equal("bm_george", Normalized(x => x.LaptopVoice = "bm_george").LaptopVoice);
        Assert.Equal("laptop", Normalized(x => x.Voice = "cloud").Voice);
        Assert.Equal("phone", Normalized(x => x.Voice = " Phone ").Voice);
        Assert.Equal("com.google.android.tts", Normalized(x => x.PhoneEngine = "com.google.android.tts").PhoneEngine);
        Assert.Equal("", Normalized(x => x.PhoneEngine = "com.evil;rm -rf").PhoneEngine);
        Assert.Equal(200, Normalized(x => x.PhoneVoice = new string('v', 300)).PhoneVoice.Length);

        Assert.Equal(d.WakeReplies, Normalized(x => x.WakeReplies = []).WakeReplies);
        Assert.Equal(d.WakeReplies, Normalized(x => x.WakeReplies = ["  ", ""]).WakeReplies);
        Assert.Equal(10, Normalized(x => x.WakeReplies = Enumerable.Range(0, 12).Select(i => "Reply " + i).ToList()).WakeReplies.Count);
        Assert.Equal(40, Normalized(x => x.WakeReplies = [new string('a', 60)]).WakeReplies[0].Length);
        Assert.Equal(["Go ahead."], Normalized(x => x.WakeReplies = ["  Go ahead.  ", "\n"]).WakeReplies);
    }

    [Fact]
    public void ThePhoneGetsTheVoiceSettings()
    {
        var c = Normalized(x => { x.Voice = "phone"; x.PhoneEngine = "com.google.android.tts"; x.WakeReply = false; });
        var phone = JsonSerializer.SerializeToElement(c.ForPhone());
        Assert.Equal("phone", phone.GetProperty("voice").GetString());
        Assert.Equal("af_heart", phone.GetProperty("laptopVoice").GetString());
        Assert.Equal(1.0, phone.GetProperty("laptopSpeed").GetDouble());
        Assert.Equal("com.google.android.tts", phone.GetProperty("phoneEngine").GetString());
        Assert.Equal("", phone.GetProperty("phoneVoice").GetString());
        Assert.Equal(1.0, phone.GetProperty("phoneSpeed").GetDouble());
        Assert.Equal(1.0, phone.GetProperty("phonePitch").GetDouble());
        Assert.False(phone.GetProperty("wakeReply").GetBoolean());
        Assert.Equal(3, phone.GetProperty("wakeReplies").GetArrayLength());
    }
}
