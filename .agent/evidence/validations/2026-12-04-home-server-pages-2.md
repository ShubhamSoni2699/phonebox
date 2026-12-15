## Validation: speaker volume from the phone (Task 6) and the whole-branch check after it
**Date:** 2026-12-04
**Agent:** Claude Opus 5.5 (Claude Code)
**Feature:** Plan `docs/superpowers/plans/2026-12-04-home-server-pages.md`, Task 6: `POST /api/ha/volume/{id}?value=`
(`HaVolumeApi`, `HomeAssistant.SetVolumeAsync`), `/api/ha/volume` on `Lan.AllowedOverLan`, and the Speaker card's volume
slider. Decision: `evidence/decisions/2026-12-04-ha-volume-route.md`. Commits `474f580` (the feature, written by an
earlier session that stopped before committing) and `2920fa7` (a test the final review found missing). Supersedes
nothing: `2026-12-04-home-server-pages.md` covers Tasks 1–5, 7 and 8 at `cc31ca8`.
**Test method:** Automated suites run locally on Linux (Fedora, kernel 7.3), branch `home-server-pages` @ `2920fa7`
(the .NET suite and the release checks ran on `474f580` plus the uncommitted test, which `2920fa7` then committed
unchanged). The UI set ran beside the guard-break builds.
**Result:** pass

**Artifacts:**

```
RED, this session (the implementation existed; each side set aside, then restored byte for byte):
  HaVolumeApi.cs moved out → dotnet test --filter HaVolume:
    Program.cs(767,1): error CS0103: The name 'HaVolumeApi' does not exist in the current context
  proj-ha.js at HEAD (no slider) → home-pages.spec.js -g "speaker slider|refused volume":
    2 failed: getByRole('slider', { name: 'Living room volume' }) — element(s) not found

GREEN before the commit:
  dotnet test --filter "HaVolume|HomeAssistant|Lan|UsbLink|BridgeGate": Passed 343, Failed 0
  home-pages.spec.js: 9 passed

Guard breaks (HaVolumeGateTests, one break at a time, files restored and checked against git):
  allow-list entry missing ............ caught (18 failed)
  allow-list too wide (/api/ha) ....... caught (TheAllowListMatchesThisRouteOnly)
  permission check removed ............ caught (ControlOffAHiddenPageOrAnotherWidgetIsRefused ×4)
  switch grid permission accepted ..... caught (ControlOff… grid_only)
  rate gate removed ................... caught (BurstsAreLimited)
  speaker check removed ............... caught (ValuesThatAreNotZeroToOneAreRefused, light.desk)
  range check removed ................. caught (ValuesThat… 1.5)
  rounding removed .................... caught (APairedPhoneSets… 0.351)
  failure status ignored .............. caught (AFailedCallReachesThePhoneAsAFixedReason)
  decimal comma accepted .............. caught (ValuesThat… "0,1")
  exception text sent to the phone .... MISSED → test added (2920fa7):
    AHomeAssistantThatIsDownReachesThePhoneAsAFixedReason
    with the break: Actual "{"error":"Connection refused (127.0.0.1:3…"  → fails
    without it: 26 passed

$ ~/.dotnet/dotnet test agent/PhoneBox.Agent.Tests --nologo
Passed!  - Failed:     0, Passed:  4466, Skipped:     0, Total:  4466, Duration: 3 m 31 s
(4,440 at cc31ca8 + 25 gate tests in 474f580 + 1 in 2920fa7; test project warnings: the 4 baseline xUnit1031)

$ ~/.dotnet/dotnet build agent/PhoneBox.Agent -c Release --nologo
    0 Warning(s)
    0 Error(s)

$ cd tools/ui-tests && npx playwright test projects.spec.js studio.spec.js studio-ledger.spec.js home-pages.spec.js \
    syntax-level.spec.js i18n-coverage.spec.js panel-strings.spec.js i18n.spec.js --reporter=line
  141 passed (7.4m)          (139 before Task 6 + the two slider specs; :8781 free before and after)

$ python3 tools/test-apply-home-setup.py
Ran 24 tests in 6.759s
OK                           (the end-to-end test ran, not skipped)

$ python3 tools/check-release.py
PASS: 0.10.3; Android metadata; 187 widgets; 42 templates; README/demo counts
PASS: 24 interface variants; Android, Windows, and README language lists and native placeholders

$ git diff --check
(clean)
```

Also checked:
- Screenshots of the Home music page with the speaker's switching on, 780×360 and 360×780: the slider (20 segments,
  filled to the reported 28%, thumb on the nearest step) sits beside the pause key, and the card fits without
  overflow in both (slider 253×28 and 213×28 px). Images were taken with a temporary spec, deleted after the run.
- Privacy scan of the Task 6 diff: no e-mail address, tailnet name or private address.
- The real gate answers 403 for a missing or wrong key on the Wi-Fi port and 401 on the USB port
  (`RequestGate.cs:72`); the tests follow it, not the plan's "401".

**Code-quality checklist (`evaluations/code-quality.md`, Task 6 and the added test):**
- [x] No new compiler warnings (agent Release 0; test project the 4 baseline `xUnit1031`)
- [ ] Android lint: n/a, only `www/` assets changed under `android/` (JS, CSS), which Android lint doesn't read
- [x] `git diff --check` clean
- [x] Tests pass for every touched layer, with the counts above
- [x] New feature has tests (26 gate tests, 2 slider specs); RED shown in this session; the missed guard got a test
- [x] Non-obvious members have summaries (`SetVolumeAsync`, `VolumeRefusal`, `HaVolumeApi`, `Level`)
- [x] No hard-coded secrets, personal addresses or tailnet names (made-up keys, loopback and `example` hosts)
- [x] No cross-layer violation: the logic is in `HomeAssistant`/`HaVolumeApi`, `Program.cs` has one `Map` line; the
      panel calls `API` with `PANEL_HEADERS` (`fetch` for a control POST, as upstream; contract wording corrected)
- [x] No forbidden pattern from `contracts/architecture.md` §3
- [x] Evidence: the decision file (allow-list change) and this validation
- [x] `memory/short-term/session.md` updated
- [x] Learning entries written (contract rule broken by upstream; stale ledger and session log)
- [x] Allow-list audit: `/api/ha/volume` is phone-reachable on purpose, with evidence; `/api/ha/volumes`,
      `/api/ha/volumeset/…` and `/api/ha/entities` stay refused (`TheAllowListMatchesThisRouteOnly`)
- [x] Phone sends ids only: an entity id and a number, no command, path or URL
- [x] `ToPublic()` unchanged
- [x] Control is widget-gated: an `ha-player` item with switching on, on an enabled page, `media_player.*` only;
      off by default; a switch grid's permission doesn't reach it
- [ ] Processes: n/a, none started
- [x] Panel DOM through `h()` / `textContent` only
- [x] Chromium 83 syntax (`syntax-level.spec.js` green); no `:is()`/`:where()`/`:has()`
- [x] No phone request bodies: the value travels in the query
- [ ] Settings parity: n/a, no new setting (the speaker item's existing switching flag)
- [ ] Config writes outside the settings save: n/a
- [ ] Key files: n/a
- [x] Errors reaching the phone are fixed text, now including the exception path (`2920fa7`)
- [x] Privacy: the `PRIVACY.md` Home Assistant row names the speaker and its new volume; no new host
- [x] Demand-driven: no new sampling; the card re-reads a second after a change, only while on screen
- [ ] Project sources: n/a
- [x] Widgets: no new type; `demo.js` mock for the route
- [x] Studio: slider styled in `studio.css`; checked at 780×360 and 360×780; no animation, blur or shadow
- [x] Translations: two new texts in 23 languages; `i18n*.spec.js` and `panel-strings.spec.js` green
- [x] Cross-platform: no platform-specific code; the new test avoids `HttpListenerResponse.Abort()`, which sends
      200 OK on Linux and macOS
- [x] Fork hygiene: upstream edits are wiring (`Lan.cs` one prefix, `Program.cs` one line, `HomeAssistant.cs` one
      method); the route is a new file

**Final whole-branch review:** a self-review by the implementing agent (this environment starts a second reviewer only
at the owner's request), in passes over `32515d9..474f580` (13 commits, 48 files). One Important finding (the
exception path above, fixed in `2920fa7`). Deferred minors: `HomeServerReader.Build` multiplies `observed_at` by 1000
without the range check its other times get; the Home music template's empty **Now** card cuts its hint's last line
at 780×360 (no picks only). Rulings: the route answers on the LAN as well as the tailnet (ISSUE-018); the slider sets
no `touch-action`, like the fork's Track-IT slider.

**Gaps:**
- No physical phone: a sideways drag on the slider inside the paging scroller isn't automated (Chromium's own
  range-input touch handling and the pager's input check are relied on).
- No real Home Assistant: the gate tests use a fake service endpoint; the volume call's shape follows Home Assistant's
  documented `media_player.volume_set`.
- The full Playwright suite (133+ files) wasn't run; the eight files above cover the touched pages. CI's `ui` job stays
  the reference.
- Android Gradle build and lint not run (no Kotlin or resource change).
- Not pushed: `origin` is SSH with a passphrase key and the session has no agent; the owner pushes.

**Sign-off condition:** on the laptop, with the new agent and APK, the Home music speaker card (switching on) changes
the real speaker's volume with one drag, and a speaker without switching shows the read-only bar.

**Rulings and deferred minors from the plan's ledger** (copied before the git-ignored workspace was deleted; Tasks 1–3 by the
session that built them, Task 6 and Final by this one; one wording fixed in brackets):

- Task 1: Ruling: colon uses var(--dim) (dims to var(--line2)), not var(--accent) — Studio defines no accent and the owner's panel accent can be any colour; one bold element (the figures) — cost if wrong: one CSS line to change.
- Task 1: Ruling: colon dims by colour instead of opacity — the translucent colon drew a faint band behind it in Chromium — cost if wrong: none visible.
- Task 1: Ruling: wide-mode time gets overflow:hidden — the font's text box is taller than the 0.9 line height and made the card scroll 13 px (studio.spec's own fit rule); digits never pass the line box — cost if wrong: a fallback font with taller figures could be clipped at the top.
- Task 1: Ruling: narrow Studio clocks grow from 30cqw to 34cqw — the condensed figures left unused width in upright cards — cost if wrong: none (height still limits landscape).
- Task 1: Ruling: physical padding/border with a [dir=rtl] override instead of logical properties — studio-ledger.spec bans *-inline in this section (WebView 83) — cost if wrong: none.
- Task 2: Ruling: the "Shortcuts to leave out" label lives in locale-zz-projects.js though it is not a project string — the fork keeps its additions out of the upstream locale files (ADR-0010) — cost if wrong: move one key per language.
- Task 3: Ruling: Build takes a seventh argument, the reader's clock in ms — the view's `at` falls back to it when no answer carries observed_at — cost if wrong: none (internal).
- Task 3: Ruling: an app whose container is in required_missing is critical, before falling back to its service — the inventory proves the container is gone, so "unknown" would hide an outage — cost if wrong: an app shows critical while it runs elsewhere.
- Task 3: Ruling: a missing required container is a problem of kind "missing" (not "container") — the panel can say it is gone rather than show a health word — cost if wrong: Task 4 maps one more kind.
- Task 3: Ruling: pending_backups are listed with the backups — the control center counts their state in the backups status, so a failed pending backup must be visible — cost if wrong: one extra "unknown" row.
- Task 3: Ruling: services, containers and backups list critical, then warning, then the rest, each in the control center's order; caps apply after that — so a cap never hides a problem — cost if wrong: order differs from the control center's page.
- Task 3: Ruling: config.default*.json gain "homeServer": {} — every other project connection is listed there; no address, so nothing is read — cost if wrong: none.
- Task 3: Ruling: the commit is 923 lines, over the ~800 guide — about 560 of them are the twelve generated fixture files; splitting them from their tests would leave a commit that cannot pass — cost if wrong: a larger review diff.
- Task 6: Ruling: the earlier session's implementation is kept, not rewritten — its record says the gate tests came first, and a rewrite would reproduce the same code; RED is re-shown here by setting the implementation aside and watching the brief's tests fail, then GREEN with it back, plus a guard-break run — cost if wrong: a guard no test covers (the guard-break run is the check).
- Task 6: Ruling: SetVolumeAsync returns VolumeRefusal(Status, Error)? and takes the ValueRateGate, and HaVolumeApi.Map takes it too (Program.cs passes ValueRateGate.Shared), not Task<string?> / Map(app) as the brief says — the route answers 400/403/429/502, which one string cannot carry, and the gate test needs its own frozen-clock gate so a slow machine cannot turn a burst into two seconds — cost if wrong: none outside these two files.
- Task 6: Ruling: refused keys over Wi-Fi expect 403 and over USB 401, not 401 everywhere as the brief says — that is what RequestGate answers (UsbLink.Access.Unauthorized → 401, every other refusal 403); the test follows the real gate — cost if wrong: none (the gate is unchanged).
- Task 6: Ruling: the slider holds the card's redraws while pressed (10 s at most) and draws the asked volume for 3 s, beyond the brief's slider list — without it a 10 s re-read mid-drag replaced the slider and a re-read before the speaker caught up snapped it back; covered by the spec "a reading meanwhile does not drop it" — cost if wrong: the card can lag one reading behind for up to 10 s if a release is missed.
- Task 6: Ruling: the brief's Playwright test "the speaker slider sends one request when released" lives as "the speaker slider sends the volume once, when it is let go, and a reading meanwhile does not drop it", plus "a refused volume says so and the slider goes back to what the speaker reports" — same assertion (exactly one POST …?value=0.4), wider scope — cost if wrong: none.
- Final: Ruling: the first fixture for that test used HttpListenerResponse.Abort() — on Linux/macOS the managed listener sends its default 200 OK before closing, so the call "succeeded" and the exception path was never reached; replaced by Home Assistant at a closed loopback port (connection refused, the realistic "Home Assistant is down") — cost if wrong: on Windows a refused loopback connect takes about 2 s, so the test is slower there.
- Final: minor (deferred): HomeServerReader.Build multiplies observed_at by 1000 without the range check Ms() gives every other time; a malformed value shows a wrong reading time (the owner's own server sends it).
- Final: Ruling: the Wi-Fi port 8766 binds every address (Program.cs:70), so /api/ha/volume answers on the LAN as well as the tailnet, always behind the phone's key, though the owner asked "tailnet only right not public access" — not public holds, tailnet-only doesn't; outside this plan, logged as ISSUE-018 with two fixes (firewall rule for 8766 on tailscale0, or a lan.bind setting) for the owner to choose — cost if wrong: a LAN device holding the phone's key can set the speaker's volume, as it can already play/pause it and use every other phone route.
- Final: Ruling: the speaker slider sets no touch-action [upstream's MQTT slider `.mq-range` sets `touch-action: none`; this slider sets none] — it follows the fork's Track-IT slider, which relies on Chromium's own range-input touch handling, and the pager's swipe code skips inputs; a sideways drag on a real phone isn't automated — cost if wrong: on some WebViews the drag could also scroll the page; the fix is one CSS line.
- Final: minor (deferred): the Home music template's empty Now card (no picks) cuts the last line of its hint at 780×360 — seen in the slider screenshots; the owner's setup script fills it, so only a fresh template shows it.

**Addendum, same day: the finish gate (superpowers:finishing-a-development-branch)**

```
24 more UI spec files (those naming a touched module or walking every widget or template):
  332 passed, 1 failed (15.1m)
  arabic-settings.spec.js:99 › Advanced JSON has LTR editing, scroll and unchanged Arabic string values
    Test timeout of 30000ms exceeded.        (trace: fill() of the settings JSON took 25.2 s of the 30)
Alone on the branch: failed (30.9s).  Alone on the base 32515d9 (temporary worktree, removed): passed (22.8s).
Timing on the branch's demo (temporary spec, deleted after the run):
  without the branch's 5 demo pages   49,527 chars, 2,468 lines  → fill 17.6 s
  with them, as the test types it     57,876 chars, 2,873 lines  → fill 25.3 s
  the same text set directly + one input event                   → 0.11 s
Fix b29bcaf: test.setTimeout(60_000) on that test, as upstream's panel.spec.js does for its catalog test.
  arabic-settings.spec.js: 6 passed (51.2s); the Advanced JSON test took 28.9s.
```

- Root cause: Chromium's text insertion behind Playwright's `fill()` slows more than linearly with the text (about the
  2.4th power of its length, from the two points above). The five demo pages from Tasks 4–5 made the settings JSON 17%
  longer, which took the test from 22.8 s to 29–31 s against a 30 s limit. The settings page isn't slower: it handles
  the same text in 0.11 s.
- Ruling: a time budget for that one test, not a change to what the upstream test types (a direct value set or minified
  JSON would skip the typed path it checks), and not fewer demo pages — cost if wrong: a hung step in this test takes
  60 s to fail instead of 30. By the same estimate the budget covers about 13 more demo pages of today's average size
  on this 2-CPU machine before the test needs looking at again.
- Also run, by the lesson this finding gave: `chart-sensors` and `settings-live-stage`, the two other specs that
  open the settings page: 4 passed (12.3s). Not run locally: the other 100 of 134 spec files. CI's `ui` job runs
  all of them on push.
