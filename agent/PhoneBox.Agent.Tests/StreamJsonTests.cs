using PhoneBox.Agent;
using Xunit;

namespace PhoneBox.Agent.Tests;

public sealed class StreamJsonTests
{
    [Fact]
    public void UserLineMatchesTheRecordedProtocol() =>
        Assert.Equal(AssistantFixtures.UserLineExample,
            StreamJson.UserLine("Call the echo tool with text hello, then say done."));

    [Fact]
    public void RecordedTurnParses()
    {
        var events = new[] { AssistantFixtures.InitLine, AssistantFixtures.ToolUseLine }
            .Concat(AssistantFixtures.TextDeltaLines).Append(AssistantFixtures.ResultSuccessLine)
            .Select(StreamJson.Parse).OfType<BrainEvent>().ToArray();

        var done = Assert.IsType<BrainDone>(events[^1]);
        Assert.Equal(3, events.Length - 1);
        Assert.Equal(done.Text, string.Concat(events[..^1].Select(item => Assert.IsType<BrainText>(item).Delta)));
    }

    [Theory]
    [InlineData("")]
    [InlineData("warning before the stream starts")]
    [InlineData("[]")]
    [InlineData("""{"type":"stream_event","event":[]}""")]
    [InlineData("""{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"input_json_delta","partial_json":"{"}}}""")]
    public void UnrelatedLinesAreIgnored(string line) => Assert.Null(StreamJson.Parse(line));

    [Fact]
    public void RecordedErrorParsesAsNotReady() =>
        Assert.Equal(new BrainFailed("not-ready", "Not logged in · Please run /login"),
            StreamJson.Parse(AssistantFixtures.ResultErrorLine));
}
