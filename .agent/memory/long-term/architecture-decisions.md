# Architecture decisions

> Why the architecture is the way it is. The newest entries go at the bottom; never delete one, supersede it instead.
> Most entries were **inferred on 2026-12-04 from code and git history**. The heading date is the first commit where the
> structure appears (git history starts 2026-11-07, so earlier origins are unknown). Entries ADR-0009 and ADR-0010
> come from the owner-approved design record `docs/superpowers/specs/2026-12-01-project-pages-studio-design.md`.

## 2026-11-07 — ADR-0001 Access is decided by the listener port

**Context:** The agent must serve a settings page to local browsers, a phone over USB, and optionally a phone over
Wi-Fi/Tailscale, plus webhooks from scripts. Each audience needs different rights, and any browser tab on the computer
can reach `127.0.0.1`.
**Decision:** Kestrel opens up to three listeners (`Program.cs` → `ConfigureKestrel`): plain HTTP on loopback
`:8765`, HTTPS on a free loopback port for the `adb reverse` tunnel (`UsbLink`, since 2026-11-20), and optional HTTPS
on `0.0.0.0:8766` for Wi-Fi (`Lan`). One middleware, `RequestGate` (extracted 2026-11-25), looks at
`Connection.LocalPort` and applies the rules for that listener. USB and Wi-Fi share one path allow-list
(`Lan.AllowedOverLan`).
**Alternatives rejected:** Exposing one HTTP port on the LAN with a password (the settings page could then add a
command widget, which is remote code execution). A cloud relay (no servers of PhoneBox's own). Using the plain `adb reverse`
to `:8765` (any app on the phone could reach the tunnel. Hence its own TLS port and the app's USB key).
**Consequences:** Adding a route is cheap, but it becomes phone-reachable the moment it falls under an allow-listed
prefix (ISSUE-003). Tests must use real ports (`TestPorts`) to prove gating. Never put a proxy in front of `:8765`
(SECURITY.md).

## 2026-11-07 — ADR-0002 The phone sends ids, the computer keeps commands and secrets

**Context:** The phone is the less trusted end: it can be lost, run other apps, or be on a shared network.
**Decision:** Shortcuts, command widgets, apps, calendars, cameras, feeds and MQTT topics are defined on the computer.
The phone asks for an action **by id** (`/api/run/{id}`, `/api/apps/open?id=`, `/api/mqtt/action/{id}`), and the agent
looks it up in `AgentConfig`. What the phone receives is the projection `AgentConfig.ToPublic()`. Phone-originated writes
are narrow: Note text and Discord favourites, version-checked. The reviewed text exceptions are Claude Code's
`replyOnStop` and `typedAnswers`, both off by default and sent through the approval path.
**Alternatives rejected:** Sending command lines or URLs from the panel (a compromised phone could run anything).
**Consequences:** Every new control feature needs a config model, an id lookup and a per-widget gate
(`Widgets(enabledPagesOnly: true)`). `ToPublic()` is a security boundary and must be reviewed on every change.

## 2026-11-07 — ADR-0003 All routes in one top-level `Program.cs`

**Context:** An ASP.NET Core minimal-API app with ~150 endpoints and ~40 singleton services/monitors.
**Decision:** Routes are declared inline as `app.MapGet/MapPost/...` lambdas in top-level statements, grouped by
banner comments. DI registration sits at the top (`AddMonitor<T>` = singleton + hosted service). Helpers that need
unit tests live in `public partial class Program` as `internal static` methods (`LanPortCollidesWithLocal`,
`RunShortcutForPhone`, `HintOrGeneric`, `ClaimPairingAsync`). `InternalsVisibleTo` exposes them to the tests.
**Alternatives rejected:** Controllers or route-group files per feature. These weren't adopted, and the reason isn't
recorded. A plausible one is easier review of "what is exposed" in one file.
**Consequences:** One place to audit the API surface. The file is 1,600+ lines and a merge-conflict hotspot with
upstream (ISSUE-002, ISSUE-009). New logic belongs in a service/static class, and only the route plumbing goes in `Program.cs`.

## 2026-11-07 — ADR-0004 Build-less ES-module panel, embedded into the agent

**Context:** The panel runs in the phone's system WebView, from Chromium 83 (Android 5–6 phones) upward, and also as
the live preview inside the desktop layout editor.
**Decision:** Plain ES modules with no bundler or transpiler (`main.js`, `registry.js`, `widgets/*.js`). The same
files are embedded into the agent at build time (`EmbeddedResource Include="..\..\android\...\www\*.*"`) and served
at `/panel/`. `compat.js` (2026-11-16) fills newer DOM APIs. Syntax that can't be polyfilled is banned and
checked by `syntax-level.spec.js`. `index.html` shows an update notice from a plain script for very old WebViews.
**Alternatives rejected:** A bundler/transpiler (a build step for every contributor, and a second copy to keep in sync).
**Consequences:** There's no `??=`/`||=`, no private methods and no class static blocks. Container query units scale
only from Chrome 105. The web demo (`tools/pages`) and the Playwright tests run the real files.

## 2026-11-07 — ADR-0005 Phone POST data travels in the query string

**Context:** The Android WebView interception (`AgentLink`) can't see request bodies, so the transport forwards POSTs
without one.
**Decision:** Every phone write passes its data as query parameters (`/api/dictate?text=`,
`/api/widget/{p}/{w}/note?text=&version=`, `/api/run/{id}?value=`). Kestrel's `MaxRequestLineSize` is raised to 16 KB.
Request URLs are not logged.
**Alternatives rejected:** A JSON body through a native bridge call (it would bypass the gate's single path).
**Consequences:** Phone-originated payloads are small by construction. Bodies are accepted only from the local
settings page and from webhooks.

## 2026-11-18 — ADR-0006 Settings version = the file's mtime, guarded by one lock

**Context:** The settings page, the phone (Note edits), icon uploads and hand edits can all change `config.json`.
**Decision:** `ConfigStore.Version` is the config file's last-write ticks. Writers send the version they loaded
(`X-Config-Version`, or `?version=` from the phone) and get 409 `ConfigStore.Conflict` if it moved. Writes that bump
the version are serialised by `Program.IconCommit`. Saves go to `tmp`, then `.bak`, then `File.Move`, owner-only.
**Alternatives rejected:** A counter inside the JSON (hand edits wouldn't bump it).
**Consequences:** Every new writer must take `IconCommit` and check the version. `ConfigStore.Advance` keeps the mtime
monotonic on coarse filesystems.

## 2026-11-07 — ADR-0007 Sample only what is on screen

**Context:** The agent runs all day on laptops. Many sources are expensive (process lists, command widgets) or
rate-limited (project APIs, Steam).
**Decision:** Sources are read on demand. Process lists and command widgets run only while a phone looks at them. A
media widget asks for fresh media through `/api/media`. Project sources are read only while a widget for them is on an
enabled page **and** a phone asked in the last 90 s (`ProjectsHub.Wanted`).
**Alternatives rejected:** Constant background polling (battery, rate limits, privacy).
**Consequences:** A new monitor must have a "wanted" condition. Snapshots may be stale, and the UI shows their time.

## 2026-11-07 — ADR-0008 Two target frameworks, platform code split by folder

**Context:** One agent for Windows (tray, WinRT media, Core Audio, NAudio) and Linux/macOS (no WinForms, invariant
globalisation).
**Decision:** `net10.0-windows10.0.19041.0` (built only on Windows) and `net10.0`. The csproj removes `Unix/**` from
the Windows build, and `Tray.cs`, `JobObject.cs`, `AudioControl.cs`, `MediaMonitor.cs` plus `TrayStrings*.resx` from
the portable build. Runtime branches use `#if WINDOWS` / `OperatingSystem.IsMacOS()`.
**Alternatives rejected:** Separate projects per OS.
**Consequences:** Tests target `net10.0` only, so Windows-only code is exercised only on Windows CI legs. Duplicate
type names in `Unix/` (`AudioControl`, `MediaMonitor`, `Tray`) are deliberate.

## 2026-12-01 — ADR-0009 Project pages as native read-only sources, polled

**Context:** The fork's owner wants a daily glance at their own services (Track-IT, AI dev platform, Cadence, It's a
Plan, Home Assistant extras, Export Invoice) on the phone.
**Decision:** Native agent sources and purpose-built widgets (`Projects/`, `widgets/proj-*.js`). Each reader derives
from `ProjectReader` and uses `ProjectClient`: GET only (Cadence: MCP `initialize` plus four read tools), a fixed
route list, no redirects, HTTPS or loopback HTTP, 20 s timeout, 4 MB cap, ETag, backoff on errors and on 429. Keys are
write-only in settings and never reach `ToPublic()`. The panel **polls** `GET /api/projects/{id}` and returns
`{ id, state, at, note, keyEnds, data }`, rather than using a new stream event (simpler, same behaviour). The AI dev
platform's full dashboard token is accepted, used on two GET routes only.
**Alternatives rejected:** A bridge script plus pushed-value tiles (one number per tile, no lists). Each app's own web
page in a web widget (six looks, tiny text, keys in the phone's browser).
**Consequences:** Actions are reserved for a later design (`POST /api/projects/{id}/actions/{name}`, a per-widget
Allow actions option, a confirm sheet, separate write keys). Its prefix is already Wi-Fi-allow-listed (ISSUE-003).
API changes surface as `unreadable`, never as a guessed number. Fixtures carry the contract (ISSUE-006).
Time zone and market hours are IST (ISSUE-010).

## 2026-12-01 — ADR-0010 Studio in its own stylesheet; fork changes in new files

**Context:** Upstream `ersinkoc/phonebox` moves fast, and the fork must keep merging it (the spec says weekly).
**Decision:** The Studio theme lives entirely in `www/studio.css`, keyed on `body[data-theme="studio"]` plus `st-*`
component classes. Upstream `style.css` isn't edited. Instrument Sans is bundled with its OFL licence. Fork features
go into new files (`Projects/`, `proj-*.js`, `projects-kit.js`, `locale-zz-projects.js`), and shared files get small
appended edits (DI lines, a `projects` config section, a widgets.json category, templates, `WIDGET_ICONS`, demo
mocks, README count). On 2026-12-03 the owner chose variant **B "Ledger"** for the Studio declutter, folded into
`studio.css` on branch `studio-ledger` (commit 32515d9, not yet merged to `main`).
**Alternatives rejected:** Restyling `style.css` in place (a merge conflict on every upstream style change).
**Consequences:** Studio rules must win by specificity or order, not by editing upstream selectors. A widget restyled for
Studio needs a rule in `studio.css` and a check in `studio.spec.js` / `studio-ledger.spec.js`.

## 2026-12-04 — ADR-0011 A `.agent/` governance layer beside the code

**Context:** Several AI coding agents work on this fork, and the rules lived only in CONTRIBUTING, `.coderabbit.yaml`
and the design specs.
**Decision:** A version-controlled `.agent/` folder (markdown and JSON only) loaded at session start through
`CLAUDE.md`/`AGENTS.md`. See `evidence/decisions/2026-12-04-agent-governance-layer.md`.
**Alternatives rejected:** Per-tool rule files only (`.cursor/rules`, `.aider.conf.yml`), which would duplicate and drift.
**Consequences:** The contracts can drift from the rule books. When they disagree, the rule books win, and the
contract is fixed with a lessons entry.
