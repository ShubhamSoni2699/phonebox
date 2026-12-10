using System.Text.Json;
using Xunit;

namespace PhoneBox.Agent.Tests;

public class SoundsConfigTests
{
    private static AgentConfig Load(string json)
    {
        var path = Path.Combine(Path.GetTempPath(), $"phonebox-sounds-{Guid.NewGuid():N}.json");
        File.WriteAllText(path, json);
        try { return new ConfigStore(path).Get(); }
        finally { File.Delete(path); }
    }

    private static readonly string[] OffByDefault = ["connect", "disconnect", "swipe", "tap"];

    [Fact]
    public void DefaultsMatchTheSpec()
    {
        var s = Load("{}").Sounds!;
        Assert.True(s.On);
        Assert.Equal(70, s.Volume);
        Assert.Equal("strong", s.Vibration);
        Assert.Equal(15, s.Moments.Count);
        foreach (var name in SoundsConfig.Names)
            Assert.Equal(!OffByDefault.Contains(name), s.Moments[name]);
        Assert.Equal(11, s.Moments.Count(m => m.Value));
    }

    [Fact]
    public void LegacyVibrateOffAndVolumeCarryOver()
    {
        var s = Load("""{ "display": { "vibrate": false, "finishSoundVolume": 30 } }""").Sounds!;
        Assert.Equal("off", s.Vibration);
        Assert.Equal(30, s.Volume);
        Assert.True(s.On);
    }

    [Fact]
    public void ASavedSoundsSectionWinsOverTheLegacyKeys()
    {
        var s = Load("""{ "display": { "vibrate": false, "finishSoundVolume": 30 }, "sounds": { "volume": 55, "vibration": "light" } }""").Sounds!;
        Assert.Equal("light", s.Vibration);
        Assert.Equal(55, s.Volume);
    }

    [Fact]
    public void UnknownMomentsAreDroppedAndMissingOnesGetDefaults()
    {
        var s = Load("""{ "sounds": { "moments": { "done": false, "tap": true, "bogus": true, "TOGGLEON": false } } }""").Sounds!;
        Assert.Equal(15, s.Moments.Count);
        Assert.False(s.Moments.ContainsKey("bogus"));
        Assert.False(s.Moments["done"]);
        Assert.True(s.Moments["tap"]);
        Assert.True(s.Moments["listen"]);
        Assert.False(s.Moments["swipe"]);
        Assert.True(s.Moments["toggleOn"]); // keys match exactly, as the panel reads them
    }

    [Theory]
    [InlineData(3, 10)]
    [InlineData(500, 100)]
    [InlineData(42, 42)]
    public void VolumeIsClamped(int given, int expected) =>
        Assert.Equal(expected, Load($$"""{ "sounds": { "volume": {{given}} } }""").Sounds!.Volume);

    [Theory]
    [InlineData("loud")]
    [InlineData("")]
    [InlineData("Light ")]
    public void UnknownVibrationFallsBackToStrong(string given)
    {
        var expected = given.Trim().Equals("light", StringComparison.OrdinalIgnoreCase) ? "light" : "strong";
        Assert.Equal(expected, Load($$"""{ "sounds": { "vibration": "{{given}}" } }""").Sounds!.Vibration);
    }

    [Fact]
    public void ANullVibrationFallsBackToStrong() =>
        Assert.Equal("strong", Load("""{ "sounds": { "vibration": null, "moments": null } }""").Sounds!.Vibration);

    [Fact]
    public void ThePhoneGetsTheSoundsSection()
    {
        var c = Load("""{ "sounds": { "on": false, "volume": 40, "vibration": "light", "moments": { "toggleOn": false } } }""");
        using var doc = JsonDocument.Parse(JsonSerializer.Serialize(c.ToPublic(), new JsonSerializerOptions(JsonSerializerDefaults.Web)));
        var sounds = doc.RootElement.GetProperty("sounds");
        Assert.False(sounds.GetProperty("on").GetBoolean());
        Assert.Equal(40, sounds.GetProperty("volume").GetInt32());
        Assert.Equal("light", sounds.GetProperty("vibration").GetString());
        var moments = sounds.GetProperty("moments");
        Assert.False(moments.GetProperty("toggleOn").GetBoolean()); // the key keeps its casing
        Assert.True(moments.GetProperty("done").GetBoolean());
    }

    [Fact]
    public void TheSoundsSectionSurvivesASave()
    {
        var path = Path.Combine(Path.GetTempPath(), $"phonebox-sounds-{Guid.NewGuid():N}.json");
        File.WriteAllText(path, """{ "sounds": { "volume": 25, "moments": { "toggleOff": false } } }""");
        try
        {
            var store = new ConfigStore(path);
            Assert.Null(store.Save(JsonSerializer.Serialize(store.Get(), ConfigStore.WriteOpts)));
            var s = new ConfigStore(path).Get().Sounds!;
            Assert.Equal(25, s.Volume);
            Assert.False(s.Moments["toggleOff"]);
            Assert.Contains("\"toggleOff\"", File.ReadAllText(path));
        }
        finally { File.Delete(path); }
    }
}
