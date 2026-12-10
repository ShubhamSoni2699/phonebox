# Home server pages Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give the owner's panel a full-width modern clock, Outlook and Teams shortcuts, three Home Assistant pages (music, intercom, alerts) and two Home Server Control Center pages (resources, application health), plus a script that applies the owner's own settings on the laptop.

**Architecture:** The control center becomes a seventh read-only project source (`homeserver`) behind `ProjectClient`, shown by seven new `hs-*` project widgets. Home Assistant gets two state widgets (`ha-player`, `ha-alerts`) on the existing `/api/ha/states` read, and one new gated phone route for speaker volume. The owner's laptop settings (pages, picks, shortcuts) are not in the repo; `tools/apply-home-setup.py` writes them through the laptop agent's own settings API.

**Tech Stack:** .NET 10 minimal API + xUnit 2.9; panel ES modules (Chromium 83 floor) + Playwright 1.65; Python 3 standard library for the laptop script.

**Spec:** the owner's request of 2026-12-04, quoted below without the e-mail address, and the follow-up "update everything here i will fetch changes in the laptop". Project page conventions: `docs/superpowers/specs/2026-12-01-project-pages-studio-design.md`.

> from the home page remove stock widget make clock widget take all space ( from the removed stock widget ) make clock widget polished modern , why home assitant page not polished in home assitant i want home-server music control , home-intercom , home-server notifications and all ( you can use 3 pages for home-assitant ) also create page to show home-server control-center ( may be 2 pages one for resources and one for application health ) , update settings shortcut menu as well i want shortcut for outlook and teams (running on the [owner's Gmail] profile of the chorme , remove browser shortcut , spotify , settngs , system monitor , ( will add more shortcut in the future)

Why the current Home Assistant page looks empty: its template expects people, climate, lights and sensors. The owner's Home Assistant has none of those; it is a music, intercom and alerting hub (`~/home-music`).

## Global Constraints

- Branch `home-server-pages` off `studio-ledger`. Never commit `.agent/`, `AGENTS.md`, `CLAUDE.md`, any `config.json`, keys, or the Chrome profile's e-mail address (the script takes it as `--chrome-email`).
- The phone sends ids only (ADR-0005). A number goes in the query string (`?value=`). No request bodies from the panel.
- Studio look only in `www/studio.css` under `body[data-theme="studio"]` (ADR-0010). New code goes in new fork files; upstream files get the smallest edit that wires it in.
- Panel JS passes `syntax-level.spec.js` (Chromium 83). CSS: no `:is()`, `:where()`, `:has()`; container units and container queries only inside `@supports (container-type: size)` with a px fallback.
- DOM through `h()` / `textContent` only. Every English literal shown on screen goes through `tp()` / `tpv()` and gets a translation in all 23 languages of `locale-zz-projects.js` (`panel` for widget text, `catalog` for widget/template/option names). "Home Assistant" and "Home Server" stay untranslated, like the other product names.
- Project sources: GET-only fixed route list, HTTPS or loopback HTTP, key write-only (`Redact` / `KeepKeys`), read only while an enabled page with their widgets is on screen.
- Every new outbound host gets a `PRIVACY.md` row. Every allow-list change gets a `.agent/evidence/decisions/` file and a real-port gate test.
- Fixtures are made up: no real host names, addresses or keys (`Key = "fixture"`).
- Commits stay under ~800 changed lines and end with the `Co-Authored-By` line.

## Review Focus

1. The laptop's Home page puts the stock widget somewhere this plan can't see (beside the clock, below it, or apart; landscape and upright differ). Expected: the stock widget goes; the clock grows only into a clean rectangle no other widget overlaps, and the script says when it couldn't grow it. → Task 7 tests.
2. A settings round trip through `GET`/`PUT /api/settings` must not drop write-only secrets (Home Assistant token, Wi-Fi key, project keys). Expected: unchanged on disk. → Task 7 end-to-end test.
3. Running the script twice. Expected: the second run reports nothing to change and writes nothing. → Task 7.
4. Control center readings that are null or unknown (CPU counters warming up after socket activation, shared filesystems without totals, Docker collector missing). Expected: "—" or the empty text, never `NaN`/`undefined`. → Tasks 3 and 4 (empty fixture, `empty` sample mode).
5. Dragging the volume slider. Expected: one request when the finger lifts; a burst from a script is answered 429 without calling Home Assistant. → Task 6.

## File map

New fork files:
- `agent/PhoneBox.Agent/Projects/HomeServer.cs`: `HomeServerReader` and its view records.
- `agent/PhoneBox.Agent/HaVolumeApi.cs`: the volume route, mapped from `Program.cs` and from the gate test.
- `android/app/src/main/assets/www/widgets/proj-homeserver.js`: the seven `hs-*` widgets.
- `agent/PhoneBox.Agent.Tests/Projects/HomeServerTests.cs`, `Projects/Fixtures/homeserver/**`, `agent/PhoneBox.Agent.Tests/HaVolumeGateTests.cs`.
- `tools/ui-tests/home-pages.spec.js`: shortcut grid, intercom, speaker and alerts checks.
- `tools/apply-home-setup.py`, `tools/test-apply-home-setup.py`.

Upstream files edited (wiring only): `Program.cs` (reader registration, `HaVolumeApi.Map`), `Lan.cs` (one prefix), `HomeAssistant.cs` (widget types, alert times, control gate, volume call), `Projects/ProjectsConfig.cs`, `widgets.json`, `templates.json`, `settings.html` (one connection entry), `widgets/basic.js` (shortcut grid `hide`), `widgets/proj-ha.js`, `widgets/projects.js`, `widgets/projects-kit.js`, `studio.css`, `locale-zz-projects.js`, `tools/pages/demo.js`, `tools/ui-tests/projects.spec.js`, `README.md`, `PRIVACY.md`, `docs/PROJECTS.md`.

---

### Task 1: Studio clock that fills a wide card

**Files:**
- Modify: `android/app/src/main/assets/www/studio.css:61-87` (the `.w-clock` block)
- Test: `tools/ui-tests/home-pages.spec.js` (create)

**Interfaces:** none (CSS only; `W.clock` in `basic.js` is not edited).

The look, decided: in a wide card (container at least twice as wide as tall, which is the 12-column Home clock) the time sits on the left and fills the card's height; date and weather stack on the right behind a 1px `var(--line)` hairline; the status line runs across the top. Numerals use tabular figures and tight tracking; the colon takes `var(--accent)`; seconds are small, raised and `var(--dim)`. Narrow cards, and WebViews without container queries, keep today's stacked layout. No animation (the colon blink stays in JS).

- [ ] **Step 1: Write the failing test** `a full-width Studio clock fills its card with date and weather beside the time`: page with `clock` at `x0 y0 w12 h4` and a `stat` below it, Studio theme, 780×360. Assert `clock.height >= 0.5 * card.height`, `date.left >= clock.right`, `wx.left >= clock.right`, and the card does not overflow (`scrollWidth <= clientWidth + 1`, same for height). Second test `an upright Studio clock keeps the date under the time`: 360×780, clock `w6 h4` → `date.top >= clock.bottom`.
- [ ] **Step 2: Run it and see it fail:** `cd tools/ui-tests && npx playwright test home-pages.spec.js` → the `date.left` assertion fails.
- [ ] **Step 3: Write the CSS** in `studio.css`: an `@supports (container-type: size)` block with `@container (min-aspect-ratio: 2/1)` rules that switch `.w-clock` to two columns, size `.clock` from `cqh` (fallback stays `92px`), and style `.sec`, `.ap`, `.colon`, `.date`, `.wx` as described.
- [ ] **Step 4: Run it and see it pass,** then look at screenshots of both orientations (`page.screenshot` into the scratchpad) and adjust spacing by eye.
- [ ] **Step 5: Commit** `Studio: full-width modern clock`.

### Task 2: Shortcut grid "leave out" option

**Files:**
- Modify: `android/app/src/main/assets/www/widgets/basic.js:1133-1150` (`W.shortcuts`)
- Modify: `agent/PhoneBox.Agent/widgets.json` (the `shortcuts` entry)
- Modify: `android/app/src/main/assets/www/locale-zz-projects.js` (`catalog`)
- Test: `tools/ui-tests/home-pages.spec.js`

**Interfaces:**
- Produces: shortcut grid option `hide` (type `shortcuts`, default `[]`, label "Shortcuts to leave out"). Applied after `ids`; an id in both lists is left out. Task 7 sets it on the general grid so intercom keys don't show there, while new shortcuts still appear automatically.

- [ ] **Step 1: Failing test** `a shortcut grid leaves out hidden keys and still shows new ones`: shortcuts `a b c d`, grid `{ hide: ['c'] }` → 3 keys with labels `A B D`; reload with shortcut `e` added → 4 keys.
- [ ] **Step 2: Run, expect 4 keys instead of 3.**
- [ ] **Step 3: Implement:** filter `list` by `new Set(Array.isArray(o.hide) ? o.hide : [])`; add the option after `ids` in `widgets.json`; add the label to all 23 `catalog` sections.
- [ ] **Step 4: Run** `npx playwright test home-pages.spec.js i18n-coverage.spec.js` → pass; `python3 tools/check-release.py` → PASS.
- [ ] **Step 5: Commit** `Shortcut grid: option to leave keys out`.

### Task 3: Home Server source in the agent

**Files:**
- Create: `agent/PhoneBox.Agent/Projects/HomeServer.cs`
- Modify: `agent/PhoneBox.Agent/Projects/ProjectsConfig.cs` (`HomeServer`, `All()`, `JsonNames`)
- Modify: `agent/PhoneBox.Agent/Program.cs:145-151` (register the reader like the others)
- Create: `agent/PhoneBox.Agent.Tests/Projects/Fixtures/homeserver/{resources,storage,services,docker,backups,applications}.json` and `homeserver/empty/` (same six names); add them to `make-fixtures.py` if `FixturesTests` requires it
- Create: `agent/PhoneBox.Agent.Tests/Projects/HomeServerTests.cs`; Modify: `ProjectsConfigTests.cs`

**Interfaces:**
- Consumes: `ProjectReader(TimeProvider, string id, string title, string[] widgets, string[] routes, HttpMessageHandler?)`, overriding `Settings`, `Authorization`, `Interval`, `ReadViewAsync` as `HaExtrasReader` and `TrackItCashReader` do.
- Produces: `public sealed class HomeServerReader(TimeProvider time, HttpMessageHandler? handler = null)` with id `homeserver`, title `Home Server`, widgets `hs-vitals hs-storage hs-status hs-apps hs-services hs-containers hs-backups`, routes `/api/resources /api/storage /api/services /api/docker /api/backups /api/applications` (read one after another; the server has a small request limit), interval 30 s, header `Authorization: Basic base64("dashboard:" + key)`. `internal static HomeServerView Build(JsonElement resources, storage, services, docker, backups, applications)`.
- Produces the snapshot Task 4 renders (camelCase JSON; times in ms; every `status` is `healthy`, `warning`, `critical` or `unknown`):

```
{ at, status,
  vitals: { cpuPct, cores, load1, cpuStatus, memPct, memUsed, memTotal, swapUsed, swapTotal, memStatus,
            tempC, tempWarn, tempStatus, rxBps, txBps, netStatus, uptimeSeconds },
  storageStatus, disks: [{ mount, total, used, pct, status, shared }],
  servicesStatus, services: [{ name, status, active, result, lastRun, nextRun }],
  containersStatus, running, stopped, unhealthy, containers: [{ name, status, state, text, required }], missing: [name],
  backupsStatus, backups: [{ name, status, lastSuccess, verified, result }],
  apps: [{ name, icon, status }], problems: [{ kind, name, status }] }
```

Rules the tests pin: overall `status` is the worst of the five groups (critical > warning > unknown > healthy, as the server's `health::worst`). An app's status is its container's (`container` = container `name`), else its service's (`service_id` = service `id`), else `unknown`. `problems` lists every warning/critical vital (`resource`: CPU, Memory, Temperature, Network), disk (`storage`, the mount), service, container, missing required container (critical) and backup, critical first, then by name, at most 20. Caps: 12 disks, 40 services, 40 containers, 12 backups, 24 apps. Never copied: unit names, URLs, `allowed_origins`, descriptions, interface and sensor names, disk I/O devices, error codes, Tailscale data.

- [ ] **Step 1: Fixtures and failing tests**, following `CadenceTests`:
  - `TheSampleReadsIntoTheView`: `Vitals.CpuPct == 23.4`, `Vitals.MemPct == 61.2`, `Disks.Count == 3` and `/` at `47.5`; app `Forgejo` is `healthy` from its container, `Notes` is `warning` from its service; `Problems[0].Status == "critical"`; `At == observed_at * 1000`.
  - `UnknownGroupsAndMissingReadingsStayEmpty` (`empty/`: Docker `{"status":"unknown","reason":"docker_unavailable"}`, CPU `percent: null`, one shared filesystem): `Containers` empty, `ContainersStatus == "unknown"`, `Vitals.CpuPct == null`, the shared disk has `Shared == true` and no totals.
  - `ItSignsInAsTheDashboardUser`: the stub handler sees `Basic ZGFzaGJvYXJkOmZpeHR1cmU=`.
  - `A401IsRefusedAndA429IsLimited`: states `refused` and `limited`, from `common/error-401.json` / `error-429.json`.
  - `ARouteOutsideTheReadListIsRefusedBeforeConnecting`: `/api/security` throws; the handler saw no request.
  - `NoUnitNamesAddressesOrLinksReachThePanel`: the serialized view contains none of `.service`, `https://`, `allowed_origins`, the fixture's interface name.
  - `ProjectsConfigTests.TheHomeServerKeyIsWriteOnly`: `Redact` shows `keySet` and the last four characters; `KeepKeys` keeps the stored key when a save leaves it out.
- [ ] **Step 2: Run** `~/.dotnet/dotnet test agent/PhoneBox.Agent.Tests --nologo --filter "FullyQualifiedName~HomeServer|FullyQualifiedName~ProjectsConfig"` → compile errors (no `HomeServerReader`).
- [ ] **Step 3: Implement** `ProjectsConfig.HomeServer`, `HomeServer.cs`, the DI line.
- [ ] **Step 4: Run the same filter** → pass; then `--filter "FullyQualifiedName~Projects"` → pass.
- [ ] **Step 5: Commit** `Projects: Home Server control center source`.

### Task 4: Home Server pages in the panel

**Files:**
- Create: `android/app/src/main/assets/www/widgets/proj-homeserver.js`
- Modify: `widgets/projects.js` (import; `poll('homeserver', 30_000)`), `widgets/projects-kit.js` (accent), `agent/PhoneBox.Agent/widgets.json` (+7, category `Projects`, desc `<Name> · Home Server`), `templates.json` (+2 with `upright`), `settings.html` (`projectConnections` entry), `studio.css`, `locale-zz-projects.js`, `tools/pages/demo.js` (`PROJECT_SAMPLES.homeserver`, `PROJECT_EMPTY.homeserver` with null readings), `tools/ui-tests/projects.spec.js` (examples), `README.md` (counts), the widget icon table wherever `WIDGET_ICONS` lives.

**Interfaces:**
- Consumes: Task 3's snapshot; `projectWidget(source, proj, title, glyph, render, { emptyText })`, `lineList`, `row`, `chip`, `dot`, `meter`, `spark`, `ago` from `projects-kit.js`.
- Produces: widget types `hs-vitals` (12×3), `hs-storage` (8×3), `hs-status` (4×3), `hs-apps` (8×3), `hs-services` (4×3), `hs-containers` (4×3), `hs-backups` (4×3); templates `home-server` "Server resources" (vitals, storage, status) and `home-server-health` "App health" (apps, status, services, containers, backups); settings entry `{ key: 'homeServer', id: 'homeserver', title: 'Home Server', pages: [['home-server', 'Add Resources page'], ['home-server-health', 'Add App health page']], tailnet: ':8449' }`.

What each widget shows: `hs-vitals` four tiles (CPU, Memory, Temperature, Network) with value, sub line, meter and a sparkline of the last 30 snapshots once it has 3 (kept in the widget, not the agent), four across when wide and 2×2 when tall; `hs-storage` one capacity bar per filesystem, "Shared" for shared ones; `hs-status` the overall state as a headline and the problem rows, "All checks are healthy" when there are none; `hs-apps` a tile per application with a status dot; `hs-services`, `hs-containers`, `hs-backups` status rows (container counts on top, last successful backup with "Verified"). Missing numbers show "—". `emptyText` for every `hs-*` widget is "Nothing reported yet" (matches the spec's `/Nothing|…/`).

- [ ] **Step 1: Failing tests:** add `'home-server': ['.w-hs-vitals', '23%']` and `'home-server-health': ['.w-hs-apps', 'Forgejo']` to `examples` in `projects.spec.js`.
- [ ] **Step 2: Run** `npx playwright test projects.spec.js -g "home-server"` → fails (no template).
- [ ] **Step 3: Implement** the files above, Studio styles, translations (catalog: names, descriptions, template titles and descriptions, settings buttons; panel: every new `tp()` literal; reuse existing English keys where the words match).
- [ ] **Step 4: Run** `npx playwright test projects.spec.js studio.spec.js studio-ledger.spec.js syntax-level.spec.js i18n-coverage.spec.js panel-strings.spec.js` and `python3 tools/check-release.py` → all pass; screenshot both pages in both orientations and check them by eye.
- [ ] **Step 5: Commit** in two parts if large: `Projects: Home Server resource and health pages` and `Projects: translate the Home Server pages`.

### Task 5: Speaker and alerts widgets, three Home Assistant templates

**Files:**
- Modify: `agent/PhoneBox.Agent/HomeAssistant.cs` (record field, types, gate)
- Modify: `android/app/src/main/assets/www/widgets/proj-ha.js`, `widgets.json` (+2), `templates.json` (+3), `studio.css`, `locale-zz-projects.js`, `tools/pages/demo.js`, `tools/ui-tests/projects.spec.js`, `tools/ui-tests/home-pages.spec.js`, `README.md`
- Test: `agent/PhoneBox.Agent.Tests/HomeAssistantTests.cs`

**Interfaces:**
- Produces: `HaEntity(... , HaMediaDetails? Media = null, long? Fired = null)`; `Fired` is an automation's `last_triggered` in ms, sent only for entities of an `ha-alerts` widget (JSON `fired`, omitted when null).
- Produces: `ReadStatesAsync` serves entities of `ha-player` and `ha-alerts` widgets; media details for `ha-player` like `ha-media`.
- Produces: `private static bool ControlAllowed(AgentConfig cfg, string id, params string[] types)`; `ToggleAsync` passes `"ha", "ha-player"`. Task 6 passes `"ha-player"` only.
- Produces: widget `ha-player` "Speaker" (6×3; options `title`, `items`, `control` default false, reusing the `ha` widget's control label), `ha-alerts` "Alerts" (6×4; `title`, `items`); templates `home-music` "Home music" (player; `ha` "Music" and "Podcasts" with control; `ha` "Now" without), `home-intercom` "Intercom" (shortcut grid, 3 columns; player; `ha-alerts` titled "Recent announcements"), `home-alerts` "Home alerts" (`ha-alerts`, `hs-status`, `ha-attention`). Picks stay empty in the templates.

`ha-player` shows the speaker's name and state chip, the title (two lines at most) and artist, and the volume as a bar. With control it adds a play/pause key (the existing `POST /api/ha/toggle/{id}`), refreshes 1 s after a tap and every 10 s while on screen. `ha-alerts` lists the picked automations newest first: name, "{time} ago" or "Never", an accent dot when it fired in the last 24 hours, and "{n} in the last day" in the card meta.

- [ ] **Step 1: Failing tests** in `HomeAssistantTests` (add `media_player.speaker` with `volume_level` and `automation.backup_alert` with `last_triggered` to the fake server):
  - `AlertWidgetsCarryWhenEachAutomationLastFired`: in `ha-alerts` → `Fired == 1796380800000`; the same id in an `ha` widget only → `Fired == null`.
  - `ThePlayerCarriesWhatIsPlaying`: `ha-player` → `Media.Title`, `Media.Volume == 0.35`.
  - `APlayerWithControlMayPlayAndPause`: `ToggleAsync` on an `ha-player` item with control calls `media_player/media_play_pause`; the same item in `ha-media` is refused.
  - Playwright `home-pages.spec.js`: `the intercom page shows only its announcement keys` (grid `ids` = two of four shortcuts → 2 keys); projects.spec.js examples `'home-music': ['.w-ha-player', 'Night Drive']`, `'home-alerts': ['.w-ha-alerts', 'Backup']`, picks for `ha-player` and `ha-alerts`, and the empty/refused expectations for the two new types.
- [ ] **Step 2: Run** `~/.dotnet/dotnet test agent/PhoneBox.Agent.Tests --nologo --filter "FullyQualifiedName~HomeAssistant"` and the Playwright files → fail.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the HA filter, `projects.spec.js home-pages.spec.js syntax-level.spec.js i18n-coverage.spec.js panel-strings.spec.js`, `check-release.py` → pass; screenshots by eye.
- [ ] **Step 5: Commit** `Home Assistant: speaker, alerts and three home pages`.

### Task 6: Speaker volume from the phone (security-critical)

Listeners: the route is reachable on the local port (settings and local processes, as every route), over USB and over Wi-Fi (`Lan.AllowedOverLan` gains the exact prefix `/api/ha/volume`). What it lets the phone do: set the volume of a `media_player` that an `ha-player` widget on an enabled page lists with control on, nothing else. What leaves the machine: one `media_player/volume_set` call to the owner's Home Assistant, as `ToggleAsync` already makes. If the owner rejects this route, drop this task; Tasks 1–5 and 7 work without it (the speaker card then shows volume read-only).

**Files:**
- Modify: `agent/PhoneBox.Agent/HomeAssistant.cs` (`SetVolumeAsync`)
- Create: `agent/PhoneBox.Agent/HaVolumeApi.cs`; Modify: `Program.cs` (one `HaVolumeApi.Map(app);` beside the HA routes), `Lan.cs` (one prefix)
- Modify: `widgets/proj-ha.js` (slider), `studio.css`, `tools/pages/demo.js` (mock), `locale-zz-projects.js`
- Test: `agent/PhoneBox.Agent.Tests/HaVolumeGateTests.cs` (real gate on real loopback ports, fake Home Assistant on `TestPorts.Listen()`), `tools/ui-tests/home-pages.spec.js`
- Evidence: `.agent/evidence/decisions/2026-12-04-ha-volume-route.md`

**Interfaces:**
- Produces: `public async Task<string?> SetVolumeAsync(string id, double level)` (null on success, else the reason); `internal static class HaVolumeApi { public static void Map(IEndpointRouteBuilder app) }` mapping `POST /api/ha/volume/{id}?value=<0..1>`: 400 for a value that is missing, not a finite invariant-culture number, or outside 0–1, and for a non-`media_player` id; 429 when `ValueRateGate.Shared.TryTake("ha-volume:" + id)` is false; 403 when not allowed; 502 when Home Assistant fails; 200 `{}` otherwise. The value is rounded to two decimals.

- [ ] **Step 1: Failing tests** (`HaVolumeGateTests`, pattern `BridgeGateTests`; each test uses its own entity id so the shared rate gate can't leak between tests):
  - `APairedPhoneSetsTheVolumeOfASpeakerWithControl`: Wi-Fi and USB with their keys → 200; Home Assistant received `/api/services/media_player/volume_set {"entity_id":"media_player.speaker","volume_level":0.35}`.
  - `NoKeyOrTheWebhookKeyIsRefused` → 401, nothing sent to Home Assistant.
  - `AForeignOriginOnTheLocalPortIsRefused` → 403.
  - `ControlOffAHiddenPageOrAnotherWidgetIsRefused` (`ha-player` without control; page disabled; the speaker listed with control in an `ha` widget) → 403, nothing sent.
  - `ValuesThatAreNotZeroToOneAreRefused` (`1.5`, `-0.1`, `NaN`, `Infinity`, `abc`, empty) and `light.desk` → 400, nothing sent.
  - `BurstsAreLimited`: five calls inside a second → the fifth is 429.
  - `TheAllowListMatchesThisRouteOnly`: `Lan.AllowedOverLan("/api/ha/volume/media_player.x")` true, `"/api/ha/volumes"` false.
  - Playwright `the speaker slider sends one request when released`: drag the slider from 30% to 40% → exactly one `POST …/ha/volume/media_player.living_room?value=0.4`.
- [ ] **Step 2: Run** `--filter "FullyQualifiedName~HaVolume"` → compile error; Playwright → fails.
- [ ] **Step 3: Implement** the method, the route class, the two wiring lines, the slider (`input type=range`, 0–100 step 5, sends on `change` only, shows the new value at once, re-reads after 1 s, toasts the reason on failure).
- [ ] **Step 4: Run** `--filter "FullyQualifiedName~HaVolume|FullyQualifiedName~HomeAssistant|FullyQualifiedName~Lan|FullyQualifiedName~UsbLink|FullyQualifiedName~BridgeGate"` and `home-pages.spec.js` → pass. Write the decision file.
- [ ] **Step 5: Commit** `Home Assistant: speaker volume from the phone`.

### Task 7: Laptop apply script

**Files:**
- Create: `tools/apply-home-setup.py`, `tools/test-apply-home-setup.py`

**Interfaces:**
- Consumes: laptop agent `GET /api/settings` (returns `X-Config-Version`), `PUT /api/settings` with that header (409 on a race), `GET /api/ha/entities`; `agent/PhoneBox.Agent/templates.json` from the checkout; Chrome's `Local State` (`profile.info_cache[dir].user_name`).
- CLI: `python3 tools/apply-home-setup.py --chrome-email ADDRESS [--agent http://127.0.0.1:8765] [--local-state PATH] [--chrome CMD] [--apply]`. Dry run by default: prints each change (ids and titles, never settings values or keys). `--apply` writes once, then reads back and prints the result.
- Functions the tests call: `remove_stocks(page) -> list[dict]` (types `stocks` and `tk-*`, also inside stacks); `grow_clock(page, removed) -> list[str]` (per layout, landscape and `upright`: grow to the bounding box of the clock and the removed widgets touching it, only if that box is exactly covered by them and no other widget overlaps; returns notes); `chrome_profile(local_state, email) -> str`; `plan(cfg, templates, entities, launcher, tailnet_host) -> tuple[dict, list[str]]`.

What `plan` does, decided:
- Home page (`id == "home"`): remove stock widgets, grow the clock.
- Shortcuts: remove ids `browser`, `spotify`, `settings`, `monitor` (and a shortcut whose command is `gnome-control-center`, `gnome-system-monitor` or `spotify`); add `outlook` (📧, `#0f6cbd`) and `teams` (👥, `#5b5fc7`) as `google-chrome --profile-directory="<dir>" --app=https://outlook.office.com/mail/` and `…--app=https://teams.microsoft.com/` (Flatpak Chrome: `flatpak run com.google.Chrome …`; `--chrome` overrides); add six intercom keys `intercom-*` (dinner, come down, bedtime, wake up, door, phone call) running `curl -fsS -m 20 -H "Content-Type: application/json" -d "{\"message\":\"…\",\"language\":\"en-in\"}" https://<tailnet host>/intercom/tts`; remove dropped ids from every grid's `ids`/`hide`; report `button` widgets and Control Deck actions that pointed at a dropped id.
- Grids without `ids` get `hide` = the intercom ids.
- Pages from templates, skipped when the id exists: `home-music` (player `media_player.home_server_speaker` with control; Music: `script.music_play_normal`, `…_calm`, `…_one_hour`, `script.music_cancel_one_hour`, `script.music_stop`, `input_boolean.music_use_spotify`; Podcasts: `script.music_play_podcast`, `script.music_play_latest_podcast`, `script.music_play_podcast_one_hour`; Now: `input_select.music_mode`, `input_select.podcast_show`, `timer.music_one_hour`), `home-intercom` (grid `ids` = intercom ids; player; automations named "Home Intercom …"), `home-alerts` (automations whose name contains alert or failure), `home-server`, `home-server-health`. An entity Home Assistant doesn't list is left out and reported.
- The old `home-assistant` page is disabled, not deleted.
- `projects.homeServer.url` is set to `https://<tailnet host>:8449` when empty; the key is never touched (the owner pastes it in Settings › Projects).
- The tailnet host comes from `homeAssistant.url` when it ends in `.ts.net`, else `--tailnet-host`.

- [ ] **Step 1: Failing tests** (`python3 tools/test-apply-home-setup.py`, standard library only, exits non-zero on failure):
  - `stocks_beside_the_clock_grow_it_to_full_width` (clock 0,0,6,4 + stocks 6,0,6,4 → clock 0,0,12,4)
  - `stocks_below_the_clock_grow_it_down`
  - `stocks_apart_from_the_clock_leave_it_and_say_so`
  - `a_widget_in_the_way_leaves_the_clock_alone`
  - `the_upright_layout_grows_on_its_own`
  - `the_profile_is_found_by_email_in_any_case` / `an_unknown_email_stops_before_writing`
  - `the_second_run_changes_nothing`
  - `end_to_end_keeps_secrets` (skipped with a message when `~/.dotnet/dotnet` is missing): starts the agent from source with `--config <tmp>/config.json --port <free>` (`deviceSerial` set, auto-update off) and a fake Home Assistant on a free port; runs the script with `--apply`; then the HA token, Wi-Fi key and a project key in the file on disk are unchanged, the five pages exist, the shortcuts changed, and a second run prints "Nothing to change".
- [ ] **Step 2: Run** → fails (no script).
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → all pass.
- [ ] **Step 5: Commit** `Tools: apply the owner's home setup on the laptop`.

### Task 8: Documentation, privacy, evidence, full check, push

**Files:** `PRIVACY.md` (project table row "Home Server": resource readings, filesystem capacity, service, container and backup states, application names; Home Assistant row: speaker title, artist and volume, automation run times), `docs/PROJECTS.md` (Home Server row; Home Assistant row updated), `README.md` counts, `.agent/evidence/validations/2026-12-04-home-server-pages.md`, `.agent/memory/short-term/session.md`.

- [ ] **Step 1:** Full checks, real numbers into the validation file: `~/.dotnet/dotnet test agent/PhoneBox.Agent.Tests --nologo`; `npx playwright test projects.spec.js studio.spec.js studio-ledger.spec.js home-pages.spec.js syntax-level.spec.js i18n-coverage.spec.js panel-strings.spec.js i18n.spec.js` (in the background, output to a file; stop a stray `serve.py` on `:8781` first); `python3 tools/check-release.py`; `python3 tools/test-apply-home-setup.py`; `git diff --check`; `evaluations/code-quality.md`.
- [ ] **Step 2:** Commit `Docs: Home Server pages, privacy and project setup`.
- [ ] **Step 3:** `git push -u origin home-server-pages`.
- [ ] **Step 4:** Report the laptop steps: pull the branch, rebuild the agent and the APK, run the script dry, then with `--apply`, paste the control center key in Settings › Projects.
