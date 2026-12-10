using System.Text;
using ICSharpCode.SharpZipLib.BZip2;
using ICSharpCode.SharpZipLib.Tar;
using Xunit;

namespace PhoneBox.Agent.Tests;

// The laptop voice's model: a download from a Settings button that is unpacked into the data folder. A tiny .tar.bz2
// made here stands in for the 350 MB archive: the same top folder and the four entries that make the model ready.
public sealed class VoiceModelStoreTests : IDisposable
{
    private readonly string dir = Path.Combine(Path.GetTempPath(), "pb-voice-" + Guid.NewGuid().ToString("N"));

    public void Dispose()
    {
        if (Directory.Exists(dir)) Directory.Delete(dir, true);
    }

    // the archive as the release ships it: kokoro-multi-lang-v1_0/{model.onnx, voices.bin, tokens.txt, espeak-ng-data/…}
    private static byte[] Archive(int modelBytes = 1024, bool complete = true)
    {
        var model = new byte[modelBytes];
        new Random(7).NextBytes(model); // noise does not compress, so the archive keeps its size
        var files = new List<(string Name, byte[] Data)>
        {
            ("kokoro-multi-lang-v1_0/model.onnx", model),
            ("kokoro-multi-lang-v1_0/tokens.txt", Encoding.UTF8.GetBytes("a 1\nb 2\n")),
            ("kokoro-multi-lang-v1_0/espeak-ng-data/phontab", [1, 2, 3]),
        };
        if (complete) files.Add(("kokoro-multi-lang-v1_0/voices.bin", [4, 5, 6]));
        using var buffer = new MemoryStream();
        using (var bz = new BZip2OutputStream(buffer) { IsStreamOwner = false })
        using (var tar = new TarOutputStream(bz, Encoding.UTF8) { IsStreamOwner = false })
        {
            foreach (var (name, data) in files)
            {
                var entry = TarEntry.CreateTarEntry(name);
                entry.Size = data.Length;
                tar.PutNextEntry(entry);
                tar.Write(data, 0, data.Length);
                tar.CloseEntry();
            }
        }
        return buffer.ToArray();
    }

    private static Func<CancellationToken, Task<(Stream Body, long? Length)>> Source(byte[] bytes) =>
        _ => Task.FromResult<(Stream, long?)>((new MemoryStream(bytes), bytes.Length));

    [Fact]
    public void StartsMissing()
    {
        var store = new VoiceModelStore(dir, Source(Archive()));
        Assert.Equal(VoiceModelState.Missing, store.State);
        Assert.False(store.IsReady);
        Assert.Equal(Path.Combine(dir, "voices", "kokoro-multi-lang-v1_0"), store.Folder);
        Assert.False(Directory.Exists(store.Folder)); // nothing downloads by itself
    }

    [Fact]
    public async Task DownloadExtractsAndBecomesReady()
    {
        var store = new VoiceModelStore(dir, Source(Archive()));
        await store.DownloadAsync(CancellationToken.None);
        Assert.Equal(VoiceModelState.Ready, store.State);
        Assert.True(store.IsReady);
        Assert.Null(store.Error);
        foreach (var file in new[] { "model.onnx", "voices.bin", "tokens.txt" })
            Assert.True(File.Exists(Path.Combine(store.Folder, file)), file);
        Assert.True(Directory.Exists(Path.Combine(store.Folder, "espeak-ng-data")));
        Assert.False(Directory.Exists(store.Folder + ".part")); // the unpack folder is moved into place, not left behind

        // the next start finds the model where the last one left it
        Assert.Equal(VoiceModelState.Ready, new VoiceModelStore(dir).State);
    }

    [Fact]
    public async Task ProgressReachesHundred()
    {
        var bytes = Archive(modelBytes: 256 * 1024);
        var gate = new GatedStream(bytes, bytes.Length / 2);
        var store = new VoiceModelStore(dir, _ => Task.FromResult<(Stream, long?)>((gate, bytes.Length)));
        var download = store.DownloadAsync(CancellationToken.None);
        Assert.True(gate.Paused.Wait(TimeSpan.FromSeconds(10)), "the download reached the middle of the archive");
        Assert.Equal(VoiceModelState.Downloading, store.State);
        Assert.InRange(store.Progress, 1, 99); // halfway, not 0 and not done
        gate.Release();
        await download;
        Assert.Equal(100, store.Progress);
        Assert.Equal(VoiceModelState.Ready, store.State);
    }

    [Fact]
    public async Task ABrokenArchiveEndsInErrorAndLeavesNoFolder()
    {
        var broken = Archive();
        Array.Resize(ref broken, broken.Length / 2); // the connection dropped halfway
        var store = new VoiceModelStore(dir, Source(broken));
        await store.DownloadAsync(CancellationToken.None);
        Assert.Equal(VoiceModelState.Error, store.State);
        Assert.False(string.IsNullOrWhiteSpace(store.Error));
        Assert.False(store.IsReady);
        Assert.False(Directory.Exists(store.Folder));
        Assert.False(Directory.Exists(store.Folder + ".part"));

        // an archive that unpacks but lacks a model file is not ready either
        var partial = new VoiceModelStore(Path.Combine(dir, "b"), Source(Archive(complete: false)));
        await partial.DownloadAsync(CancellationToken.None);
        Assert.Equal(VoiceModelState.Error, partial.State);
        Assert.False(Directory.Exists(partial.Folder));

        // after an error the button can try again
        var retry = new VoiceModelStore(Path.Combine(dir, "b"), Source(Archive()));
        await retry.DownloadAsync(CancellationToken.None);
        Assert.Equal(VoiceModelState.Ready, retry.State);
    }

    [Fact]
    public async Task RemoveDeletesTheFolder()
    {
        var store = new VoiceModelStore(dir, Source(Archive()));
        await store.DownloadAsync(CancellationToken.None);
        Assert.True(store.IsReady);
        store.Remove();
        Assert.Equal(VoiceModelState.Missing, store.State);
        Assert.False(Directory.Exists(store.Folder));
    }

    [Fact]
    public async Task RemovalInterruptsAStalledBodyAndAllowsRetry()
    {
        var bytes = Archive();
        var stalled = new GatedStream(bytes, 0);
        var attempts = 0;
        var store = new VoiceModelStore(dir, _ => Task.FromResult<(Stream, long?)>(
            (++attempts == 1 ? stalled : new MemoryStream(bytes), bytes.Length)));
        var first = store.DownloadAsync(CancellationToken.None);
        try
        {
            Assert.True(stalled.Paused.Wait(TimeSpan.FromSeconds(5)));
            store.Remove();
            var retry = store.DownloadAsync(CancellationToken.None);
            await Task.WhenAll(first, retry).WaitAsync(TimeSpan.FromSeconds(2));
            Assert.True(store.IsReady);
        }
        finally { stalled.Release(); await first; }
    }

    [Fact]
    public async Task ASecondDownloadWhileRunningDoesNothing()
    {
        var bytes = Archive(modelBytes: 256 * 1024);
        var gate = new GatedStream(bytes, bytes.Length / 2);
        var calls = 0;
        var store = new VoiceModelStore(dir, _ =>
        {
            Interlocked.Increment(ref calls);
            return Task.FromResult<(Stream, long?)>((gate, bytes.Length));
        });
        var first = store.DownloadAsync(CancellationToken.None);
        Assert.True(gate.Paused.Wait(TimeSpan.FromSeconds(10)));
        var second = store.DownloadAsync(CancellationToken.None);
        Assert.True(second.IsCompleted); // returns at once
        Assert.Equal(VoiceModelState.Downloading, store.State);
        gate.Release();
        await first;
        Assert.Equal(1, calls);
        Assert.Equal(VoiceModelState.Ready, store.State);
    }

    [Fact]
    public async Task AnArchiveEntryOutsideTheFolderIsRefused()
    {
        using var buffer = new MemoryStream();
        using (var bz = new BZip2OutputStream(buffer) { IsStreamOwner = false })
        using (var tar = new TarOutputStream(bz, Encoding.UTF8) { IsStreamOwner = false })
        {
            var entry = TarEntry.CreateTarEntry("../../escaped.txt");
            entry.Size = 1;
            tar.PutNextEntry(entry);
            tar.Write([1], 0, 1);
            tar.CloseEntry();
        }
        var store = new VoiceModelStore(dir, Source(buffer.ToArray()));
        await store.DownloadAsync(CancellationToken.None);
        Assert.Equal(VoiceModelState.Error, store.State);
        Assert.Contains("outside", store.Error);
        Assert.False(File.Exists(Path.Combine(dir, "escaped.txt"))); // where ../../ from the unpack folder points
        Assert.False(Directory.Exists(store.Folder + ".part"));
    }

    // Serves the bytes up to `pauseAt`, then waits until the test releases it: the test can look at the store mid-download.
    private sealed class GatedStream(byte[] bytes, int pauseAt) : Stream
    {
        private int position;
        private readonly ManualResetEventSlim released = new(false);
        public readonly ManualResetEventSlim Paused = new(false);
        public void Release() => released.Set();
        protected override void Dispose(bool disposing) { if (disposing) Release(); base.Dispose(disposing); }

        public override int Read(byte[] buffer, int offset, int count)
        {
            if (position >= pauseAt && !released.IsSet)
            {
                Paused.Set();
                released.Wait(TimeSpan.FromSeconds(30));
            }
            var limit = released.IsSet ? bytes.Length : pauseAt;
            var n = Math.Min(count, limit - position);
            if (n <= 0) return 0;
            Array.Copy(bytes, position, buffer, offset, n);
            position += n;
            return n;
        }

        public override bool CanRead => true;
        public override bool CanSeek => false;
        public override bool CanWrite => false;
        public override long Length => bytes.Length;
        public override long Position { get => position; set => throw new NotSupportedException(); }
        public override void Flush() { }
        public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
        public override void SetLength(long value) => throw new NotSupportedException();
        public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();
    }
}
