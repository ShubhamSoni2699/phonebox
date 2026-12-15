# Known issues

> Honest inventory found during the 2026-12-04 exploration (fork `studio-ledger` @ 32515d9). No `TODO`, `FIXME`,
> `HACK`, `WORKAROUND`, `[Obsolete]` or `@deprecated` markers exist in the source (only binary screenshot matches),
> and no xUnit or Playwright test is skipped. Debt shows up as drift and concentration, not as markers.
> When an issue is fixed, add `**Resolved:** YYYY-MM-DD by <agent> — <commit/PR>` under it. Don't delete it.

## [ISSUE-001] Docs and review rules disagree on Android minSdk and on Kotlin tests
**Type:** tech-debt (documentation drift)
**Location:** `android/app/build.gradle.kts` (`minSdk = 21`), `CONTRIBUTING.md` (API 21), `.coderabbit.yaml`
(`minSdk is 24 (Android 7.0)`), `docs/FULL-SYSTEM-AUDIT.md` ("minimum API 28"; "testDebugUnitTest NO-SOURCE; no
Kotlin unit cases exist", which is no longer true: 4 JVM tests exist under `android/app/src/test`).
**Description:** Three different minimum API levels are documented. The automated reviewer works from 24, so it won't flag
API 22–24 calls.
**Risk:** low (Android lint `NewApi` is fatal and checks against the real minSdk 21)
**Deferred because:** `.coderabbit.yaml` and the audit are upstream files. Editing them in the fork costs merge conflicts.
**Fix approach when prioritised:** Change `.coderabbit.yaml` to "minSdk is 21 (Android 5.0)". Add a dated note to the
audit, or leave it as a historical record and say so. Better: send the fix upstream.

## [ISSUE-002] No `upstream` remote; the fork has drifted since 0.10.3
**Type:** deferred
**Location:** git config (only `origin` = `ShubhamSoni2699/phonebox`). Last upstream commit in the fork: `cbcff26`
(2026-11-30, "Scoop and winget manifests for 0.10.3").
**Description:** The design record says "merge upstream weekly", but nothing is set up to do it. The fork's Projects and
Studio work touches shared hot files: `Program.cs` (DI + route), `Config.cs` (`Projects` property),
`settings.html`, `main.js`, `widgets.json`, `templates.json`, `tools/pages/demo.js`, `README.md` counts, `PRIVACY.md`.
**Risk:** medium (each week of delay makes the merge larger; security fixes upstream arrive late)
**Deferred because:** the Projects + Studio milestone came first (2026-12-01 → 2026-12-03).
**Fix approach when prioritised:** `git remote add upstream https://github.com/ersinkoc/phonebox.git`, merge (not
rebase) into a topic branch, run the full suite, and write a retrospective. Keep fork edits to shared files minimal
(ADR-0010).

## [ISSUE-003] The Wi-Fi/USB allow-list matches by prefix, so new sub-routes are exposed silently
**Type:** fragile
**Location:** `agent/PhoneBox.Agent/Lan.cs:147-167` (`AllowedOverLan`), used by `UsbLink.Allowed`.
**Description:** One long boolean uses `StartsWithSegments` for `/api/widget`, `/api/projects`, `/api/obs`,
`/api/discord`, `/api/apps`, `/api/procs`, `/api/run`, `/api/work`, `/api/console`, `/api/photos`, `/api/docker`,
`/api/controls/command`, … Any new route under one of these prefixes becomes phone- and Wi-Fi-reachable without an
edit to `Lan.cs`, so the allow-list review never sees it. The reserved project actions route
(`POST /api/projects/{id}/actions/{name}`) would be exposed the moment it is mapped.
**Risk:** high if a local-only or write route is added under an allow-listed prefix
**Deferred because:** it's upstream code, and it works today. The local-only helpers are placed outside the prefixes
(e.g. `/api/obs-test`).
**Fix approach when prioritised:** Add a test that lists every mapped route (`EndpointDataSource`) and asserts the
exact set reachable over Wi-Fi/USB against a checked-in list, so any new exposure fails CI. Until then, every new
route's path gets checked against `AllowedOverLan` by hand (`evaluations/code-quality.md`).

## [ISSUE-004] The local port trusts every local process, and settings secrets are readable there
**Type:** fragile (accepted by design)
**Location:** `RequestGate.InvokeAsync` (local branch), `Program.cs` `GET /api/settings`.
**Description:** `127.0.0.1:8765` has no password ("only programs on this computer can reach it", SECURITY.md). Any
local process, including another OS user's on a shared machine, can read the Wi-Fi token, webhook token and HA token
from `/api/settings`. Only project keys, the MQTT password and (for non-browser fetches) the Steam key are redacted.
It can also run shortcuts. Fetch-Metadata headers are trivially forged by non-browser clients.
**Risk:** medium (single-user laptops: low; shared or multi-user machines: higher)
**Deferred because:** it's the upstream design and documented as such.
**Fix approach when prioritised:** Extend write-only redaction (P5) to `lan.token`, `lan.webhookToken` and
`homeAssistant.token`, with "show/rotate" actions instead of display. Consider a per-install local secret for the
settings page.

## [ISSUE-005] Thin automated coverage of the Android transport and WebView host
**Type:** tech-debt
**Location:** `android/app/src/main/java/.../MainActivity.kt` (1,230 lines), `AgentLink.kt` (1,251 lines).
**Description:** There are 4 JVM unit tests, plus 1 instrumented test (`TlsConnectionReuseTest`) that CI doesn't run.
`AgentStream`, `BridgeClip` and the notification filter are covered by real-Kotlin checks in `tools/kotlin-tests`. The
request interception, USB→Wi-Fi fallback and bridge key handling are mostly tested by hand.
**Risk:** medium
**Deferred because:** unknown (upstream).
**Fix approach when prioritised:** Pull pure decision logic out of `AgentLink` (address choice, timeouts, path
filtering) into small objects like `UsbProbe`, and give them JVM tests.

## [ISSUE-006] Project readers are verified only against hand-made fixtures
**Type:** fragile
**Location:** `agent/PhoneBox.Agent/Projects/*.cs`, `agent/PhoneBox.Agent.Tests/Projects/Fixtures/**`, `make-fixtures.py`.
**Description:** The fixtures were written from each service's source on 2026-12-01. When a service changes its API (as
It's a Plan did from 1.7 to 1.11), the tests stay green and the panel shows `unreadable`.
**Risk:** medium (wrong data is prevented, but a page can go blank without anyone noticing)
**Deferred because:** live keys can't be used in CI.
**Fix approach when prioritised:** An opt-in local smoke command that runs each reader's `TestAsync` against the real
configured services, with its results recorded in `evidence/validations/`. Re-capture fixtures when a service version changes.

## [ISSUE-007] Four `xUnit1031` warnings in the test project
**Type:** tech-debt
**Location:** `agent/PhoneBox.Agent.Tests/PulseDeckAudioTests.cs:1235`, `SpectrumLinuxTests.cs:274`, `:275`, `:277`.
**Description:** "Test methods should not use blocking task operations" (`.Result`/`.Wait()`), which can deadlock.
**Risk:** low
**Deferred because:** found 2026-12-04, not yet triaged. Possibly upstream.
**Fix approach when prioritised:** Make those tests `async Task` and `await`.

## [ISSUE-008] Dependabot doesn't watch the agent's NuGet packages or Gradle
**Type:** tech-debt (supply chain)
**Location:** `.github/dependabot.yml` (ecosystems: github-actions `/`, npm `/tools/ui-tests`, nuget
`/agent/PhoneBox.Agent.Tests` only).
**Description:** `QRCoder 1.9.0`, `MQTTnet [5.2.0.1603]` and `NAudio 3.3.0` (agent csproj) and `androidx.webkit 1.12.1`
plus the Android test libraries get no update or advisory PRs.
**Risk:** low–medium
**Deferred because:** unknown (upstream).
**Fix approach when prioritised:** Add `nuget` for `/agent/PhoneBox.Agent` and `gradle` for `/android`. MQTTnet is
pinned exactly on purpose (broker package must match), so group it.

## [ISSUE-009] A few very large files concentrate change and conflicts
**Type:** tech-debt
**Location:** `Program.cs` (1,609 lines / 100 KB, every route), `Config.cs` (1,718 lines / 100 KB),
`settings.html` (5,258 lines, page + editor + inline JS), `www/main.js` (3,619 lines / 208 KB), `www/style.css` (161 KB).
**Description:** Nearly every feature edits at least one of these, which makes reviews long and upstream merges
conflict-prone (ISSUE-002).
**Risk:** medium
**Deferred because:** it's the upstream structure (ADR-0003). Splitting it in the fork would make merging worse.
**Fix approach when prioritised:** Only together with upstream. In the fork, add new code in new files and keep edits
to these files to registration lines.

## [ISSUE-010] Project pages assume India time and Indian market hours
**Type:** fragile (intentional for the owner)
**Location:** `Projects/ProjectReader.cs` (`ProjectJson.IndiaOffset = +05:30`, `IndiaTime`), `Projects/TrackIt.cs:86-88`
(NSE hours 09:15–15:30 IST, weekdays), `Projects/Invoice.cs` (financial year from 1 April),
`widgets/proj-cadence.js`, `proj-aidev.js`, `projects-kit.js` (`toLocaleDateString('en-IN', …)`).
**Description:** Correct for the owner's services. Wrong if the owner, or the services' reporting time zone, changes.
**Risk:** low
**Deferred because:** the owner decided it (single-user fork).
**Fix approach when prioritised:** A `projects.timeZone` setting with `Asia/Kolkata` as the default, normalised in `ConfigStore`.

## [ISSUE-011] Studio "Ledger" work is committed on `studio-ledger` but not merged
**Type:** deferred
**Location:** branch `studio-ledger` (32515d9 "Studio: rows and bars for Home and AI quotas") vs `main` (dfbd440).
**Description:** The owner picked variant B "Ledger" on 2026-12-03, and it's folded into `studio.css`. It isn't merged
to `main` and isn't pushed beyond `origin/studio-ledger` (as far as known).
**Risk:** low
**Deferred because:** waiting on the owner's review.
**Fix approach when prioritised:** Run `studio.spec.js` + `studio-ledger.spec.js` + the full UI suite, then merge or
open a PR when asked.

## [ISSUE-012] Fork-only work isn't in `CHANGELOG.md`
**Type:** deferred
**Location:** `CHANGELOG.md` (ends at upstream 0.10.3).
**Description:** Projects and Studio (2026-12-01 → 2026-12-03) have no changelog entry. CONTRIBUTING leaves the
changelog to the maintainer, and in the fork the owner is the maintainer.
**Risk:** low
**Deferred because:** the owner hasn't asked for one, and it would conflict with upstream's changelog on merge.
**Fix approach when prioritised:** Keep a fork section at the top, or a separate `docs/FORK-CHANGES.md`, if the owner wants one.

## [ISSUE-013] No linter or formatter for C#, JS or Kotlin beyond `.editorconfig`
**Type:** tech-debt
**Location:** repo-wide (no `.eslintrc`, Prettier, ktlint, detekt, analyzers, or `dotnet format` in CI).
**Description:** Style is enforced by review (CodeRabbit + maintainer), `syntax-level.spec.js` and Android lint `NewApi`.
**Risk:** low
**Deferred because:** an upstream choice. Adding tooling is a dependency decision.
**Fix approach when prioritised:** Propose it upstream first. Locally, `dotnet format --verify-no-changes` can be run
ad hoc, without committing config.

## [ISSUE-014] Studio's `:is()` rules are dropped on WebView < 88
**Type:** bug
**Location:** `android/app/src/main/assets/www/studio.css` lines 38, 42, 45 (`body[data-theme="studio"] :is(…)`).
**Description:** `:is()` needs Chromium 88. On the WebView 83–87 floor, the browser drops each of these whole rules,
so Studio's title sizing/colour and the stat tiles' `text-shadow: none` don't apply on old phones. CSS isn't covered by
`syntax-level.spec.js`. First noted in the 2026-12-03 session (owner's memory). The selectors were re-verified by grep
on 2026-12-04.
**Risk:** low (cosmetic on old phones only)
**Deferred because:** it was outside the Ledger change's scope.
**Fix approach when prioritised:** Expand each `:is(a, b)` into a plain selector list
(`body[data-theme="studio"] .w-title, body[data-theme="studio"] .m-app, …`). Optionally extend
`syntax-level.spec.js` to flag `:is(`/`:where(`/`:has(` in `www/*.css`.

## [ISSUE-015] Upright 3-row quotas widget clips its last card with rotation off
**Type:** bug
**Location:** Studio "Ledger" quotas (`studio.css` section "Home and AI quotas: rows and bars", `widgets/basic.js` `W.quotas`).
**Description:** Reported at the end of the 2026-12-03 Ledger session: with an upright layout, a quotas widget 3 rows
tall with rotation off clips its last card. **Not re-verified on 2026-12-04.**
**Risk:** low
**Deferred because:** found after the owner picked variant B. Not yet fixed.
**Fix approach when prioritised:** Reproduce in the demo at 360×780 with a 3-row `quotas` widget and rotation off, add
a case to `studio-ledger.spec.js`, then fix the row sizing in `studio.css`.

## [ISSUE-016] Two project-card empty texts have no translation
**Type:** bug
**Location:** `android/app/src/main/assets/www/widgets/projects-kit.js` (`empty(text = 'Nothing to show')`,
`projectWidget(… emptyText = 'Nothing to show')`) and `widgets/proj-ha.js` (`empty('Choose entities in Settings › Pages')`).
**Description:** Both strings reach the screen through `tp(text)` with a variable, so `panel-strings.spec.js` (which
reads literal `tp('…')` calls) never sees them, and neither is in any locale file: every language shows the English
text. Found on 2026-12-04 while checking the new speaker and alerts cards in empty mode; the texts predate them and
show on every Home Assistant card without picks.
**Risk:** low (cosmetic: an empty card reads in English)
**Deferred because:** outside the Home Server pages plan; the fix touches the shared kit and all 23 languages.
**Fix approach when prioritised:** Add both strings to PANEL in `locale-zz-projects.js` for the 23 languages, and
extend `panel-strings.spec.js` to collect default-parameter literals of `empty()` / `projectWidget()` and the literal
arguments passed to `empty('…')`.

## [ISSUE-017] "Volume" is translated as size or quantity in a few languages
**Type:** bug
**Location:** `android/app/src/main/assets/www/locale-existing.js` (panel: pl `Objętość`, el `Όγκος`, zh `数量`;
catalog: pl, zh) and the catalog sections of `locale-cs.js` (`Objem`) and `locale-ar.js` (`الحجم`).
**Description:** These words mean the volume of a body (size) or a quantity, not loudness. The panel's `en('Volume')`
title of the PC Volume widget (`widgets/pc.js`) shows them in Polish, Greek and Chinese; the Greek one overrides the
correct `Ένταση` in `i18n.js` because locale data is merged after the built-in table. The catalog entries name the
Volume widget in Settings' widget picker. Found on 2026-12-04 while labelling the Speaker card's slider, which uses its
own `'{name} volume'` text (translated in `locale-zz-projects.js`) to stay clear of it.
**Risk:** low (wrong word on a widget title in three languages, and in the picker in five)
**Deferred because:** upstream translation data, outside the Home Server pages plan.
**Fix approach when prioritised:** Use the loudness words already used elsewhere (pl `Głośność`, el `Ένταση`, zh `音量`,
cs `Hlasitost`, ar `مستوى الصوت`) in those tables; `i18n.spec.js` / `panel-strings.spec.js` keep passing, and a
native speaker check is worth asking for in the pull request.

## [ISSUE-018] The Wi-Fi listener can't be limited to the tailnet
**Type:** deferred (feature gap)
**Location:** `agent/PhoneBox.Agent/Program.cs:70` (`k.Listen(IPAddress.Any, lanCfg.Port, …)`), `Config.cs` `LanConfig`
(`Enabled`, `Port`, `Token`, `WebhookToken`: no address to bind).
**Description:** With Wi-Fi on, the phone port (8766) listens on every address of the computer, the LAN and the tailnet
alike. Every route on `Lan.AllowedOverLan`, the speaker volume route `/api/ha/volume` (commit `474f580`) included,
answers anyone on either network who holds the phone's key (TLS pinned, key required). On 2026-12-04 the owner approved
the volume route asking "it is tailnet only right not public access": not public (nothing reaches it from the
internet unless the port is forwarded), but not tailnet-only either.
**Risk:** low–medium (the phone's key is needed; the exposure is other devices on the same LAN)
**Deferred because:** upstream code, outside the Home Server pages plan. Told that the route answers on the LAN as
well as the tailnet, the owner said on 2026-12-04: "it's fine we will ISSUE-018 later". No fix chosen yet.
**Fix approach when prioritised:** Either a host firewall rule on the laptop (allow 8766 only on `tailscale0`; if the
laptop runs Fedora Workstation, its default firewalld zone opens ports 1025–65535 to the LAN), or a `lan.bind` setting
(`"all"` by default, or `"tailnet"`/an address) normalised in `ConfigStore.Normalize`, with listener tests on real ports
and a settings choice. A bind to a Tailscale address has to cope with Tailscale coming up after the agent.
