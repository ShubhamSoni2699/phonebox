using System.ComponentModel;
using System.Diagnostics;
using System.Runtime.CompilerServices;
using System.Text;

namespace PhoneBox.Agent;

/// <summary>The owned Claude Code child and its stream-json pipes.</summary>
internal sealed class ClaudeProcess : IClaudeProcess
{
    private readonly Process _process;
    private readonly StreamWriter _input;
    private readonly StreamReader _output;
    private readonly StreamReader _error;
    private readonly Task _drainError;
    private bool _disposed;

    private ClaudeProcess(Process process)
    {
        _process = process;
        _input = process.StandardInput;
        _output = process.StandardOutput;
        _error = process.StandardError;
        _drainError = _error.BaseStream.CopyToAsync(Stream.Null);
    }

    internal static async Task<ClaudeInstall?> LocateAsync(CancellationToken ct)
    {
        if (PanelHome.Executable("claude") is not { } file) return null;
        var path = Path.GetFullPath(file);
        var info = new ProcessStartInfo(path);
        info.ArgumentList.Add("--version");
        var version = await ToolProcess.RunAsync(info, TimeSpan.FromSeconds(5), ct);
        var number = version.Output.Trim().Split((char[]?)null, 2)[0];
        if (version.ExitCode != 0 || number.Length == 0)
            throw new IOException("Claude Code did not report a version");
        return new ClaudeInstall(path, number);
    }

    internal static IClaudeProcess Start(string executable, IReadOnlyList<string> args, string workDir)
    {
        var info = new ProcessStartInfo(executable)
        {
            WorkingDirectory = workDir,
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardInput = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            StandardInputEncoding = new UTF8Encoding(false),
            StandardOutputEncoding = Encoding.UTF8,
        };
        foreach (var arg in args) info.ArgumentList.Add(arg);
        info.Environment["CLAUDE_CODE_DISABLE_AUTO_MEMORY"] = "1";
        ExcludeLoopbackFromProxy(info.Environment);
        return new ClaudeProcess(Process.Start(info) ?? throw new IOException("Claude Code could not start"));
    }

    internal static void ExcludeLoopbackFromProxy(IDictionary<string, string?> environment)
    {
        // Keep the per-process MCP bearer on the loopback connection even when the CLI uses an HTTP proxy.
        environment.TryGetValue("NO_PROXY", out var upper);
        environment.TryGetValue("no_proxy", out var lower);
        environment["NO_PROXY"] = WithLoopback(string.IsNullOrWhiteSpace(upper) ? lower : upper);
        environment["no_proxy"] = WithLoopback(string.IsNullOrWhiteSpace(lower) ? upper : lower);

        static string WithLoopback(string? exclusions)
        {
            const string loopback = "127.0.0.1";
            if (string.IsNullOrWhiteSpace(exclusions)) return loopback;
            return exclusions.Split(',', StringSplitOptions.TrimEntries).Any(entry => entry is "*" or loopback)
                ? exclusions : $"{exclusions},{loopback}";
        }
    }

    public bool HasExited => _disposed || _process.HasExited;

    public async Task WriteLineAsync(string line, CancellationToken ct)
    {
        await _input.WriteLineAsync(line.AsMemory(), ct).WaitAsync(ct);
        await _input.FlushAsync(ct).WaitAsync(ct);
    }

    public async IAsyncEnumerable<string> ReadLinesAsync([EnumeratorCancellation] CancellationToken ct)
    {
        // WaitAsync also lets the turn stop if a platform's redirected pipe cannot interrupt a pending read.
        while (await _output.ReadLineAsync(ct).AsTask().WaitAsync(ct) is { } line)
            yield return line;
    }

    public async ValueTask DisposeAsync()
    {
        if (_disposed) return;
        using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(5));
        try
        {
            if (!_process.HasExited) _process.Kill(entireProcessTree: true);
        }
        catch (InvalidOperationException) when (_process.HasExited) { }
        catch (Exception ex) when (ex is Win32Exception or AggregateException)
        {
            // A descendant may prevent the tree kill. Still try to stop the direct child.
            try { if (!_process.HasExited) _process.Kill(); }
            catch (InvalidOperationException) when (_process.HasExited) { }
        }

        // Leave the process and streams observable for another reap attempt if exit cannot be confirmed.
        await _process.WaitForExitAsync(deadline.Token);
        try { await _drainError.WaitAsync(deadline.Token); }
        catch (Exception ex) when (ex is IOException or OperationCanceledException) { }
        finally
        {
            Close(_input);
            Close(_output);
            Close(_error);
            _process.Dispose();
            _disposed = true;
        }
    }

    private static void Close(IDisposable stream)
    {
        try { stream.Dispose(); }
        catch (Exception ex) when (ex is IOException or InvalidOperationException) { }
    }
}
