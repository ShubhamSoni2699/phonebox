using System.Text;
using ICSharpCode.SharpZipLib.BZip2;
using ICSharpCode.SharpZipLib.Tar;

namespace PhoneBox.Agent;

public enum VoiceModelState { Missing, Downloading, Ready, Error }

/// <summary>
/// The laptop voice's model (Kokoro v1.0 for sherpa-onnx) in the data folder: voices/kokoro-multi-lang-v1_0/.
/// Nothing downloads by itself: <see cref="DownloadAsync"/> runs only from the Settings button. The archive is a
/// .tar.bz2 that .NET cannot read, so SharpZipLib unpacks it while it downloads (no 350 MB temporary file) into
/// a ".part" folder, which moves into place once the model files are all there.
/// </summary>
public sealed class VoiceModelStore
{
    public const string ModelName = "kokoro-multi-lang-v1_0";
    public const string Url = "https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/" + ModelName + ".tar.bz2";
    public const int SizeMb = 350;
    private static readonly string[] RequiredFiles = ["model.onnx", "voices.bin", "tokens.txt"];
    private const string RequiredDir = "espeak-ng-data";
    private static readonly StringComparison PathCase = OperatingSystem.IsWindows() || OperatingSystem.IsMacOS()
        ? StringComparison.OrdinalIgnoreCase : StringComparison.Ordinal;

    private readonly Func<CancellationToken, Task<(Stream Body, long? Length)>> source;
    private readonly object gate = new();
    private CancellationTokenSource? running; // set from the start of a download until it has fully unwound
    private Task download = Task.CompletedTask;
    private long removalGeneration;
    private volatile VoiceModelState state;
    private volatile int progress;
    private volatile string? error;

    /// <param name="dataDir">The agent's data folder (<see cref="AppPaths.LocalDir"/>).</param>
    /// <param name="source">Opens the archive; tests pass their own. The default downloads <see cref="Url"/>.</param>
    public VoiceModelStore(string dataDir, Func<CancellationToken, Task<(Stream Body, long? Length)>>? source = null)
    {
        Folder = Path.Combine(dataDir, "voices", ModelName);
        this.source = source ?? HttpSource;
        DeleteQuietly(PartFolder); // a download that the last run did not finish
        state = HasModel(Folder) ? VoiceModelState.Ready : VoiceModelState.Missing;
        progress = state == VoiceModelState.Ready ? 100 : 0;
    }

    public string Folder { get; }
    private string PartFolder => Folder + ".part";
    public VoiceModelState State => state;
    /// <summary>0–100: the share of the archive read so far, 100 when ready.</summary>
    public int Progress => progress;
    public string? Error => error;
    public bool IsReady => state == VoiceModelState.Ready;

    /// <summary>
    /// Downloads and unpacks the model. A call while a download runs, or when the model is ready, does nothing.
    /// It never throws: a failure ends in <see cref="VoiceModelState.Error"/> with <see cref="Error"/> set.
    /// Pass a token that lives as long as the agent, not a request's token: the download outlives the request.
    /// </summary>
    public Task DownloadAsync(CancellationToken ct)
    {
        CancellationTokenSource cts;
        lock (gate)
        {
            if (running?.IsCancellationRequested == true) return RetryAfterRemovalAsync(download, removalGeneration, ct);
            if (running is not null || state == VoiceModelState.Ready) return Task.CompletedTask;
            cts = CancellationTokenSource.CreateLinkedTokenSource(ct);
            running = cts;
            state = VoiceModelState.Downloading;
            progress = 0;
            error = null;
            return download = Task.Run(() => RunAsync(cts));
        }
    }

    private async Task RetryAfterRemovalAsync(Task previous, long generation, CancellationToken ct)
    {
        await previous.ConfigureAwait(false);
        Task retry;
        lock (gate)
        {
            if (ct.IsCancellationRequested || generation != removalGeneration) return;
            retry = DownloadAsync(ct);
        }
        await retry.ConfigureAwait(false);
    }

    /// <summary>Stops a running download and deletes the model.</summary>
    public void Remove()
    {
        lock (gate)
        {
            removalGeneration++;
            running?.Cancel();
            state = VoiceModelState.Missing;
            progress = 0;
            error = null;
            DeleteQuietly(Folder);
            DeleteQuietly(PartFolder);
        }
    }

    private async Task RunAsync(CancellationTokenSource cts)
    {
        var ct = cts.Token;
        try
        {
            DeleteQuietly(PartFolder);
            var (body, length) = await source(ct).ConfigureAwait(false);
            long read;
            await using (body.ConfigureAwait(false))
            {
                // SharpZipLib reads synchronously. Closing the HTTP body releases a read that is
                // waiting for the next packet, even when the server never sends another byte.
                using var interruptRead = ct.Register(body.Dispose);
                var counted = new CountingStream(body, ct, n =>
                {
                    if (length > 0) progress = (int)Math.Clamp(n * 100 / length.Value, 0, 99);
                });
                using (var buffered = new BufferedStream(counted, 1 << 20)) Extract(buffered, PartFolder, ct);
                read = counted.Count;
            }
            if (length > 0 && read < length) throw new InvalidDataException("The download stopped before the end of the file.");
            var root = ModelRoot(PartFolder) ?? throw new InvalidDataException("The archive does not hold the Kokoro model files.");
            ct.ThrowIfCancellationRequested();
            DeleteQuietly(Folder);
            Directory.Move(root, Folder);
            DeleteQuietly(PartFolder);
            lock (gate)
            {
                if (ct.IsCancellationRequested) DeleteQuietly(Folder); // Remove() came during the move
                else { state = VoiceModelState.Ready; progress = 100; }
            }
        }
        catch (Exception e)
        {
            DeleteQuietly(PartFolder);
            lock (gate)
            {
                if (!ct.IsCancellationRequested)
                {
                    state = VoiceModelState.Error;
                    error = e.Message;
                }
                else if (state == VoiceModelState.Downloading) state = VoiceModelState.Missing; // the agent stops
                progress = 0;
            }
        }
        finally
        {
            lock (gate) if (running == cts) running = null;
            cts.Dispose();
        }
    }

    // Unpacks the .tar.bz2 into `target`. An entry that would land outside `target` fails the whole download;
    // links and other special entries are skipped (the model is regular files and folders).
    private static void Extract(Stream archive, string target, CancellationToken ct)
    {
        Directory.CreateDirectory(target);
        var root = Path.GetFullPath(target).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
        using var bz = new BZip2InputStream(archive) { IsStreamOwner = false };
        using var tar = new TarInputStream(bz, Encoding.UTF8) { IsStreamOwner = false };
        while (tar.GetNextEntry() is { } entry)
        {
            ct.ThrowIfCancellationRequested();
            var path = Path.GetFullPath(Path.Combine(target, entry.Name.Replace('\\', '/')));
            if (!(path + Path.DirectorySeparatorChar).StartsWith(root, PathCase))
                throw new InvalidDataException($"The archive entry \"{entry.Name}\" points outside the voice folder.");
            if (entry.IsDirectory)
            {
                Directory.CreateDirectory(path);
                continue;
            }
            var type = entry.TarHeader.TypeFlag;
            if (type != TarHeader.LF_NORMAL && type != TarHeader.LF_OLDNORM) continue;
            Directory.CreateDirectory(Path.GetDirectoryName(path)!);
            using var file = File.Create(path);
            tar.CopyEntryContents(file);
        }
    }

    // the folder that holds the model: the unpack folder itself, or the archive's one top folder inside it
    private static string? ModelRoot(string dir)
    {
        if (HasModel(dir)) return dir;
        var folders = Directory.GetDirectories(dir);
        return folders.Length == 1 && HasModel(folders[0]) ? folders[0] : null;
    }

    internal static bool HasModel(string dir) =>
        RequiredFiles.All(f => File.Exists(Path.Combine(dir, f))) && Directory.Exists(Path.Combine(dir, RequiredDir));

    private static void DeleteQuietly(string dir)
    {
        try { if (Directory.Exists(dir)) Directory.Delete(dir, true); }
        catch (IOException) { }
        catch (UnauthorizedAccessException) { }
    }

    private static readonly Lazy<HttpClient> Http = new(() =>
    {
        // GitHub answers a release download with a redirect to its file host; HttpClient follows it
        var http = new HttpClient { Timeout = Timeout.InfiniteTimeSpan };
        http.DefaultRequestHeaders.UserAgent.ParseAdd("PhoneBox/" + AppPaths.Version);
        return http;
    });

    private static async Task<(Stream Body, long? Length)> HttpSource(CancellationToken ct)
    {
        var response = await Http.Value.GetAsync(Url, HttpCompletionOption.ResponseHeadersRead, ct).ConfigureAwait(false);
        response.EnsureSuccessStatusCode();
        return (await response.Content.ReadAsStreamAsync(ct).ConfigureAwait(false), response.Content.Headers.ContentLength);
    }

    // Counts the bytes read from the download for the progress, and stops a read at once when the download is removed.
    private sealed class CountingStream(Stream inner, CancellationToken ct, Action<long> onRead) : Stream
    {
        public long Count { get; private set; }

        public override int Read(byte[] buffer, int offset, int count)
        {
            ct.ThrowIfCancellationRequested();
            var n = inner.Read(buffer, offset, count);
            Count += n;
            onRead(Count);
            return n;
        }

        public override bool CanRead => true;
        public override bool CanSeek => false;
        public override bool CanWrite => false;
        public override long Length => throw new NotSupportedException();
        public override long Position { get => Count; set => throw new NotSupportedException(); }
        public override void Flush() { }
        public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
        public override void SetLength(long value) => throw new NotSupportedException();
        public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();
    }
}
