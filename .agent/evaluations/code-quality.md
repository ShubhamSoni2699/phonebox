# Code-quality checklist

Run this before marking any task done. Copy it into the final report or the validation evidence, and check every line
or mark it `n/a: <reason>`.

## General

- [ ] No new compiler warnings: `~/.dotnet/dotnet build agent/PhoneBox.Agent -c Release --nologo` (agent 0, test project ≤ 4 `xUnit1031` baseline)
- [ ] No new Android lint errors: `cd android && ./gradlew lintDebug` (`NewApi` is fatal), when `android/` changed
- [ ] `git diff --check` is clean (LF, final newline, no trailing whitespace outside `*.md`)
- [ ] Tests pass for every touched layer, with real counts reported: `dotnet test` / `npx playwright test` / `check-release.py`
- [ ] New feature has a test, and a new bug fix has a regression test that failed before the fix
- [ ] Public/internal members with a non-obvious contract have a `///` summary. Comments explain why, not what
- [ ] No hard-coded secrets, keys, personal addresses or tailnet hostnames in code or fixtures (`.example` hosts, `Key = "fixture"`)
- [ ] No cross-layer violation: logic isn't inlined in `Program.cs` routes, the panel calls the agent only at `API` with `PANEL_HEADERS` (`api()`, or `fetch` for a control POST that shows the agent's refusal), and Kotlin doesn't bypass the bridge key
- [ ] No forbidden pattern from `contracts/architecture.md` §3 introduced
- [ ] Evidence written if `config/agent.json` → `require_evidence_for` matched
- [ ] `memory/short-term/session.md` updated
- [ ] Learning entry written if a mistake was corrected or a pattern changed

## PhoneBox-specific (meaningless on another stack)

- [ ] **Allow-list audit:** every new route's path was checked against `Lan.AllowedOverLan` prefixes. It is either
      intentionally phone-reachable (with evidence) or provably not covered by any `StartsWithSegments` prefix (ISSUE-003)
- [ ] **Phone sends ids only:** no new route reads a command, path, URL or key sequence from the request and acts on it
- [ ] **`ToPublic()` diff is secret-free**, Smart Stack children (`StackWidgets.PublicOptions`) included
- [ ] **Control is widget-gated:** any action on the computer checks its widget option via `Widgets(enabledPagesOnly: true)`, and the option defaults to off
- [ ] **Processes:** `ProcessStartInfo.ArgumentList`, `UseShellExecute = false`, a timeout, killed on cancel
- [ ] **Panel DOM:** no `innerHTML`/`insertAdjacentHTML`/`outerHTML` with agent, option or network data, in `www/` or `settings.html`
- [ ] **Chromium 83 syntax:** no `??=`/`||=`/`&&=`, private `#methods` or class static blocks under `www/` (`syntax-level.spec.js` green). In CSS, no new `:is()`/`:where()`/`:has()` selectors: the whole rule is dropped below Chromium 88 (ISSUE-014). Give `color-mix` and container units a fallback
- [ ] **No phone request bodies:** phone POST data travels in the query, and is bounded
- [ ] **Settings parity:** a new key is in all three `config.default*.json` files, normalised in `ConfigStore.Normalize`, and bound in `settings.html`. Renames are migrated, not dropped
- [ ] **Config writes** outside the settings save take `Program.IconCommit` and check the version (409 on conflict)
- [ ] **Key files** are written with `AppPaths.WriteAllTextPrivate`/`CreatePrivate`/`CopyPrivate`
- [ ] **Errors reaching the phone** are fixed text (`HintOrGeneric` style). Details only in the log, with no keys or URLs with text in log lines
- [ ] **Privacy:** every new outbound host has a `PRIVACY.md` row, and user data leaves only opt-in
- [ ] **Demand-driven:** a new monitor or source reads only while wanted (on-screen widget / recent phone ask)
- [ ] **Project sources:** GET-only, exact route list, write-only key (`Redact` + `KeepKeys`), fixture tests for sample/empty/401/429, `sample`/`empty`/`refused` UI specs in both orientations
- [ ] **Widgets:** `widgets.json` entry, `WIDGET_ICONS`, `demo.js` mock, an empty state without `window.Android`, the README count (`check-release.py`)
- [ ] **Studio:** styling changes live in `studio.css` only. Checked at 780×360 and 360×780. No running animation, blur or shadow (Studio rules)
- [ ] **Translations:** new UI text goes through `t()`/`tc()`/`tp()`, with entries in `i18n.js`/`locale-*.js`, and `i18n*.spec.js` green
- [ ] **Cross-platform:** Windows-only APIs are guarded (`#if WINDOWS` / `OperatingSystem.Is*()`), and files in `Unix/` don't reference WinForms
- [ ] **Fork hygiene:** upstream files carry only minimal edits. The fork-only logic is in new files (ADR-0010)
