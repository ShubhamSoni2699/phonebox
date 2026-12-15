## Validation: Home Server pages, Home Assistant speaker and alerts, laptop setup script
**Date:** 2026-12-04
**Agent:** Claude Opus 5.5 (Claude Code)
**Feature:** Plan `docs/superpowers/plans/2026-12-04-home-server-pages.md`, Tasks 1–5 and 7 on branch
`home-server-pages`: Studio full-width clock, shortcut grid `hide`, the Home Server control center source and its two
pages, the Home Assistant Speaker and Alerts cards with the Home music, Intercom and Home alerts templates, and
`tools/apply-home-setup.py`. Task 6 (speaker volume route) was not built: it waits for the owner's go-ahead.
**Test method:** Automated suites run locally on Linux (Fedora, kernel 7.3), branch `home-server-pages` @ `cc31ca8`
plus the uncommitted `PRIVACY.md` / `docs/PROJECTS.md` rows (documentation only). The agent suite and the UI suite ran
at the same time.
**Result:** pass

**Artifacts:**

```
$ ~/.dotnet/dotnet test agent/PhoneBox.Agent.Tests --nologo
…/PulseDeckAudioTests.cs(1235,31): warning xUnit1031: … (baseline)
…/SpectrumLinuxTests.cs(274,26) / (275,27) / (277,26): warning xUnit1031: … (baseline)
Passed!  - Failed:     0, Passed:  4440, Skipped:     0, Total:  4440, Duration: 3 m 22 s - PhoneBox.Agent.Tests.dll (net10.0)
(exit 0; baseline 4,425 → +15 tests on this branch)

$ ~/.dotnet/dotnet build agent/PhoneBox.Agent -c Release --nologo
    0 Warning(s)
    0 Error(s)
(exit 0)

$ cd tools/ui-tests && npx playwright test projects.spec.js studio.spec.js studio-ledger.spec.js home-pages.spec.js \
    syntax-level.spec.js i18n-coverage.spec.js panel-strings.spec.js i18n.spec.js --reporter=line
  139 passed (6.8m)
(exit 0; :8781 free before and after)

$ python3 tools/check-release.py
PASS: 0.10.3; Android metadata; 187 widgets; 42 templates; README/demo counts
PASS: 24 interface variants; Android, Windows, and README language lists and native placeholders

$ python3 tools/test-apply-home-setup.py
Ran 24 tests in 8.296s
OK
(the end-to-end test built the agent, ran it from a temporary home on a free port with a fake Home Assistant, applied
the setup with --apply, and checked the Home Assistant token, the Wi-Fi and webhook keys and a project key unchanged
on disk, the five pages present, the shortcuts changed, and "Nothing to change" on a second run; 45 s on a cold build)

$ git diff --check
(clean)
```

Also checked:
- The Studio tile fix: `home-pages.spec.js` "the Home music switch grids show every tile whole, landscape and
  upright" fails without the `studio.css` tile rules (three tiles of the Now card cut off at 780×360) and passes with
  them.
- The script's tests were written after the script, so each guard was broken on purpose (eight breaks): six caught,
  one equivalent (corner contact, already rejected by the exact-cover check), one missed and then covered by
  `test_empty_cells_beside_the_stocks_leave_the_clock_alone`.
- .NET's split of the shortcut arguments the script writes, through `Process.Start` with `UseShellExecute = true` as
  `Shortcuts.StartInfo` does: curl gets `-d {"message":"Dinner is ready.","language":"en-in"}` as one argument and
  Chrome gets `--profile-directory=Profile 3` (scratch console app, not committed).
- Branch privacy scan (`git diff main...HEAD`): no e-mail address but `example.*` fixtures, no tailnet name but
  `*.example.ts.net` / `tail0000` fixtures; the plan quotes the owner's request with the address replaced.

**Code-quality checklist (`evaluations/code-quality.md`):**
- [x] No new compiler warnings (agent Release 0; test project 4 `xUnit1031`, the baseline)
- [ ] Android lint: n/a, only `www/` assets (JS, CSS) changed under `android/`, which Android lint doesn't read
- [x] `git diff --check` clean
- [x] Tests pass for every touched layer, with the counts above
- [x] New features have tests (agent `HomeAssistantTests`, `HomeServerTests`; `home-pages.spec.js`,
      `projects.spec.js`; `tools/test-apply-home-setup.py`); the tile fix has a test that fails without it
- [x] Non-obvious members have summaries (`HaEntity.Fired`, `MaySwitch`, `ToggleAsync`, the script's functions)
- [x] No hard-coded secrets, personal addresses or tailnet names (fixtures use `example` names and `fixture` keys)
- [x] No cross-layer violation (no route logic added to `Program.cs` in Tasks 5 and 7)
- [x] No forbidden pattern from `contracts/architecture.md` §3
- [x] Evidence: `decisions/2026-12-04-homeserver-source.md` (Task 3); Tasks 5 and 7 match no `require_evidence_for` row
- [x] `memory/short-term/session.md` updated
- [x] Learning entries written (stale session log; tests after code)
- [x] Allow-list audit: no new route in Tasks 5 and 7; `/api/ha/volume` (Task 6) isn't built
- [x] Phone sends ids only: the speaker card's play key reuses `POST /api/ha/toggle/{id}`
- [x] `ToPublic()` unchanged
- [x] Control is widget-gated: play/pause needs an `ha-player` item with switching on, on an enabled page, and only for
      `media_player.*` (`HomeAssistantTests.ASpeakerCardSwitchesSpeakersOnly`); the option defaults to off
- [ ] Processes: n/a, no process started by the agent changed (the script writes shortcut settings; the agent starts
      them as before)
- [x] Panel DOM through `h()` / `textContent` only
- [x] Chromium 83 syntax (`syntax-level.spec.js` green); no `:is()` / `:where()` / `:has()`; container queries inside
      `@supports (container-type: size)` with side-by-side tiles as the fallback
- [x] No phone request bodies
- [ ] Settings parity: n/a, no new setting key (the `ha-player` / `ha-alerts` options live in `widgets.json`)
- [ ] Config writes outside the settings save: n/a
- [ ] Key files: n/a
- [x] Errors reaching the phone are fixed text
- [x] Privacy: `PRIVACY.md` rows for Home Server and the new Home Assistant data
- [x] Demand-driven: the Speaker card reads every 10 s and the Alerts card every 60 s, only while their page is on screen
- [x] Project sources (Home Server): GET-only route list, write-only key, sample/empty/refused specs in both orientations
- [x] Widgets: `widgets.json`, `WIDGET_ICONS`, `demo.js` mocks, empty states, README count
- [x] Studio: styling in `studio.css`; checked at 780×360, 360×780 and 412×860; no animation, blur or shadow
- [x] Translations: 23 languages in `locale-zz-projects.js`; `i18n*.spec.js` and `panel-strings.spec.js` green
      (two older empty-card texts are untranslated: ISSUE-016)
- [x] Cross-platform: no platform-specific agent code
- [x] Fork hygiene: new code in fork files; upstream edits are wiring (`HomeAssistant.cs` types and gate,
      `settings.html` one condition, `main.js` two icons)

**Gaps:**
- Task 6 (volume route) not built: needs the owner's go-ahead (security-critical row).
- The full Playwright suite (133+ spec files) wasn't run; the eight files above cover the touched pages. CI's `ui` job
  stays the reference for the rest.
- No physical phone, no real Home Assistant or control center, and not the owner's laptop: the script was exercised
  against a real agent with fake Home Assistant data and a fake Chrome profile list.
- Android Gradle build and lint not run (no Kotlin or resource change).

**Sign-off condition:** the owner runs `tools/apply-home-setup.py` dry, then with `--apply`, on the laptop, and the
pages show live data after the control center key is pasted in Settings › Projects.
