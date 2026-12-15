## Recipe: new-monitor

**Trigger:** the user asks for a new data source sampled on the computer (a sensor, an app's state, an AI tool's
sessions or quotas, a local service) that widgets read.

### Checklist
- [ ] File `agent/PhoneBox.Agent/<Thing>Monitor.cs`. Use a partial per provider if it grows
      (`QuotaMonitor.Grok.cs`), and a platform split if needed (`Unix/` or `.Linux.cs`/`.Windows.cs`).
- [ ] `public sealed class <Thing>Monitor(…) : BackgroundService`, with a `volatile` snapshot field and a `Snapshot()`.
- [ ] **Wanted condition** (ADR-0007): sample only while a widget for it is on an enabled page and/or a phone asked
      recently. Expensive sources must not run in the background otherwise.
- [ ] External processes: `ProcessStartInfo.ArgumentList`, `UseShellExecute = false`, a timeout, and kill on cancel
      (see `ToolProcess.cs`).
- [ ] Parse output in a pure `internal static` method, so tests can feed captured text.
- [ ] Register with `AddMonitor<<Thing>Monitor>(builder.Services);` in `Program.cs`.
- [ ] Expose it through a route (see `new-endpoint.md`) or a field in `State()` / `/api/stream`, carrying only what
      the panel shows.
- [ ] Setting to enable it, if it touches another app or the network: off by default (see `new-setting.md`).
- [ ] Tests: the parser with captured output. Snapshot reset when the target changes. The wanted logic, with
      `ManualTime` if timed.

### Template (real, `PingMonitor.cs` + `Program.cs`)

```csharp
public sealed class PingMonitor(ConfigStore? config = null) : BackgroundService
{
    internal const string DefaultHost = "1.1.1.1";
    private readonly Queue<double?> _samples = new();
    private volatile PingSnapshot? _snap;
    private string? _host;

    public PingSnapshot? Snapshot()
    {
        var snapshot = _snap;
        return snapshot is not null && snapshot.Host == CurrentHost() ? snapshot : null;
    }

    private string? CurrentHost() => config is null ? DefaultHost : config.Get().Ping.Host;

    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        using var ping = new Ping();
        while (!ct.IsCancellationRequested)
        {
            var host = CurrentHost();
            if (host != _host)
            {
                // a new target (or none): the average and the loss must not mix two hosts
                _host = host;
                _samples.Clear();
                _snap = null;
            }
            if (!string.IsNullOrEmpty(host)) Sample(await PingOnce(ping, host), host);
            await Task.Delay(5000, ct);
        }
    }

    private static async Task<double?> PingOnce(Ping ping, string host)
    {
        try
        {
            var r = await ping.SendPingAsync(host, 2000);
            return r.Status == IPStatus.Success ? r.RoundtripTime : null;
        }
        catch { return null; }
    }
}

// Program.cs
AddMonitor<PingMonitor>(builder.Services);
```
