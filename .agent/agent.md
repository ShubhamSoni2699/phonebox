# PhoneBox — agent startup protocol

> Last reviewed: 2026-12-04. Read this file first in every session, before touching code.

## 0. Name clash: `.agent/` is not `agent/`

- `.agent/` (this folder) is the **governance layer**: markdown and JSON only, read by AI coding agents.
- `agent/` (no dot) is the **.NET 10 desktop agent**, the product's server (`agent/PhoneBox.Agent/`).

Never put runtime code in `.agent/`. When a task says "the agent", it means `agent/PhoneBox.Agent` unless it is
plainly about these governance files.

## 1. Load sequence (in this order, every session)

1. `.agent/agent.md`: this file (protocol, anti-drift rules, escalation).
2. `.agent/contracts/architecture.md`, then `code-style.md`, `security.md`, `testing.md`. These are hard rules.
3. `.agent/memory/long-term/architecture-decisions.md`, `patterns.md`, `known-issues.md`
4. `.agent/memory/short-term/session.md`: where the last session stopped.
5. `.agent/config/agent.json` and `.agent/config/workflow.md`: thresholds, evidence triggers, definition of done.
6. Classify the task with `.agent/planner/task-classifier.md` and follow `.agent/planner/execution-flow.md`.

Also read the repository's own rule books when the task touches their area. They are the source the contracts
summarise, and they win if a contract here has drifted:

- `CONTRIBUTING.md`: security model, privacy, settings/widgets/phone-app rules, tests
- `.coderabbit.yaml`: per-path review rules (note the minSdk drift in `known-issues.md` ISSUE-001)
- `docs/DEVELOPMENT.md`: architecture diagram, commands, source layout, translations
- `docs/superpowers/specs/2026-12-01-project-pages-studio-design.md`: the fork's Projects + Studio design record

## 2. What this project is

PhoneBox turns a spare Android phone (and, in early form, an iPhone) into a desk panel for a Windows, Linux or macOS
computer. A .NET 10 ASP.NET Core minimal-API **agent** runs on the computer, listens on `127.0.0.1:8765`, samples
system, media, AI-session, quota, calendar, Docker, Home Assistant and other sources, runs shortcuts the user defined
on the computer, and serves a settings page. The phone app (Kotlin, `net.oxog.phonebox.deskpanel`) hosts a WebView
**panel** written as plain ES modules (`android/app/src/main/assets/www`). It reaches the agent through an
`adb reverse` USB tunnel or a paired, pinned-TLS Wi-Fi/Tailscale port. This checkout is a **fork**
(`ShubhamSoni2699/phonebox`) of `ersinkoc/phonebox`. On top of upstream 0.10.3 it adds read-only **project pages**
(Track-IT, AI dev platform, Cadence, It's a Plan, Home Assistant extras, Export Invoice) and the **Studio** theme.

## 3. Map of `.agent/`

| Path | Controls |
|---|---|
| `agent.md` | Startup order, anti-drift rules, escalation |
| `contracts/architecture.md` | Layer boundaries, data flow, forbidden patterns |
| `contracts/code-style.md` | Naming, comments, error handling, imports, linters as found in the code |
| `contracts/security.md` | Ports and keys, secrets, input validation, OWASP items, known gaps |
| `contracts/testing.md` | Test tiers, what must be tested, what must never be mocked, commands |
| `config/agent.json` | Machine-readable calibration: stack, thresholds, evidence/learning triggers |
| `config/workflow.md` | Task lifecycle, conflicts, auto-save rules, definition of done |
| `memory/long-term/` | Architecture decisions, canonical patterns with real code, known issues |
| `memory/short-term/session.md` | Hand-off between sessions (newest entry on top) |
| `planner/` | Keyword → skill routing, and the standard execution loop |
| `tools/new-*.md` | Checklists + real skeletons for recurring file types |
| `skills/` | Multi-step procedures: add a feature, fix a bug |
| `hooks/settings.md` | Intended pre/post-task automation, mapped per agent tool |
| `evaluations/code-quality.md` | Checklist to run before calling any task done |
| `learning/` | Append-only lessons, improvements, retrospectives |
| `evidence/` | Append-only dated decisions, benchmarks, validations |

## 4. Anti-drift rules: hard stops

These hold whatever the user asks. Breaking one requires the escalation in §5.

1. **Never add a path to `Lan.AllowedOverLan` (`agent/PhoneBox.Agent/Lan.cs`) or `UsbLink.Allowed` without an
   evidence entry** saying why the phone needs it. Both decide what a phone (or anyone holding the Wi-Fi key) can reach.
2. **The phone sends ids, never commands, file paths or URLs.** No endpoint may take a command, path or URL from a
   request and act on it. The only exceptions are the reviewed ones listed in `contracts/security.md`.
3. **Secrets never leave the computer.** Nothing secret goes into `AgentConfig.ToPublic()` (Smart Stack children
   included), log lines, error text that reaches the phone, or `GET /api/settings` (keys stay write-only:
   `ProjectsConfig.Redact`, `MqttConfig.Redact`, Steam key redaction).
4. **Processes start with `ProcessStartInfo.ArgumentList`, never through a shell and never with request text.** They
   are killed on timeout and on cancel.
5. **No `innerHTML` with data from the agent, a widget option or the network**, in the panel or in `settings.html`.
   Build DOM with `h()` / `textContent`.
6. **Anything that controls the computer is gated per widget** with `Widgets(enabledPagesOnly: true)` and is off by
   default.
7. **Every new outbound host gets a row in `PRIVACY.md`**: host, what is sent, how to turn it off.
8. **Project clients stay GET-only** (Cadence: MCP `initialize` plus the read-tool list) to a fixed route list. No
   project write or action route exists until the reserved `POST /api/projects/{id}/actions/{name}` design is done.
9. **Panel JavaScript must parse on Chromium 83.** No `||=`/`&&=`/`??=`, no private `#methods`, no class static
   blocks (`tools/ui-tests/syntax-level.spec.js`). In CSS, no new `:is()`/`:where()`/`:has()`: the rule is dropped
   below Chromium 88 (ISSUE-014). Android calls above `minSdk` need a `Build.VERSION` check.
10. **Fork hygiene: do not edit upstream `style.css` for Studio.** Studio lives in `www/studio.css` under
    `body[data-theme="studio"]`. Keep fork-only work in new files where possible (see ADR-0010).
11. **Never refresh the Claude OAuth token**: it is read-only for the agent.
12. **Do not commit or push unless the user asks**, and never commit `config.json`, keys, `.jks`/`.keystore`/`.p12`,
    or anything under `.temp_files/`, `.claude/`, `.config/`, `.local/`.
13. **Evidence and learning files are append-only.** Never delete or rewrite a past entry. Correct it with a new dated one.
14. **Don't change behaviour users rely on** (rename a setting, remove a choice, change a default) without migrating
    existing settings in `ConfigStore.Normalize`.

## 5. Escalation: when a user instruction conflicts with a contract

1. Stop before writing code that breaks the contract.
2. Name the conflict: quote the rule (file and number) and the instruction, and give the concrete risk (for example,
   "this exposes `/api/settings` over Wi-Fi, so anyone with the webhook key could read config").
3. Offer the closest compliant route, if one exists.
4. Go ahead with the breaking version only after the user explicitly confirms the override in this session. Then:
   - write `evidence/decisions/YYYY-MM-DD-<topic>.md` recording the override and who confirmed it;
   - add a `learning/lessons.md` or `improvements.md` entry if the contract itself should change;
   - update the contract in the same change, so the rule and the code agree again.

A user's earlier approval does not carry over to a new override. Each one is confirmed on its own.
