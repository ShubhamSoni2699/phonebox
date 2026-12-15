# Session log

> Newest entry on top. Older entries stay below as history. Format: `config/workflow.md` §5.

## Session: 2026-12-04 (late afternoon) — Task 6 committed, final review of the Home Server pages branch
**Agent:** Claude Opus 5.5 (Claude Code)
**Status:** plan complete locally (Tasks 1–8 committed); the push waits for the owner

**Found on start:** the 12:20 entry below said Task 6 waited for the owner and none of it was written. In fact a
compacted session (12:35–12:51) had the owner's go-ahead ("build it but it is tailnet only rigth not public access",
quoted in `evidence/decisions/2026-12-04-ha-volume-route.md`), wrote all of Task 6, and stopped before the commit. The
plan's ledger had stopped at Task 3. Both were caught up; lesson written.

**Done (branch `home-server-pages`):**
- Task 6 committed as `474f580` after RED shown this session (route class set aside → CS0103; `proj-ha.js` at HEAD →
  both slider specs fail) and GREEN (focused filter 343 passed; `home-pages.spec.js` 9 passed).
- Guard breaks re-run: the earlier session's 10 all caught; an 11th (exception text sent to the phone) was missed, so
  `2920fa7` adds `AHomeAssistantThatIsDownReachesThePhoneAsAFixedReason` (with the break the phone got
  "Connection refused (127.0.0.1:…"; without it 26 passed). `HttpListenerResponse.Abort()` was tried first and doesn't
  work for this on Linux/macOS: the managed listener sends 200 OK before closing.
- Full checks on the final tree: .NET **4,466 passed / 0 failed / 0 skipped**; Release **0 warnings**; UI 8 files
  **141 passed**; setup script **24 OK** (end-to-end ran); `check-release.py` PASS; `git diff --check` clean. Slider
  screenshots at 780×360 and 360×780. Evidence: `evidence/validations/2026-12-04-home-server-pages-2.md`.
- Final whole-branch review: a self-review (a second reviewer is started only if the owner asks). One Important
  (fixed in `2920fa7`), two minors deferred (Home Server `observed_at` unchecked before ×1000; the empty Home music
  **Now** card clips its hint's last line at 780×360).
- Finish gate: 26 more UI spec files (24 naming a touched module, plus the two other settings-page specs): 336 passed,
  1 timed out. `arabic-settings.spec.js:99` types the whole settings JSON, and the five new demo pages took it from
  22.8 s (base) to 29–31 s against a 30 s limit (`fill()` slows more than linearly; the page itself takes 0.11 s).
  Fixed in `b29bcaf` with a 60 s budget for that test, as upstream's `panel.spec.js` does; the file then passed 6/6.
- Governance: the "no agent call outside `api()`" rule corrected in `contracts/architecture.md` §1/§3,
  `evaluations/code-quality.md` and pattern P9 (upstream uses `fetch` + `PANEL_HEADERS` for control POSTs);
  `config/workflow.md` §5 (note a task's start); four lessons (the third: a fake `HttpListener`'s `Abort()` still
  answers 200 OK on Linux, now a P13 note; the fourth: when the demo's config changes, run the specs that open the
  settings page), one improvement; ISSUE-018 (the Wi-Fi port binds every address, so phone
  routes answer on the LAN as well as the tailnet, always behind the phone's key).

**Not done:**
- Push: done by the owner from a terminal; the laptop's `git fetch` showed `origin/home-server-pages` as a new branch.
  On the laptop, `git switch home-server-pages` then stopped: uncommitted edits in 7 files (the 3 `config.default*.json`,
  `studio.css`, `style.css`, `widgets/basic.js`, `studio-ledger.spec.js`), on a branch that has
  `studio-ledger.spec.js` (so not `main`). Advised: compare them with the branch, stash, switch, then decide.
- ISSUE-018 (tailnet-only listener): the owner accepted LAN + tailnet for now ("it's fine we will ISSUE-018 later").
  ISSUE-016 and ISSUE-017 (translations): logged, not fixed; the owner chooses.

**Next:** after the push and the laptop run (pull, rebuild the agent and the APK, `python3 tools/apply-home-setup.py
--chrome-email …` dry, then with `--apply`, paste the control center key in Settings › Projects), check the sign-off
condition in the validation file. If the owner wants tailnet-only access, plan ISSUE-018 (firewall rule or `lan.bind`).

**Uncommitted:** nothing tracked. `.agent/`, `AGENTS.md`, `CLAUDE.md` stay untracked by rule. The plan's git-ignored
workspace `.superpowers/sdd/2026-12-04-home-server-pages/` was deleted at the end of the plan, as the executing-plans
skill asks; its 21 rulings and 2 deferred minors are copied into the validation file and the session report.

## Session: 2026-12-04 (afternoon) — Home Server pages plan
**Agent:** Claude Opus 5.5 (Claude Code)
**Status:** in-progress (Tasks 1–5, 7 and 8 committed locally; push blocked; Task 6 waits for the owner)

**Done (branch `home-server-pages`, plan `docs/superpowers/plans/2026-12-04-home-server-pages.md`):**
- Tasks 1–4 (earlier in this session): Studio clock, shortcut grid `hide`, Home Server source (`homeserver`,
  decision `evidence/decisions/2026-12-04-homeserver-source.md`), the two Home Server pages and their translations.
- Task 5 `3b09b7b` + `ea53e1c`: `ha-player` (Speaker) and `ha-alerts` (Alerts), templates Home music, Intercom, Home
  alerts. The speaker card's play key may only play/pause `media_player.*` (`HomeAssistant.MaySwitch`), stricter than
  the plan. Studio switch-grid tiles go side by side below 60 px (container query), fixing cut-off rows on two-row
  cards (`home-pages.spec.js` tile test, fails without the CSS). UI set 114 passed; agent HA tests green.
- Task 7 `5ab5a00` + `cc31ca8`: `tools/apply-home-setup.py` and `tools/test-apply-home-setup.py` (23 unit tests + an
  end-to-end run against a real agent built from the checkout, 45 s). .NET's argument split for the intercom curl and
  the Chrome profile flag was checked with a real `Process.Start` (scratch app, not committed).

**Not done:**
- Task 6 (speaker volume route, security-critical: adds `/api/ha/volume` to `Lan.AllowedOverLan`) needs the owner's
  go-ahead before any code (`planner/execution-flow.md` step 3). Nothing of it is written.
- Task 8 committed as `2730ffc` (PRIVACY.md and docs/PROJECTS.md rows); full checks green and recorded in
  `evidence/validations/2026-12-04-home-server-pages.md` (agent 4,440 passed; Release 0 warnings; UI 139 passed;
  script 24 passed with the end-to-end run). **Push not done:** `origin` is SSH and `~/.ssh/id_ed25519` is accepted by
  GitHub but can't be used here (passphrase, no ssh-agent in this session); the owner pushes from a terminal.
- ISSUE-016 (two untranslated empty-card texts) logged, not fixed.

**Next:** the owner runs `git push -u origin home-server-pages` from a terminal with the SSH key. If the owner
approves Task 6, build it as the plan says (gate tests first, decision file, then the slider), commit and push.

**Uncommitted:** nothing tracked; `.agent/`, `AGENTS.md`, `CLAUDE.md` stay untracked by rule.

## Session: 2026-12-04
**Agent:** Claude Opus 5.5 (Claude Code)
**Status:** exploration complete, `.agent/` scaffolded

**What was observed:**
- Project: PhoneBox 0.10.3, a desk panel for a computer on a spare phone. Primary language C# (.NET 10 ASP.NET Core
  minimal APIs, `agent/PhoneBox.Agent`). Kotlin Android app with a build-less ES-module WebView panel
  (`android/app/src/main/assets/www`). Early Swift iOS companion. This checkout is the fork
  `ShubhamSoni2699/phonebox` of `ersinkoc/phonebox`, with fork-only **project pages** (Track-IT ×2, AI dev platform,
  Cadence, It's a Plan, HA extras, Export Invoice) and the **Studio** theme (2026-12-01 → 2026-12-03).
- Architecture: one top-level `Program.cs` holds ~150 routes and all DI. `RequestGate` decides access by listener
  port: loopback `:8765` for settings and scripts, a TLS-pinned USB tunnel port with the app's key, and an optional
  TLS-pinned Wi-Fi `:8766` with a paired token. Phone paths come from one allow-list, `Lan.AllowedOverLan`. Config is
  `AgentConfig` in `config.json` (owner-only, versioned by mtime), projected to the phone by `ToPublic()`.
  Background `*Monitor` services publish snapshots, sampled on demand. Project sources are GET-only `ProjectReader`s
  behind `ProjectsHub` (read only while wanted, 90 s). The panel calls `/agent/api/*`, which the Kotlin `AgentLink`
  forwards. Live events come over SSE `/api/stream`.
- Tech stack: .NET 10 (`net10.0` + `net10.0-windows10.0.19041.0`), QRCoder, MQTTnet (pinned), NAudio (Windows);
  Android SDK 35 / minSdk 21, androidx.webkit; Playwright 1.65.1; xUnit 2.9.3; Python tooling; GitHub Actions with
  SHA-pinned actions; CodeRabbit review.
- Test setup: xUnit **4,425 passed / 0 skipped (3 m 01 s)**, 4 `xUnit1031` warnings in the test project. Playwright
  133 spec files: the focused set gave 72 passed in 3.0 min, and the full suite wasn't completed locally (> 10 min on 2 CPUs).
  Android: 4 JVM tests + 1 instrumented (not in CI) + real-Kotlin checks via `tools/`. There's no coverage collector.
  `check-release.py` PASS.
- Code style: long, comment-rich C# (comments explain why, with issue refs `(#616)`); `sealed` classes with primary
  constructors; errors as values mapped to `{ error }` + status; cancellation rethrown; no exception text to the phone.
  JS: `h()` DOM builder, `tp()` translations, a `W[type]` registry, Chromium 83 syntax floor. Only `.editorconfig`, the
  compiler (Nullable) and Android lint `NewApi` enforce style. There's no ESLint/Prettier/dotnet-format.
- Known issues found: 15 (ISSUE-001 … ISSUE-015). Main ones: allow-list prefix matching exposes new sub-routes
  silently (003, high); no `upstream` remote, so the fork drifts (002); the local port trusts all local processes (004);
  fixture-only project tests (006); doc drift on minSdk 21/24/28 (001); Studio `:is()` rules dropped on old WebViews
  (014); the Ledger work isn't merged (011). No TODO/FIXME markers and no skipped tests exist.
- Patterns identified: 14 (P1–P14). Gated phone route, errors as values, cancellation, setting + Normalize,
  write-only secret, project reader, monitor, panel widget, `api()`/`bridge`, private writes, version-checked write,
  phone-safe errors, xUnit fixture test, Playwright demo test.

**What was done:**
- Created `.agent/` (30 markdown/JSON files): agent.md, 4 contracts, config (agent.json, workflow.md), long-term memory
  (11 ADRs, 14 patterns, 15 issues), planner, 7 tool recipes (widget, setting, endpoint, project source, monitor,
  agent test, UI test), 2 skills, hooks spec, evaluation checklist, learning (4 lessons), evidence (1 decision,
  1 validation, benchmarks README).
- Created `CLAUDE.md` and `AGENTS.md` at the repo root, each with the "Agent Workflow" section.
- Ran baseline checks (see the validation evidence). The orphaned `serve.py` that a killed run left on `:8781` was stopped.
- No product code was changed. Nothing was committed.

**What was NOT finished:**
- Full Playwright suite and Android Gradle checks: not run to completion (time, plus Android SDK availability unknown).
- Retrospective for the Projects + Studio milestone: deliberately not reconstructed from commit titles. It should come
  from whoever did the work (`learning/retrospectives/README.md`).
- Hooks in `hooks/settings.md` are a specification only. Nothing is installed in `.claude/settings.json` or other tool configs.
- `tools/` recipes cover the 7 recurring types seen. A translation/locale recipe and an installer-script recipe weren't
  written (lower frequency in the fork).
- `.agent/`, `CLAUDE.md` and `AGENTS.md` are uncommitted on branch `studio-ledger` (the owner may prefer a separate
  branch from `main`).

**Next session — start here:**
1. Ask the owner whether to commit the governance files, and on which branch (`studio-ledger` carries unrelated
   Studio work: consider a `chore/agent-governance` branch from `main`).
2. Then the highest-value fix found: **ISSUE-003**. Add an xUnit test that enumerates all mapped routes and asserts the
   exact Wi-Fi/USB-reachable set, before the reserved project-actions route is ever mapped.

**Memory updates made:** initial population of `architecture-decisions.md`, `patterns.md`, `known-issues.md`.
The owner's personal Claude memory note on the Studio declutter was corrected (committed as 32515d9, not "uncommitted").
**Evidence recorded:** `evidence/decisions/2026-12-04-agent-governance-layer.md`,
`evidence/validations/2026-12-04-baseline-checks.md`
**Learning captured:** `learning/lessons.md` (4 entries: stale memory, describing code from names, minSdk drift,
timed-out Playwright run)
