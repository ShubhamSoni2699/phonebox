# Task lifecycle

## 1. Conflicting instructions

Precedence, highest first:

1. Anti-drift rules in `.agent/agent.md` §4 and the hard rules in `contracts/*`
2. The repository's own rule books: `CONTRIBUTING.md`, `SECURITY.md`, `.coderabbit.yaml` (the source the contracts
   summarise; if they disagree with a contract, the rule book wins and the contract gets fixed and gets a lessons entry)
3. The user's explicit instruction in this session
4. `memory/long-term/patterns.md` and `tools/*` recipes
5. The agent's own judgement

**A contract beats a user request.** When they collide, follow `agent.md` §5: state the conflict, offer the compliant
route, and wait for an explicit override before acting. Then record it in `evidence/decisions/`.

Two rule books can also disagree with each other. Example: `minSdk` is 21 in `build.gradle.kts`, 24 in
`.coderabbit.yaml`, and 28 in `docs/FULL-SYSTEM-AUDIT.md`. **The build file is the truth.** Say which source you
followed.

## 2. Ask, or proceed with best judgement

**Ask first** when:

- the change adds a phone-reachable path, a per-widget control, an outbound host, or anything in `ToPublic()`;
- a setting would be renamed, removed or change its default (users rely on it, so it needs a migration);
- it touches the fork/upstream boundary (editing an upstream file where a new file would do, or merging upstream);
- the task could mean two different products (for example "add Notion to projects": a read-only source, or actions?);
- a project's API shape is unknown and no fixture or service source is available (don't guess fields; the design
  anti-goal is "a card that shows a guess");
- the user hasn't said whether to commit, branch, or open a PR.

**Proceed** when the task fits an existing recipe in `tools/`, stays inside one layer, adds no new dependency, and
has an obvious test. In that case, mention any small judgement calls in the final report.

## 3. Memory auto-save rules (`config/agent.json` → `auto_save_memory: true`)

| Trigger | Write to |
|---|---|
| Session ends, finished or not | `memory/short-term/session.md`: new entry **on top**, older ones kept below |
| A non-obvious structural choice is made or discovered | `memory/long-term/architecture-decisions.md` (new ADR number) |
| A reusable shape is used twice, or a better one replaces an old one | `memory/long-term/patterns.md`, plus `learning/improvements.md` |
| Tech debt, a fragile area or a doc drift is found | `memory/long-term/known-issues.md` (next `ISSUE-NNN`) |
| An issue is fixed | Mark the known-issues entry **Resolved YYYY-MM-DD** in place (keep the text) |
| Anything listed in `require_evidence_for` | `evidence/decisions/YYYY-MM-DD-<topic>.md` |
| A feature is considered done | `evidence/validations/YYYY-MM-DD-<feature>.md` |
| A timing/size measurement informs a choice | `evidence/benchmarks/YYYY-MM-DD-<test>.md` |
| A mistake, wrong assumption, or out-of-date contract | `learning/lessons.md` (append) |
| A milestone (a multi-commit feature, a release, an upstream merge) | `learning/retrospectives/YYYY-MM-DD-<topic>.md` |

Each entry carries a `YYYY-MM-DD` date and the agent's name (for example `Claude Opus 5.5 (Claude Code)`,
`Codex`, `Gemini CLI`). `evidence/` and `learning/` are append-only.

## 4. Definition of done (all must hold before a task is closed)

1. The change does what was asked, and nothing unrequested rode along (one change per PR, < ~800 changed lines
   outside tests).
2. Relevant tests were added or updated (`contracts/testing.md` §2), and these pass:
   - `~/.dotnet/dotnet test agent/PhoneBox.Agent.Tests --nologo`, when anything in `agent/` changed;
   - `npx playwright test` (at least the affected specs, plus `syntax-level.spec.js`), when `www/`, `settings.html`
     or `demo.js` changed;
   - `python3 tools/check-release.py`, when widgets, templates, locales, README counts or versions changed;
   - `./gradlew lintDebug assembleDebug testDebugUnitTest`, when `android/` changed (or say it couldn't run);
   - `git diff --check`.
3. `evaluations/code-quality.md` was run and every line is checked or explicitly marked n/a with a reason.
4. Security and privacy were handled: allow-list, `ToPublic`, `PRIVACY.md` row, off by default, widget-gated, as
   applicable.
5. Docs were updated where users see the change: `docs/GUIDE.md`, `docs/PROJECTS.md`, `README.md` counts, settings
   text and translations. `CHANGELOG.md` and versions only if the user asks.
6. Evidence was written if `config/agent.json` requires it.
7. `memory/short-term/session.md` was updated, and learning was captured if triggered.
8. The final report says what was run, with real results. A check that couldn't run is named as not run, never
   implied as passed.

## 5. Partial completion

Also write or update the `session.md` entry after every committed plan task, not only when stopping: a long session
can be compacted before it reaches its end (lesson 2026-12-04).
When a plan task starts, add one line to it as well ("Task N started at <sha>", with the owner's approval if the task
needed one), so a compaction before the commit still leaves a trace. After any compaction, re-read the plan's ledger and
append what is missing before going on (lesson 2026-12-04, "Ledger and session log both stopped").

When stopping before done, for any reason, write a `session.md` entry with **Status: in-progress** and:

- what is done, as files and behaviours, with what was verified and how;
- what isn't done, and why (blocked on the user, a failing test, a missing credential, out of time);
- the exact first command or file to open next session;
- uncommitted state: branch, `git status --short` summary, and any stash or temp file location;
- any test that was red when you stopped, with its name and the first line of the failure.

Never leave a half-applied security change (for example, a route added but its gate test missing). Revert it, or
finish the gate first.

## 6. Branches and releases

- Work on a topic branch, never directly on `main`. Current fork branches: `main`, `projects-studio`, `studio-ledger`,
  `ai/work` (an old draft, left untouched).
- Commit and push only when the user asks. Commit subject `Area: what changes`.
- Releases follow `docs/RELEASING.md`: bump `PhoneBox.Agent.csproj` `<Version>` and `android/app/build.gradle.kts`
  `versionName`/`versionCode` together, then `scripts/release.ps1` dispatches the gated workflow. Never run a
  release unless asked.
- Upstream sync: there's no `upstream` remote configured yet (ISSUE-002). Treat an upstream merge as its own task,
  with a retrospective.
