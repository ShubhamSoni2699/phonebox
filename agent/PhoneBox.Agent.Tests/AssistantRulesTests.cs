using PhoneBox.Agent;
using Xunit;

namespace PhoneBox.Agent.Tests;

public sealed class AssistantRulesTests
{
    private static AgentConfig Config() => new() { Shortcuts = [new() { Id = "desk-terminal", Label = "Terminal" }] };

    [Theory]
    [InlineData("volume 30")]
    [InlineData("Set the laptop volume to 30 percent!")]
    [InlineData("  COMPUTER   VOLUME TO 30%  ")]
    public void VolumePhrases(string phrase)
    {
        var match = Assert.IsType<RuleMatch>(AssistantRules.Match(phrase, Config()));
        Assert.Equal("set_volume", match.Tool);
        Assert.Equal(30, match.Input.GetProperty("level").GetInt32());
    }

    [Theory]
    [InlineData("next", "next")]
    [InlineData("skip song", "next")]
    [InlineData("skip to the next track", "next")]
    [InlineData("go back a song", "prev")]
    [InlineData("previous track", "prev")]
    [InlineData("pause the music", "playpause")]
    [InlineData("resume", "playpause")]
    public void MediaPhrases(string phrase, string action)
    {
        var match = Assert.IsType<RuleMatch>(AssistantRules.Match(phrase, Config()));
        Assert.Equal("media_control", match.Tool);
        Assert.Equal(action, match.Input.GetProperty("action").GetString());
    }

    [Theory]
    [InlineData("open terminal")]
    [InlineData("Terminal.")]
    [InlineData("launch the TERMINAL!")]
    public void ConfiguredShortcutPhrases(string phrase)
    {
        var match = Assert.IsType<RuleMatch>(AssistantRules.Match(phrase, Config()));
        Assert.Equal("run_shortcut", match.Tool);
        Assert.Equal("Terminal", match.Input.GetProperty("name").GetString());
    }

    [Theory]
    [InlineData("")]
    [InlineData("volume 130")]
    [InlineData("volume -1")]
    [InlineData("open spaceship")]
    [InlineData("open desk-terminal")]
    [InlineData("turn off the desk lamp")]
    [InlineData("do not skip to the next track")]
    public void UnknownPhrasesDoNotMatch(string phrase) => Assert.Null(AssistantRules.Match(phrase, Config()));
}
