using System.Text.RegularExpressions;

namespace PhoneBox.Agent;

/// <summary>The panel files the agent serves at /panel/ for the layout editor's live preview: its embedded copy of
/// the phone's www folder, with the widget modules in widgets/ and the Studio font in fonts/.</summary>
public static partial class PanelFiles
{
    [GeneratedRegex(@"^((widgets|fonts)/)?[A-Za-z0-9_.-]+$")]
    private static partial Regex Allowed();

    /// <summary>The embedded resource and content type for a path under /panel/, or null for anything else.</summary>
    public static (string Resource, string ContentType)? Resolve(string file)
    {
        if (!Allowed().IsMatch(file) || file.Contains("..")) return null;
        var type = Path.GetExtension(file) switch
        {
            ".html" => "text/html; charset=utf-8",
            ".js" => "text/javascript; charset=utf-8",
            ".css" => "text/css; charset=utf-8",
            ".woff2" => "font/woff2",
            _ => "application/octet-stream",
        };
        return ("www/" + file, type);
    }
}
