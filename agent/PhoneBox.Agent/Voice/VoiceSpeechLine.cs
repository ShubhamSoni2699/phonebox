namespace PhoneBox.Agent;

/// <summary>
/// One laptop-voice reply at a time: <see cref="Begin"/> cancels the reply before it (the phone has moved on to the
/// newer one) and gives the new reply its token, which also ends when its request does.
/// </summary>
public sealed class VoiceSpeechLine
{
    private readonly object gate = new();
    private CancellationTokenSource? current;

    public Turn Begin(CancellationToken requestAborted)
    {
        lock (gate)
        {
            current?.Cancel();
            current = CancellationTokenSource.CreateLinkedTokenSource(requestAborted);
            return new Turn(this, current);
        }
    }

    /// <summary>Ends the reply being made (Settings removes the model).</summary>
    public void CancelAll()
    {
        lock (gate) current?.Cancel();
    }

    public sealed class Turn(VoiceSpeechLine line, CancellationTokenSource cts) : IDisposable
    {
        public CancellationToken Token => cts.Token;

        public void Dispose()
        {
            lock (line.gate) if (line.current == cts) line.current = null;
            cts.Dispose();
        }
    }
}
