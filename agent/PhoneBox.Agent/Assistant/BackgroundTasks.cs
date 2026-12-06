using System.Diagnostics;
using System.Text.Json;

namespace PhoneBox.Agent;

/// <summary>
/// The voice assistant's background task (<c>ai_task_background</c>): one headless Claude Code run at a time, in a
/// workspace folder of the grouped Home widget, in Claude Code's default permission mode: a tool that the owner's allow
/// rules do not cover needs an approval (a <c>ClaudeHook</c> card, as for any Claude Code session; not yet checked for a
/// headless run) or is refused. When it ends, the phone gets a <c>notice</c> event "&lt;project&gt;: &lt;the first
/// sentence of the result&gt;", which it shows and says aloud. The prompt and the result are never logged.
/// </summary>
public sealed class BackgroundTasks(PushStore push, ILogger<BackgroundTasks> log) : IDisposable
{
    /// <summary>A run that takes longer is ended, and the notice says so.</summary>
    public static readonly TimeSpan Limit = TimeSpan.FromMinutes(30);
    private const int MaxSentence = 200;

    private readonly CancellationTokenSource _stopping = new();
    private int _running;

    /// <summary>The Claude Code command, or null when it is not installed.</summary>
    internal Func<string?> Executable { get; set; } = () => PanelHome.Executable("claude");

    /// <summary>Runs the command in a folder with a prompt, and gives the result text (executable, folder, prompt).</summary>
    internal Func<string, string, string, CancellationToken, Task<string>> Runner { get; set; } = RunClaudeAsync;

    /// <summary>The last run (tests wait for it).</summary>
    internal Task Current { get; private set; } = Task.CompletedTask;

    /// <summary>Starts a run and returns at once: null, or why it did not start.</summary>
    public string? Start(string project, string folder, string prompt)
    {
        if (Executable() is not { } executable) return "Claude Code is not installed on this laptop.";
        if (Interlocked.CompareExchange(ref _running, 1, 0) != 0) return "A background task is already running. Its result comes first.";
        Current = Task.Run(() => RunAsync(executable, project, folder, prompt));
        return null;
    }

    private async Task RunAsync(string executable, string project, string folder, string prompt)
    {
        var started = Stopwatch.GetTimestamp();
        var outcome = "failed";
        try
        {
            string text;
            using var limit = CancellationTokenSource.CreateLinkedTokenSource(_stopping.Token);
            limit.CancelAfter(Limit);
            try
            {
                var result = await Runner(executable, folder, prompt, limit.Token);
                text = FirstSentence(result) is { Length: > 0 } sentence ? sentence : "The task ended without a result.";
                outcome = "done";
            }
            catch (OperationCanceledException) when (_stopping.IsCancellationRequested)
            {
                outcome = "stopped"; // the agent stops: no phone waits for this notice
                return;
            }
            catch (OperationCanceledException)
            {
                text = $"The task did not finish in {Limit.TotalMinutes:0} minutes.";
                outcome = "timeout";
            }
            catch (Exception e)
            {
                text = "The task failed.";
                outcome = "failed (" + e.GetType().Name + ")";
            }
            push.Emit("assistant", JsonSerializer.SerializeToElement(new { type = "notice", text = $"{project}: {text}" }));
        }
        finally
        {
            log.LogInformation("assistant: background task {Outcome} after {Seconds:0} s", outcome, Stopwatch.GetElapsedTime(started).TotalSeconds);
            Volatile.Write(ref _running, 0);
        }
    }

    /// <summary>The text up to its first full stop, question or exclamation mark (on one line, at most 200 characters).</summary>
    internal static string FirstSentence(string? text)
    {
        var line = string.Join(' ', (text ?? "").Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));
        for (var i = 0; i < line.Length; i++)
            if (line[i] is '.' or '!' or '?' && (i + 1 == line.Length || line[i + 1] == ' ')) { line = line[..(i + 1)]; break; }
        return line.Length <= MaxSentence ? line : line[..(MaxSentence - 1)].TrimEnd() + "…";
    }

    /// <summary>
    /// The arguments of the headless run. The permission mode is set here, because the owner's own settings can choose a
    /// mode that runs tools with no prompt ("auto"): a spoken yes starts the run, but each tool it uses still needs the
    /// owner's allow rules or an approval.
    /// </summary>
    internal static IReadOnlyList<string> Args(string prompt) =>
        ["-p", "--output-format", "json", "--permission-mode", "default", "--", prompt];

    /// <summary><c>claude -p</c> in the folder, with Claude Code's JSON result. Ends the process tree when cancelled.</summary>
    private static async Task<string> RunClaudeAsync(string executable, string folder, string prompt, CancellationToken ct)
    {
        var start = new ProcessStartInfo(executable)
        {
            WorkingDirectory = folder, UseShellExecute = false, CreateNoWindow = true,
            RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true,
        };
        foreach (var arg in Args(prompt)) start.ArgumentList.Add(arg);
        using var process = Process.Start(start) ?? throw new InvalidOperationException("Claude Code did not start.");
        process.StandardInput.Close();
        var output = process.StandardOutput.ReadToEndAsync(CancellationToken.None);
        var errors = process.StandardError.ReadToEndAsync(CancellationToken.None); // read so a full pipe cannot block it
        try { await process.WaitForExitAsync(ct); }
        catch (OperationCanceledException)
        {
            try { process.Kill(entireProcessTree: true); } catch (InvalidOperationException) { /* it ended meanwhile */ }
            throw;
        }
        await errors;
        using var doc = JsonDocument.Parse(await output);
        var root = doc.RootElement;
        if (process.ExitCode != 0 || (root.TryGetProperty("is_error", out var failed) && failed.ValueKind == JsonValueKind.True))
            throw new InvalidOperationException("Claude Code reported an error.");
        return root.TryGetProperty("result", out var result) && result.ValueKind == JsonValueKind.String ? result.GetString()! : "";
    }

    /// <summary>The agent stops: a running task ends without a notice.</summary>
    public void Dispose() => _stopping.Cancel();
}
