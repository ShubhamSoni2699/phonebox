using System.Text.Json;

namespace PhoneBox.Agent;

/// <summary>
/// What this computer knows about the phone's microphone privacy switch. The phone reports its state; this computer can
/// ask the phone to turn privacy on (never off: only a tap on the phone turns it off). While privacy is on, nothing on
/// this computer starts or keeps a microphone stream from the phone.
/// </summary>
public sealed class MicPrivacyState(PushStore push, TimeProvider clock)
{
    private readonly object _lock = new();
    private bool _on;
    private long _reportedAt;

    /// <summary>The last report from the phone; true from <see cref="RequestOn"/> until the next report.</summary>
    public bool On { get { lock (_lock) return _on; } }

    /// <summary>Unix ms of the last report from the phone; 0 when there was none.</summary>
    public long ReportedAt { get { lock (_lock) return _reportedAt; } }

    /// <summary>Raised with the new value, and only when <see cref="On"/> changes.</summary>
    public event Action<bool>? Changed;

    public void Report(bool on)
    {
        bool changed;
        lock (_lock)
        {
            _reportedAt = clock.GetUtcNow().ToUnixTimeMilliseconds();
            changed = _on != on;
            _on = on;
        }
        if (changed) Changed?.Invoke(on);
    }

    /// <summary>Turns privacy on here at once and asks the phone to do the same. Returns the id of the request.</summary>
    public string RequestOn()
    {
        var id = Guid.NewGuid().ToString("D");
        bool changed;
        lock (_lock) { changed = !_on; _on = true; }
        if (changed) Changed?.Invoke(true);
        push.Emit("mic-privacy", JsonSerializer.SerializeToElement(new { value = "on", request = id }));
        return id;
    }
}
