using PhoneBox.Agent;
using Xunit;

/// <summary>The live preview in Settings runs the panel from the agent's embedded copy, so Studio's files must be in it.</summary>
public sealed class StudioAssetsTests
{
    [Fact]
    public void StudioStylesheetAndFontAreEmbedded()
    {
        using var css = AppPaths.Resource("www/studio.css");
        using var font = AppPaths.Resource("www/fonts/InstrumentSans.woff2");
        Assert.NotNull(css);
        Assert.NotNull(font);
    }

    [Theory]
    [InlineData("fonts/InstrumentSans.woff2", "www/fonts/InstrumentSans.woff2", "font/woff2")]
    [InlineData("studio.css", "www/studio.css", "text/css; charset=utf-8")]
    [InlineData("widgets/basic.js", "www/widgets/basic.js", "text/javascript; charset=utf-8")]
    public void PanelFilesResolveToTheirResourceAndType(string file, string resource, string type)
    {
        var found = PanelFiles.Resolve(file);
        Assert.NotNull(found);
        Assert.Equal(resource, found.Value.Resource);
        Assert.Equal(type, found.Value.ContentType);
    }

    [Theory]
    [InlineData("../config.json")]
    [InlineData("fonts/../settings.html")]
    [InlineData("other/secret.txt")]
    public void PanelFilesStayInsideTheirFolders(string file) => Assert.Null(PanelFiles.Resolve(file));
}
