# Architecture contract

> Derived from the code on 2026-12-04 (fork `studio-ledger` @ 32515d9, upstream base 0.10.3). Hard rules: the section
> "Forbidden patterns" is not advisory.

## 1. Modules and their real boundaries

```
┌──────────────────────────── Phone ────────────────────────────┐      ┌──────────────── Computer ─────────────────┐
│ android/app/src/main/assets/www   (panel: ES modules, no build)│      │ agent/PhoneBox.Agent        (.NET 10)     │
│   main.js      core, pages, navigation, api(), bridge, h()    │      │   Program.cs   all routes + DI (top-level)│
│   registry.js  W = {} widget registry                         │      │   RequestGate  who may reach what, by port│
│   widgets/*.js one module per widget family                   │      │   Lan.cs       Wi-Fi allow-list + keys    │
│   style.css / studio.css / i18n.js / locale-*.js / compat.js  │      │   UsbLink.cs   USB tunnel port + app key  │
│           │ fetch('/agent/api/...')                           │      │   Config.cs    AgentConfig, ConfigStore,  │
│           ▼                                                   │      │                Normalize, ToPublic        │
│ android/app/src/main/java/.../deskpanel   (Kotlin)            │      │   *Monitor.cs  BackgroundService samplers │
│   MainActivity  WebView host, bridge key, JS interface        │ USB  │   Projects/    ProjectsHub + readers      │
│   AgentLink     intercepts /agent/*, USB probe → Wi-Fi        │─────▶│   Unix/        Linux/macOS natives        │
│   AgentStream   SSE /api/stream                               │ TLS  │   settings.html  local settings + editor  │
│   Bridge*       clipboard/notification bridge (macOS)         │ pin  │   widgets.json / templates.json catalogue │
└───────────────────────────────────────────────────────────────┘      └───────────────────────────────────────────┘
ios/PhoneBox (Swift, XcodeGen project.yml): companion app, early; reaches the Wi-Fi listener through IosUsbBridge.
tools/: build, release, installer tests, web demo (tools/pages), Playwright UI tests (tools/ui-tests), Kotlin checks.
```

| Folder | Owns | Must not |
|---|---|---|
| `agent/PhoneBox.Agent/Program.cs` | Every HTTP route (`app.MapGet/MapPost/...`), DI registration, middleware order, `partial class Program` helpers that need tests | Hold business logic beyond argument plumbing and status mapping; logic goes in a service/static class it calls |
| `agent/PhoneBox.Agent/RequestGate.cs`, `Lan.cs`, `UsbLink.cs`, `BrowserGuard.cs` | Access control by listener port, Host/Origin/Fetch-Metadata checks, Wi-Fi and USB allow-lists | Be bypassed by a route. Gating is middleware (`app.Use(gate.InvokeAsync)` after `UseRouting`) |
| `agent/PhoneBox.Agent/Config.cs` | `AgentConfig` model, `ConfigStore` (load/save/version/normalize), `ToPublic()` projection, `Widgets(enabledPagesOnly)` | Perform I/O to other services |
| `agent/PhoneBox.Agent/*Monitor.cs`, `QuotaMonitor.*`, `SessionMonitor.*` | Background sampling (`BackgroundService`), registered with `AddMonitor<T>`, exposing `Snapshot()` | Touch HTTP request objects; they publish snapshots that routes read |
| `agent/PhoneBox.Agent/Projects/` | Fork-only project sources: `ProjectsHub` (demand + cache), `ProjectReader` subclasses, `ProjectClient` (bounded GET), `McpReadClient`, `ProjectsConfig` | Write to a project service; reach the phone except through `GET /api/projects/{id}` |
| `agent/PhoneBox.Agent/Unix/` | Linux/macOS native code (removed from the Windows TFM by the csproj) | Be referenced from Windows-only files; the reverse also holds (`Tray.cs`, `JobObject.cs`, `AudioControl.cs`, `MediaMonitor.cs` are excluded from `net10.0`) |
| `agent/PhoneBox.Agent/settings.html` | The local settings page and layout editor (single file, embedded) | Save without the `X-Config-Version` check |
| `android/.../assets/www/` | The panel UI; also embedded into the agent at build time and served at `/panel/` for the live preview | Call the agent anywhere but `API` with `PANEL_HEADERS` (`api()`, the stream, or `fetch` for a control POST that shows the agent's refusal, §3); call `window.Android` except through the keyed `bridge` wrapper |
| `android/.../java/.../deskpanel/` | Transport (USB probe, TLS pinning, Wi-Fi fallback), WebView host, native bridge, phone-side services | Let a sandboxed frame or a non-panel request reach the bridge or the agent |
| `tools/pages/demo.js` | Made-up data for the web demo and the UI tests: a mock for every agent route a widget calls | Contain real user data or keys |

Cross-cutting concerns that live in one place only: access control (RequestGate/Lan/UsbLink), secrets projection
(`ToPublic`, `*Config.Redact`), private file writes (`AppPaths.*Private`), translations (`i18n.js` + `locale-*.js`,
`TrayStrings*.resx`, Android `res/values-*/strings.xml`).

## 2. Primary data flow: a widget shows agent data

Using the Cadence "Today" project widget (`cd-today`) as the worked example:

1. **Settings.** The user saves a page with a `cd-today` widget in `settings.html`. `PUT /api/settings` (local port,
   same-origin only) → `ProjectsConfig.KeepKeys` keeps the write-only key → `ConfigStore.Save(body, expectedVersion)`
   validates and calls `Normalize`, then writes `config.json` owner-only (tmp + `.bak` + move). The version is the
   file's mtime ticks.
2. **Config to phone.** The panel loads `GET /api/config` → `AgentConfig.ToPublic(deviceId, …)`: pages, widget
   ids/types/positions, `StackWidgets.PublicOptions`. No commands, keys or source addresses.
3. **Render.** `main.js` builds the page and calls `W['cd-today'].create(box, ctx)` (registered in
   `widgets/proj-cadence.js` via `projectWidget` from `widgets/projects-kit.js`).
4. **Demand.** While the page is on screen the widget polls `api('/projects/cadence')`. The WebView fetch to
   `/agent/api/projects/cadence` is intercepted by `AgentLink.kt` and sent over the USB tunnel (TLS pinned to the
   agent's certificate, `Authorization` = the app's USB key) or the paired Wi-Fi port.
5. **Gate.** Kestrel receives it on the USB port → `RequestGate.InvokeAsync` → `UsbLink.Authorize` (key, no Origin)
   → `UsbLink.Allowed` → `Lan.AllowedOverLan("/api/projects/...")` → allowed.
6. **Route.** `app.MapGet("/api/projects/{id}", …)` → `ProjectsHub.Get(id)` marks the source **wanted** for 90 s and
   returns the last snapshot `{ id, state, at, note, keyEnds, data }` (`Cache-Control: no-store`).
7. **Read.** `ProjectsHub` (a `BackgroundService`) reads a wanted source only while one of its widgets is on an
   enabled page. `CadenceReader.ReadViewAsync` → `McpReadClient` → `ProjectClient` (GET/MCP-read only, fixed routes,
   no redirects, 20 s timeout, 4 MB cap, ETag) → a small display record (`CadenceView`). On failure the last good
   `data` stays, with a `state` like `unreachable`/`refused`/`unreadable`.
8. **Display.** The widget renders with `h()` and `tp()` (translations). Stale data is dimmed and shows its time.

Live events (`notify`, `goto`, approvals, page switches) follow a second path: `PushStore.Emit` →
`GET /api/stream` (SSE, `AgentStream.kt` on the phone), with `/api/state?ev=` polling as the fallback.

Phone-originated writes are narrow and id-based: `POST /api/run/{id}` (a shortcut by id),
`/api/widget/{page}/{widget}/note` (Note text in the query, version-checked), `/api/approvals/{id}`, the
per-widget control routes (Docker, OBS, Discord, HA toggle, MQTT action by id), each gated by its widget option.

## 3. Forbidden patterns (stack-specific)

- **No route that executes request-supplied text** (command, script, path, URL, key sequence). Look the action up
  by id in `AgentConfig` instead. (`GET /api/proxy` is the reviewed exception: `WidgetFeedProxy` is a strict
  local/USB-only HTTPS proxy for the built-in public widget feeds when the docked phone has no internet. It is on
  `UsbLink.Allowed`, not on the Wi-Fi list. Don't widen it.)
- **No new path in `Lan.AllowedOverLan` that serves settings, secrets or local-only tools.** Settings-page helpers
  (`/api/ha/entities`, `/api/obs-test`, `/api/mqtt/test`, `/api/steam/games`, `/api/settings/*`) stay local. Name a
  local-only helper so that no allow-listed prefix covers it: `/api/obs-test` sits outside `/api/obs` on purpose,
  because `StartsWithSegments("/api/obs")` is allow-listed.
- **No secret in `ToPublic()`**, and none in an anonymous object built for `/api/state`, `/api/info` or any phone route.
- **No direct `File.WriteAllText` for files holding keys.** Use `AppPaths.WriteAllTextPrivate` / `CreatePrivate` /
  `CopyPrivate`.
- **No `Process.Start` with a single argument string or `UseShellExecute = true` on request data.** (The one
  `UseShellExecute` in `Program.cs` opens the agent's own loopback URL.)
- **No background polling of a source nobody is looking at.** Monitors and project readers sample on demand (phone
  asked recently, widget on an enabled page).
- **No project write.** `ProjectClient` refuses anything outside its route list. `McpReadClient` refuses tools
  outside the read list.
- **No panel → agent call except to `API` (`/agent/api`) with `PANEL_HEADERS`**: through `api()`, or, for a control
  POST whose refusal text the widget shows, `fetch(API + …, { method: 'POST', cache: 'no-store', headers: PANEL_HEADERS })`
  as upstream's `pc.js` does (Home Assistant toggle, Docker, apps; `api()` drops the body's `error`). No
  `window.Android.*` call outside the keyed `bridge` wrapper (`main.js` `BRIDGE` list). (Corrected 2026-12-04: the
  first wording, "no call outside `api()`", contradicted about fifteen upstream callers.)
- **No request body from the phone.** The Android transport forwards no POST bodies. Phone POST data travels in the
  query string (bounded by Kestrel's 16 KB request line).
- **No newer-than-Chromium-83 syntax in `www/`** and no API above `minSdk` without a version check in Kotlin.
- **No Studio rule in `style.css`.** Studio overrides go in `studio.css`, scoped by `body[data-theme="studio"]` or `st-*` classes.
- **No Windows-only API in files compiled for `net10.0`** without a `#if WINDOWS` / `OperatingSystem.IsWindows()` guard.

## 4. Non-obvious structural choices (decision log pointers)

Full entries are in `memory/long-term/architecture-decisions.md`:

- ADR-0001 access is decided by the listener port (three listeners, one gate)
- ADR-0002 phone sends ids, the computer keeps commands and secrets (`ToPublic`)
- ADR-0003 all routes in one top-level `Program.cs` with `partial class Program` for testable helpers
- ADR-0004 panel is build-less ES modules, embedded into the agent for the live preview
- ADR-0005 phone POSTs carry data in the query string
- ADR-0006 config version = file mtime ticks; `IconCommit` lock serialises version-moving writes
- ADR-0007 demand-driven sampling
- ADR-0008 two target frameworks with `Unix/` removed on Windows
- ADR-0009 project pages as native sources and widgets, GET-only, polled not streamed (fork, 2026-12-01)
- ADR-0010 Studio in its own stylesheet; fork changes kept in new files (fork, 2026-12-01)
