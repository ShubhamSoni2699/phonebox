# Canonical patterns

> Every template below is copied, or trimmed with `…`, from a file in this repo (as of 2026-12-04). When the source
> file changes shape, update the pattern and add a `learning/improvements.md` entry.

---

## P1 — Phone route gated by a widget on an enabled page

**One line:** a phone-reachable read or action is answered only while a widget that needs it sits on an enabled page.
**Source:** `agent/PhoneBox.Agent/Program.cs` (Stocks, Docker).

```csharp
// Quotes for the Stocks widget: the watchlist comes from Config.Stocks.
app.MapGet("/api/stocks", (StockService stocks, ConfigStore cfg) =>
{
    if (!cfg.Get().Widgets(enabledPagesOnly: true).Any(w => w.Type == "stocks")) return Results.NotFound();
    var (quotes, updated, error) = stocks.Snapshot();
    return Results.Json(new { quotes, updated, error });
});

// Docker / Podman containers (Docker widget); start / stop / restart only if a widget allows it.
app.MapPost("/api/docker/{id}/{action}", async (string id, string action, DockerMonitor docker) =>
    await docker.ActAsync(id, action) is { } error ? Results.BadRequest(new { error }) : Results.Ok(new { ok = true }));
```

**Use when:** adding any route the panel calls. Control actions must also check a per-widget option
(`w.Bool("control") == true`, `allowKill`) inside the service, off by default.
**Don't use for:** settings-page helpers. Those stay local: give them a path outside every allow-listed prefix
(see `/api/obs-test`) and say "local only" in a comment.
**Contracts:** architecture §3 (no request-supplied commands), security §1/§4 A01. Add the path to
`Lan.AllowedOverLan` only with an evidence entry.

---

## P2 — Errors as values, mapped to HTTP at the route

**One line:** services return `string?` / `(int Status, string? Error)`. Routes map them to `{ error }` + status.
**Source:** `Program.cs` (dictation, console, notes).

```csharp
app.MapPost("/api/dictate", async (string? widget, string? text, HttpRequest req, Dictation dictation, CancellationToken ct) =>
{
    var (status, error) = await dictation.TypeAsync(req.Headers["X-PhoneBox-Device"].ToString(), widget, text, ct);
    return error is null ? Results.Ok(new { ok = true }) : Results.Json(new { error }, statusCode: status);
});

    return r.Status switch
    {
        200 => Results.Ok(new { version = r.Version }),
        404 => Results.NotFound(new { error = r.Error }),
        409 => Results.Json(new { error = r.Error }, statusCode: StatusCodes.Status409Conflict),
        _ => Results.BadRequest(new { error = r.Error }),
    };
```

**Use when:** any route with a user-visible failure. **Don't use for:** project sources (they use
`ProjectFailure(state, message)`, see P6) or startup failures (`LogCritical` + tray message).
**Contracts:** code-style §4. Error text must be safe for the phone (P12).

---

## P3 — Rethrow cancellation, turn everything else into a fixed message

**Source:** `Program.cs` radio directory; same shape in `PUT /api/settings` (Steam resolve).

```csharp
app.MapGet("/api/controls/radio-directory/countries", async (CancellationToken ct) =>
{
    try { return Results.Json(new { countries = await RadioBrowserDirectory.GetCountriesAsync(ct) }); }
    catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
    catch (Exception ex) { return Results.Json(new { ok = false, error = ex is RadioDirectoryUnavailableException ? ex.Message : "Radio directory is temporarily unavailable." }, statusCode: StatusCodes.Status502BadGateway); }
});
```

**Use when:** a route awaits the network or a process. **Don't use for:** samplers in a loop (they `catch { return null; }`).

---

## P4 — A setting: model default + `Normalize` + three default files + settings page

**Source:** `Config.cs` (`DisplayConfig.WeekStart`, `ConfigStore.Normalize`), `config.default*.json`, `settings.html`.

```csharp
public sealed class DisplayConfig
{
    …
    public string WeekStart { get; set; } = "monday";
}
// ConfigStore.Normalize: whitelist enums, clamp numbers, cap lists
c.Display.WeekStart = c.Display.WeekStart is "auto" or "sunday" ? c.Display.WeekStart : "monday";
c.Display.IdleReturnSec = Math.Clamp(c.Display.IdleReturnSec, 0, 3600);
c.Stocks = (c.Stocks ?? []).Select(StockService.NormalizeCode).OfType<string>().Distinct(StringComparer.Ordinal).Take(20).ToList();
```

```json
"display": { "showSeconds": true, "weekStart": "monday", "idleReturnSec": 90, … }
```

```html
<select id="weekStart" data-bind="display.weekStart"><option value="monday" data-i18n="s.display.weekStart.monday">Monday</option>…</select>
```

**Use when:** any new option. The same key goes in all three `config.default.json`, `.linux.json` and `.macos.json`.
Then decide whether the phone needs it: if not, keep it out of `ToPublic()`. If yes, add it explicitly there.
**Don't use for:** per-widget options. Those go in `widgets.json` `options[]` and are read with `w.Str("key")` /
`w.Bool("key")`.
**Contracts:** anti-drift #14 (migrate, don't rename), testing §2.

---

## P5 — Write-only secret in settings

**Source:** `Projects/ProjectsConfig.cs` + `Program.cs` `GET/PUT /api/settings`.

```csharp
/// <summary>The settings page's copy: each key is replaced by whether one is saved and its last four characters.</summary>
internal static void Redact(JsonObject settings)
{
    if (settings["projects"] is not JsonObject projects) return;
    foreach (var name in JsonNames)
    {
        if (projects[name] is not JsonObject c) continue;
        var key = c["key"] is JsonValue v && v.TryGetValue<string>(out var k) && k.Length > 0 ? k : null;
        c.Remove("key");
        c["keySet"] = key is not null;
        c["keyHint"] = key is null ? null : "…" + (key.Length > 4 ? key[^4..] : "");
    }
}

/// <summary>A save that leaves a key out (the page never has it) keeps the stored one while the address is unchanged,
/// so a key is never carried to a new address; "" clears it. True when a key was put back.</summary>
internal static bool KeepKeys(AgentConfig? proposed, ProjectsConfig stored) { … }

// Program.cs, PUT /api/settings
if (PhoneBox.Agent.Projects.ProjectsConfig.KeepKeys(proposed, cfg.Get().Projects))
    body = JsonSerializer.Serialize(proposed, ConfigStore.WriteOpts);
```

**Use when:** any new credential. Pair a `Redact` in `GET /api/settings` with a `Keep*` in `PUT`, and never carry a key
to a changed address. **Don't use for:** non-secret options.
**Contracts:** security §2, anti-drift #3.

---

## P6 — Project source: `ProjectReader` subclass

**Source:** `Projects/Cadence.cs` (trimmed), registered in `Program.cs`.

```csharp
public sealed record TodayView(int Done, int Total, bool CheckinDone, int Streak);

public sealed class CadenceReader(TimeProvider time, HttpMessageHandler? handler = null)
    : ProjectReader(time, "cadence", "Cadence", ["cd-top3", "cd-today", "cd-week", "cd-plate", "cd-goals", "cd-scorecard"], [], handler)
{
    protected override ProjectConnection Settings(AgentConfig cfg) => cfg.Projects.Cadence;
    public override TimeSpan Interval(DateTimeOffset now) => TimeSpan.FromMinutes(1);
    protected override void ConnectionChanged() { _rpc = null; _extras = null; }

    protected override async Task<object> ReadViewAsync(AgentConfig cfg, CancellationToken ct)
    {
        var rpc = _rpc ??= new(Client);
        var today = await DataAsync(rpc, "get_today", null, ct);
        …
        return new CadenceView(top, new(plan.Count("done"), plan.Count("total"), _extras.CheckedIn, _extras.Streak), …);
    }

    protected override async Task<ProjectTest> ProbeAsync(ProjectClient client, CancellationToken ct)
    {
        (await DataAsync(new McpReadClient(client), "get_today", null, ct)).Text("date");
        return new(true, "Connected to Cadence.");
    }
}

// Program.cs
builder.Services.AddSingleton<IProjectReader, CadenceReader>();
```

REST sources pass their route list in the 5th constructor argument (e.g. `"/stocks/analytics"`, `"/projects/{key}/initiatives"`).
Parse with `ProjectJson` helpers (`Text`, `Rows`, `OptionalNumber`, `Short`) so a missing field throws and becomes
`unreadable`, not a guessed value.
**Use when:** a new read-only external service for a project page. **Don't use for:** anything that writes, or
upstream integrations (those are monitors, P7).
**Contracts:** ADR-0009, anti-drift #8, testing §2/§3.

---

## P7 — Background monitor (`BackgroundService` + `AddMonitor`)

**Source:** `PingMonitor.cs`, `Program.cs`.

```csharp
public sealed class PingMonitor(ConfigStore? config = null) : BackgroundService
{
    private readonly Queue<double?> _samples = new();
    private volatile PingSnapshot? _snap;

    public PingSnapshot? Snapshot() { … }

    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        using var ping = new Ping();
        while (!ct.IsCancellationRequested)
        {
            var host = CurrentHost();
            if (host != _host)
            {
                // a new target (or none): the average and the loss must not mix two hosts
                _host = host; _samples.Clear(); _snap = null;
            }
            if (!string.IsNullOrEmpty(host)) Sample(await PingOnce(ping, host), host);
            await Task.Delay(5000, ct);
        }
    }
}

static void AddMonitor<T>(IServiceCollection s) where T : class, IHostedService
{
    s.AddSingleton<T>();
    s.AddHostedService(sp => sp.GetRequiredService<T>());
}
AddMonitor<PingMonitor>(builder.Services);
```

**Use when:** a source is sampled over time and read through `Snapshot()`. Add a "wanted" check (ADR-0007) for
anything expensive. **Don't use for:** request-scoped work, or project pages (P6, driven by `ProjectsHub`).

---

## P8 — Panel widget in the registry, built with `h()`

**Source:** `www/registry.js`, `www/main.js`, `www/widgets/basic.js` (`W.countdown`), `widgets/projects-kit.js`,
`widgets/proj-cadence.js`.

```js
// registry.js
// The widget registry: W[type] = { needs: [data kinds], bare?, create(box, ctx) -> { update(kind), destroy() } }.
export const W = {};

// main.js
export function h(tag, cls, ...kids) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  for (const k of kids.flat(3)) if (k != null && k !== false) e.append(k.nodeType ? k : String(k));
  return e;
}

// basic.js
W.countdown = {
  needs: ['tick'],
  create(box, { o }) {
    const big = h('div', 'cd-v'), sub = h('div', 'cd-s');
    box.append(h('div', 'cd-l', o.label || tp('Countdown')), big, sub);
    if (Number.isNaN(target)) { big.textContent = '—'; sub.textContent = t('w.setDateFormat'); return {}; }
    return { update() { … } };
  },
};

// proj-cadence.js: project widgets go through projectWidget(proj, source, title, glyph, render)
import { h, tp, tpv } from '../main.js';
import { W } from '../registry.js';
import { bars, chip, dot, lineList, meter, pct, projectWidget, ring, row, shortDay } from './projects-kit.js';

const widget = (title, glyph, render) => projectWidget('cadence', 'cadence', title, glyph, render);
W['cd-today'] = widget('Today', 'sun', (v) => {
  const today = v.today;
  if (!today.total && !today.streak && !today.checkinDone) return null;   // null → the kit's "Nothing to show"
  return h('div', 'project-progress', ring(today.done, today.total), …);
});
```

**Use when:** any panel widget. Text goes through `tp()`/`tpv()`/`t()`. Values go in as text nodes via `h()`.
**Don't use for:** sandboxed custom HTML widgets (`widgets/web.js`, their own messaging API).
**Contracts:** anti-drift #5, #9. A Studio look goes in `studio.css`.

---

## P9 — Calling the agent from the panel: `api()` with a hard deadline, `bridge` with its key

**Source:** `www/main.js`.

```js
export async function api(path, method = 'GET', timeout = 2500) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeout);
  const deadline = new Promise((_, fail) => setTimeout(() => fail(new Error('timeout')), timeout));
  try {
    const work = (async () => {
      const r = await fetch(API + path, { method, signal: ctl.signal, cache: 'no-store', headers: { ...PANEL_HEADERS, 'X-PhoneBox-Timeout': String(timeout) } });
      if (!r.ok) throw Object.assign(new Error('HTTP ' + r.status), { status: r.status });
      const ct = r.headers.get('content-type') || '';
      return ct.includes('json') ? await r.json() : await r.text();
    })();
    work.catch(() => {}); // whichever side loses the race must not surface as an unhandled rejection
    return await Promise.race([work, deadline]);
  } finally { clearTimeout(t); }
}

export const bridge = typeof Android === 'undefined' ? null : Object.fromEntries(BRIDGE.filter((m) => typeof Android[m] === 'function')
  .map((m) => [m, (...args) => Android[m](window.__phoneboxKey || '', ...args)]));
export const haptic = () => { try { bridge && bridge.haptic(); } catch (_) {} };
```

**Use when:** any read from a widget. A control POST whose refusal the widget shows may call
`fetch(API + path, { method: 'POST', cache: 'no-store', headers: PANEL_HEADERS })` itself, because `api()` throws the
body's `error` away (upstream `pc.js` Home Assistant toggle, Docker, apps; fork `proj-ha.js` play key and volume
slider). Either way the request goes to `API` with `PANEL_HEADERS`. Phone POST data goes in the query string
(ADR-0005). A new native method is added to `BRIDGE` **and** to `MainActivity`'s key-checked interface.

---

## P10 — Files holding keys: owner-only, atomic

**Source:** `Config.cs` `ConfigStore.Save`.

```csharp
var tmp = path + ".tmp";
// owner-only on macOS/Linux: the file holds the Wi-Fi, webhook and Home Assistant keys
AppPaths.WriteAllTextPrivate(tmp, JsonSerializer.Serialize(cfg, WriteOpts));
if (File.Exists(path)) AppPaths.CopyPrivate(path, path + ".bak");
File.Move(tmp, path, overwrite: true);
```

**Use when:** writing anything that holds a key, a token or a login. **Don't use for:** caches of public data.

---

## P11 — Version-checked write under `IconCommit`

**Source:** `Program.cs` Note edit.

```csharp
app.MapPost("/api/widget/{pageId}/{widgetId}/note", (string pageId, string widgetId, string? text, string? version, ConfigStore cfg) =>
{
    long? expected = long.TryParse(version, out var v) ? v : null;
    // the same lock as the settings save and the icon commits, so an icon upload can't report a version that
    // already holds a Note edit it never checked
    NoteEdit.Result r;
    lock (IconCommit) r = NoteEdit.Apply(cfg, pageId, widgetId, text, expected);
    return r.Status switch { 200 => Results.Ok(new { version = r.Version }), 404 => …, 409 => …, _ => … };
});
```

**Use when:** any write that changes `config.json` outside the settings save. **Contracts:** ADR-0006.

---

## P12 — Phone-safe error text

**Source:** `Program.cs` `partial class Program`.

```csharp
/// <summary>
/// What the phone may see of a failed shortcut: an error can carry configured command text, so only the agent's own
/// fixed hint (it tells the user what to do) goes through as it is; anything else becomes a generic message.
/// </summary>
internal static string HintOrGeneric(string error) =>
    error.Contains(KeySender.AccessibilityHint, StringComparison.Ordinal)
        ? KeySender.AccessibilityHint
        : "The shortcut failed. The agent log on the computer has the details.";
```

**Use when:** an error from configured commands, URLs or keys could reach the phone. The detail goes to the log.

---

## P13 — xUnit test against fixtures with a stub handler and manual time

**Source:** `agent/PhoneBox.Agent.Tests/Projects/CadenceTests.cs`.

```csharp
public sealed class CadenceTests
{
    [Fact]
    public async Task TheTodayViewReusesItsSessionAndKeepsSevenAgendaDays()
    {
        using var stub = new StubHandler(r => { … StubHandler.Json(… Fixtures.Read("cadence", fixture) …) });
        var time = new ManualTime(new DateTimeOffset(2026, 12, 1, 5, 0, 0, TimeSpan.Zero));
        using var reader = new CadenceReader(time, stub);
        var cfg = new AgentConfig { Projects = new() { Cadence = new() { Url = "https://cadence.example/mcp", Key = "fixture" } } };
        var view = Assert.IsType<CadenceView>(await reader.ReadAsync(cfg, default));
        Assert.Equal(3, view.Today.Done);
        time.Advance(TimeSpan.FromMinutes(1));
        await reader.ReadAsync(cfg, default);
        Assert.Single(methods, m => m == "initialize");
    }

    [Fact]
    public async Task AToolOutsideTheReadListIsRefusedBeforeConnecting()
    {
        using var stub = StubHandler.Ok("{}");
        using var client = new ProjectClient("Cadence", "https://cadence.example/mcp", new Dictionary<string, string>(), [], stub);
        await Assert.ThrowsAsync<ProjectFailure>(() => new McpReadClient(client).CallAsync("unknown", null, default));
        Assert.Empty(stub.Requests);
    }
}
```

**Use when:** any reader or HTTP-calling service. Use `.example` hosts and `Key = "fixture"`.
**Don't** stub `ProjectClient` itself (testing §3).
**Service down:** point its address at a closed loopback port (`UsbLink.FreeLoopbackPort()`); a fake
`HttpListener` that calls `Response.Abort()` still answers 200 OK on Linux (lessons, 2026-12-04).

---

## P14 — Playwright test on the web demo

**Source:** `tools/ui-tests/water-intake.spec.js`, `projects.spec.js`.

```js
const { test, expect } = require('@playwright/test');
test.use({ timezoneId: 'UTC' });

async function openWidget(page) {
  await page.clock.install({ time: new Date('2026-01-01T12:00:00Z') });
  await page.addInitScript(() => {
    const config = JSON.stringify({
      display: { language: 'en' }, night: { enabled: false }, rules: [], shortcuts: [],
      pages: [{ id: 'wellness', title: 'Wellness', widgets: [{ id: 'glass', type: 'water-intake', x: 0, y: 0, w: 4, h: 3, options: { goalMl: 600 } }] }],
    });
    localStorage.setItem('cfg', config);
    localStorage.setItem('pb-demo-config', config);
    window.Android = { buzz: pattern => window.waterBuzzes.push(pattern), haptic() {} };
  });
  await page.goto('/panel/');
  return page.locator('.w-water-intake');
}
```

Project widgets loop `sample`/`empty`/`refused` × landscape (780×360)/upright (360×780) via `/panel/?sample=<mode>`.
**Use when:** any panel or settings change. Agent data comes from `tools/pages/demo.js` only.
