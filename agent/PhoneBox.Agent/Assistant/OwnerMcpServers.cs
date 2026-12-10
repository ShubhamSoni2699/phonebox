using System.Text.Json;
using System.Text.RegularExpressions;

namespace PhoneBox.Agent;

/// <summary>
/// The owner's own MCP servers: the top-level "mcpServers" of Claude Code's user settings file (~/.claude.json, or
/// $CLAUDE_CONFIG_DIR/.claude.json). The voice assistant may use the ones the owner chooses in the settings. Their
/// entries can hold secrets (headers, environment values): they go only into the brain's mcp.json (mode 0600), never
/// into a log, a reply or the phone. Servers of single projects are not the owner's: they stay out.
/// </summary>
internal static partial class OwnerMcpServers
{
    /// <summary>The name of PhoneBox's own server in mcp.json.</summary>
    internal const string Reserved = "phonebox";
    private const int MaxName = 64;

    internal static string DefaultPath =>
        Environment.GetEnvironmentVariable("CLAUDE_CONFIG_DIR") is { Length: > 0 } dir && Path.IsPathFullyQualified(dir)
            ? Path.Combine(dir, ".claude.json")
            : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".claude.json");

    /// <summary>The servers in file order, each with its entry; null when the file is missing or cannot be read now.</summary>
    internal static List<KeyValuePair<string, JsonElement>>? Read(string path)
    {
        try
        {
            using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
            using var doc = JsonDocument.Parse(stream, new JsonDocumentOptions { AllowTrailingCommas = true, CommentHandling = JsonCommentHandling.Skip });
            if (doc.RootElement.ValueKind != JsonValueKind.Object) return null;
            if (!doc.RootElement.TryGetProperty("mcpServers", out var servers) || servers.ValueKind != JsonValueKind.Object) return [];
            return servers.EnumerateObject()
                .Where(p => p.Value.ValueKind == JsonValueKind.Object && p.Name.Length is > 0 and <= MaxName && !IsReserved(p.Name))
                .DistinctBy(p => p.Name)
                .Select(p => KeyValuePair.Create(p.Name, p.Value.Clone())).ToList();
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or JsonException) { return null; }
    }

    /// <summary>The server names only (no entry), or null when the file is missing or cannot be read now.</summary>
    internal static List<string>? Names(string path) => Read(path)?.Select(p => p.Key).ToList();

    /// <summary>
    /// The start of the names that Claude Code gives the tools of a server: mcp__&lt;name&gt;__, with each character
    /// other than a letter, a digit, "_" or "-" as "_".
    /// </summary>
    internal static string ToolPrefix(string server) => "mcp__" + NotInToolName().Replace(server, "_") + "__";

    /// <summary>
    /// A server whose tools the brain's allow rule <c>mcp__phonebox__*</c> could match: its name in tool form, in any case,
    /// is "phonebox" or starts with "phonebox_". Such a server is never listed, chosen or copied.
    /// </summary>
    internal static bool IsReserved(string server) =>
        NotInToolName().Replace(server, "_").ToLowerInvariant() is var name && (name == Reserved || name.StartsWith(Reserved + "_", StringComparison.Ordinal));

    [GeneratedRegex("[^A-Za-z0-9_-]")]
    private static partial Regex NotInToolName();
}
