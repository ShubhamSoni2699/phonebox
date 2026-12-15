# Lessons

> Append-only. One entry per mistake, corrected assumption, or approach that didn't work. Newest at the bottom.

## 2026-12-04 — Memory said "uncommitted", git said committed
**Agent:** Claude Opus 5.5 (Claude Code)
**Task context:** Loading prior context before scaffolding `.agent/`.
**What went wrong / was incorrect:** The personal memory note for the Studio declutter said the "Ledger" variant was
"folded into studio.css on branch studio-ledger, uncommitted (2026-12-03)". The tree was clean, and the work was
commit `32515d9` on `studio-ledger`, one commit ahead of `main`.
**Root cause:** A memory written mid-task wasn't updated when the commit happened.
**Correction applied:** Checked against `git status` / `git log main..studio-ledger`, recorded the true state in
`known-issues.md` ISSUE-011, and updated the memory note.
**Rule to add or update:** Treat any remembered repo state (branch, commit, dirty files) as a claim to verify with git
before acting on it. Added to `planner/execution-flow.md` step 1 (run `git status` / branch on LOAD).
**Follow-up:** `planner/execution-flow.md`

## 2026-12-04 — Described a class from its name instead of its doc comment
**Agent:** Claude Opus 5.5 (Claude Code)
**Task context:** Writing `contracts/architecture.md` §3 (forbidden patterns).
**What went wrong / was incorrect:** The first draft described `/api/proxy` (`WidgetFeedProxy`) as a feed fetcher
"for sandboxed web widgets". Its own summary says it is a *strict local/USB-only HTTPS proxy for built-in public widget
feeds when the docked phone lacks direct internet access*. It's on `UsbLink.Allowed`, not on the Wi-Fi list.
**Root cause:** Inferred the purpose from the type name and route, without reading the type.
**Correction applied:** Read `WidgetFeedProxy.cs` and `UsbLink.Allowed`, and rewrote the sentence before finishing.
**Rule to add or update:** Every security-relevant claim in a contract quotes or paraphrases the code's own
`/// <summary>` or the line that enforces it, with the file named.
**Follow-up:** `contracts/architecture.md` §3

## 2026-12-04 — Three sources, three minimum Android versions
**Agent:** Claude Opus 5.5 (Claude Code)
**Task context:** Building `contracts/security.md` and `known-issues.md` from the repo's rule books.
**What went wrong / was incorrect:** `.coderabbit.yaml` says `minSdk is 24`, and `docs/FULL-SYSTEM-AUDIT.md` says
"minimum API 28" and that no Kotlin unit tests exist. `build.gradle.kts` says `minSdk = 21`, and 4 JVM tests exist.
Copying any one rule book verbatim would have spread a wrong number.
**Root cause:** Prose documents drift. Build files are executed.
**Correction applied:** Took the value from `build.gradle.kts`, and logged the drift as ISSUE-001.
**Rule to add or update:** For versions, ports, limits and counts, the build/config file or the code is the source
of truth. Prose is checked against it. Written into `config/workflow.md` §1.
**Follow-up:** `config/workflow.md`, `memory/long-term/known-issues.md`

## 2026-12-04 — A timed-out Playwright run lost its output and left its server behind
**Agent:** Claude Opus 5.5 (Claude Code)
**Task context:** Recording a UI-test baseline for `evidence/validations/2026-12-04-baseline-checks.md`.
**What went wrong / was incorrect:** Ran `timeout 590 npx playwright test --reporter=dot 2>&1 | tail -25`. The full
suite needs more than 10 min on this 2-CPU machine (one worker), so `timeout` killed it. Because the output went
through `tail`, nothing was kept, and the killed run left `serve.py` listening on `:8781`. The next run then failed
with `OSError: [Errno 98] Address already in use`.
**Root cause:** Assumed the suite would fit in 10 min. Piping into `tail` discards everything when the pipeline is
killed. Playwright's `webServer` child isn't cleaned up when its parent is killed by a signal.
**Correction applied:** Identified the orphan by its start time and PPID 1, stopped only that process (another
session's `serve.py` on `:8797` was left alone), and ran a focused spec set with `--reporter=line` redirected to a file:
72 passed.
**Rule to add or update:** Run long suites in the background, writing to a file, with no short timeout. After any
killed Playwright run, check `ss -ltnp | grep :8781` before the next one. Written into `contracts/testing.md` §5.
**Follow-up:** `contracts/testing.md`

## 2026-12-04 — The session log was stale after four committed tasks
**Agent:** Claude Opus 5.5 (Claude Code)
**Task context:** Resuming the Home Server pages plan (`docs/superpowers/plans/2026-12-04-home-server-pages.md`).
**What went wrong / was incorrect:** `memory/short-term/session.md` still ended at the 09:33 governance-scaffolding
entry, while the plan had been committed and Tasks 1–4 were done on `home-server-pages`. The real state had to be
rebuilt from `git log`, the plan's checkboxes and the working tree.
**Root cause:** The session note was written only at the end of a session, and the long session that did Tasks 1–4
was compacted before it reached its end.
**Correction applied:** Took the state from git and the plan, and wrote a session entry when this session stopped.
**Rule to add or update:** Update `session.md` at every committed plan task, not only when stopping: a compaction can
end a session's memory without ending the session.
**Follow-up:** `config/workflow.md` §5

## 2026-12-04 — Script before its tests: a guard went untested
**Agent:** Claude Opus 5.5 (Claude Code)
**Task context:** Plan Task 7, `tools/apply-home-setup.py`.
**What went wrong / was incorrect:** The script was written before `tools/test-apply-home-setup.py`, against the
plan's failing-test-first step. All tests passed at once, which proves little.
**Root cause:** The plan's interfaces were complete enough to write the code straight through.
**Correction applied:** Broke the script on purpose eight ways and ran the tests each time. Six breaks were caught; one
(a corner counting as touching) changes nothing visible because the exact-cover check already rejects it; one (no
exact-cover check) was missed. Added `test_empty_cells_beside_the_stocks_leave_the_clock_alone`, which now catches it.
**Rule to add or update:** When tests are written after the code, break each guard in turn and see a test fail before
calling the tests done.
**Follow-up:** `contracts/testing.md`

## 2026-12-04 — A bad input that two guards refuse tests neither
**Agent:** Claude Opus 5.5 (Claude Code)
**Task context:** Plan Task 6, `POST /api/ha/volume/{id}` (`HaVolumeApi`, `HomeAssistant.SetVolumeAsync`).
**What went wrong / was incorrect:** The gate tests were written first and passed, but breaking the parser to accept
a decimal comma (`NumberStyles.Number`) went unnoticed. The test case `"0,5"` was still refused: read with a thousands
separator it is 5, which the 0–1 range check refuses.
**Root cause:** The bad value was refused by two guards at once, so it checked neither the parser nor the range on
its own.
**Correction applied:** The case became `"0,1"`, which the parser alone refuses: read with a thousands separator it is
1, full volume. Ten guard breaks, ten caught.
**Rule to add or update:** For each guard, pick a bad input that only that guard refuses (here: one that would pass
the next check). Tests written first still need the guard-break run.
**Follow-up:** `contracts/testing.md` §2 already asks for the break run; this sharpens how to pick its inputs.

## 2026-12-04 — A "never" rule in the contract that upstream breaks fifteen times
**Agent:** Claude Opus 5.5 (Claude Code)
**Task context:** Reviewing the uncommitted Task 6 slider (`proj-ha.js`) before committing it.
**What went wrong / was incorrect:** `contracts/architecture.md` §3 said "No panel → agent call outside `api()`", and
`evaluations/code-quality.md` checked for it. The slider and the play key call `fetch(\`${API}/ha/…\`, { headers:
PANEL_HEADERS })`, which looked like a violation, but upstream does the same in about fifteen places (`pc.js` Home
Assistant toggle, Docker, apps, Discord, OBS; `console.js`, `steam-library.js`, `web.js`, `main.js` process kill).
**Root cause:** The rule was written from `api()`'s definition in `main.js` without searching for the callers that
don't use it.
**Correction applied:** Rewrote the rule (all calls go to `API` with `PANEL_HEADERS`; `fetch` is fine for a control POST
whose refusal text is shown), in `contracts/architecture.md` §1 and §3, `evaluations/code-quality.md` and pattern P9.
**Rule to add or update:** Before writing a "never" or "only through X" rule, grep for counterexamples in the code. A
rule the code breaks in many places is a wrong rule, not fifteen violations.
**Follow-up:** `contracts/architecture.md`, `evaluations/code-quality.md`, `memory/long-term/patterns.md` (P9)

## 2026-12-04 — Ledger and session log both stopped while Task 6 was half built
**Agent:** Claude Opus 5.5 (Claude Code)
**Task context:** Resuming the Home Server pages plan after another compaction.
**What went wrong / was incorrect:** `session.md` said Task 6 "waits for the owner; nothing of it is written", but the
tree held its finished code, tests, docs and decision file, uncommitted. The plan's ledger
(`.superpowers/sdd/2026-12-04-home-server-pages/progress.md`) had stopped even earlier, at Task 3, though Tasks 4–8
were committed. The state was rebuilt from file times, `git log` and the decision file.
**Root cause:** The rule to update `session.md` "after every committed plan task" doesn't cover a task that is
compacted before its commit. After the first compaction the ledger wasn't written at all.
**Correction applied:** Caught the ledger up (lines marked as reconstructed), re-showed RED and GREEN for Task 6, re-ran
its guard breaks, committed it, and wrote the session entry.
**Rule to add or update:** When a plan task starts, add one line to `session.md` ("Task N started at <sha>; owner
approval: …"), and after any compaction re-read the ledger and append what is missing before going on. Written into
`config/workflow.md` §5.
**Follow-up:** `config/workflow.md` §5

## 2026-12-04 — A fake Home Assistant that "dropped the call" still answered 200 OK
**Agent:** Claude Opus 5.5 (Claude Code)
**Task context:** Final-review fix pass of the Home Server pages plan: a test for the volume route's exception path.
**What went wrong / was incorrect:** The first fixture made the fake Home Assistant (an `HttpListener`) call
`ctx.Response.Abort()` to lose the answer. The new test then failed on HEAD exactly as it failed with the break
("Expected: BadGateway, Actual: OK"): the agent's call had succeeded, so the exception path never ran.
**Root cause:** Seen on Linux: .NET's managed `HttpListener` (also used on macOS) writes the response it has, a default
200 OK with no body, when the connection closes, `Abort()` included. Windows' http.sys listener wasn't tried.
**Correction applied:** The test saves the settings with Home Assistant at a closed loopback port
(`UsbLink.FreeLoopbackPort()`), so the call fails with "Connection refused (127.0.0.1:port)". RED with the break (that
text reached the phone), GREEN without it; committed as `2920fa7`.
**Rule to add or update:** To test a service that is down, point its address at a closed loopback port; don't use
`Abort()`. Read RED's failure text: a RED that fails the same way on HEAD is testing the fixture, not the guard.
Added to pattern P13.
**Follow-up:** `memory/long-term/patterns.md` (P13)

## 2026-12-04 — The touched-pages UI set missed a test that the demo's settings slowed down
**Agent:** Claude Opus 5.5 (Claude Code)
**Task context:** The finish gate of the Home Server pages plan, before offering merge or push.
**What went wrong / was incorrect:** The plan's UI set (8 spec files for the pages it touched) was green, but
`arabic-settings.spec.js:99` timed out. It types the whole settings JSON, and the branch's five demo pages made that
JSON 17% longer and the typing 44% slower (Chromium's text insertion slows more than linearly). Base 22.8 s, branch
29–31 s, limit 30 s.
**Root cause:** The UI set was chosen by the pages a change touches. A change to the demo's config reaches every spec
that opens `/settings/`, whatever page that spec is about.
**Correction applied:** Ran 24 more spec files that name a touched module, measured the timeout against the base and
against JSON size, and gave that test a 60 s budget as upstream's `panel.spec.js` does (`b29bcaf`).
**Rule to add or update:** When the demo's config changes (pages, projects, shortcuts), also run the specs that open
the settings page (`grep -l "goto('/settings/')" tools/ui-tests/*.spec.js`).
**Follow-up:** none
