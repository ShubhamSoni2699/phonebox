using System.Text.Json;
using Xunit;

namespace PhoneBox.Agent.Tests.Projects;

public sealed class FixturesTests
{
    [Theory]
    [InlineData("trackit", "analytics")]
    [InlineData("aidev", "state")]
    [InlineData("cadence", "get_today")]
    [InlineData("itsaplan", "cycles")]
    [InlineData("ha", "states")]
    [InlineData("invoice", "facts")]
    [InlineData("homeserver", "resources")]
    [InlineData("homeserver/empty", "docker")]
    public void EachSourceHasReadableAnswers(string source, string name)
    {
        using var doc = JsonDocument.Parse(Fixtures.Read(source, name));
        Assert.NotEqual(JsonValueKind.Undefined, doc.RootElement.ValueKind);
    }
}
