using System.Globalization;

namespace PhoneBox.Agent;

public abstract record BrainEvent;
public sealed record BrainText(string Delta) : BrainEvent;
public sealed record BrainDone(string Text) : BrainEvent;
public sealed record BrainFailed(string Code, string Text) : BrainEvent;
public sealed record BrainStatus(bool Ready, string Text);
public sealed record ClaudeInstall(string Path, string Version);

public interface IAssistantBrain
{
    BrainStatus Status { get; }
    IAsyncEnumerable<BrainEvent> AskAsync(string text, Guid conversation, CancellationToken ct);
}

/// <summary>Disposal confirms exit. A failed disposal leaves the child available for another reap attempt.</summary>
public interface IClaudeProcess : IAsyncDisposable
{
    Task WriteLineAsync(string line, CancellationToken ct);
    IAsyncEnumerable<string> ReadLinesAsync(CancellationToken ct);
    bool HasExited { get; }
}

/// <param name="OwnerConfig">Claude Code's settings file with the owner's MCP servers; null: <see cref="OwnerMcpServers.DefaultPath"/>.</param>
public sealed record AssistantPaths(string WorkDir, string McpJson, string? OwnerConfig = null)
{
    internal string ClaudeJson => OwnerConfig ?? OwnerMcpServers.DefaultPath;

    private const int DefaultPort = 8765;
    private const string FolderName = "assistant";
    private const string DevelopmentPrefix = FolderName + "-";
    private static readonly StringComparison PathComparison =
        OperatingSystem.IsWindows() ? StringComparison.OrdinalIgnoreCase : StringComparison.Ordinal;

    internal static AssistantPaths ForPort(int port)
    {
        var localDir = AppPaths.LocalDir;
        if (OperatingSystem.IsLinux())
        {
            var dataHome = Environment.GetEnvironmentVariable("XDG_DATA_HOME");
            localDir = Path.Combine(Path.IsPathFullyQualified(dataHome ?? "") ? dataHome! :
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".local", "share"), "phonebox");
        }
        var folder = Path.Combine(localDir, port == DefaultPort ? FolderName : FormattableString.Invariant($"{DevelopmentPrefix}{port}"));
        return new(Path.Combine(folder, "work"), Path.Combine(folder, "mcp.json"));
    }

    internal bool IsWorkDir(string cwd) =>
        CanonicalPath(cwd) is { } path && string.Equals(path, CanonicalPath(WorkDir), PathComparison);

    internal static bool IsManagedWorkDir(string cwd)
    {
        if (CanonicalPath(cwd) is not { } path || Path.GetFileName(Path.GetDirectoryName(path)) is not { } folder)
            return false;
        if (folder.Equals(FolderName, PathComparison)) return ForPort(DefaultPort).IsWorkDir(path);

        // The global hook may still post to the default agent even when Claude belongs to a development port.
        return folder.StartsWith(DevelopmentPrefix, PathComparison) &&
            int.TryParse(folder.AsSpan(DevelopmentPrefix.Length), NumberStyles.None, CultureInfo.InvariantCulture, out var port) &&
            port is >= 1024 and <= 65535 && ForPort(port).IsWorkDir(path);
    }

    private static string? CanonicalPath(string path)
    {
        if (!Path.IsPathFullyQualified(path)) return null;
        try { return Path.TrimEndingDirectorySeparator(Path.GetFullPath(path)); }
        catch (ArgumentException) { return null; }
    }
}
