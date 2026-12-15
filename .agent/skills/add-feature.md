# Skill: add a feature

Use this for anything new in PhoneBox: a widget, a setting, an integration, a project page, an endpoint, a panel
behaviour. Follow the steps in order.

1. **Confirm it fits the architecture.** Read `contracts/architecture.md` §1–§3. Answer in one line each:
   - Which layer owns it: agent service/monitor, `Projects/` reader, route in `Program.cs`, panel widget, Kotlin
     transport, settings page?
   - Does the phone send only ids (ADR-0002)? If the feature needs the phone to send text, a path or a URL, stop
     and escalate (`agent.md` §5).
   - Does it control the computer, start programs, record, or send data? Then it's **off by default** and **gated
     per widget** (`Widgets(enabledPagesOnly: true)` + an option in `widgets.json`).
   - Does it read only while something is on screen (ADR-0007)?
   - Does it need an upstream file edited, or can it live in new files (ADR-0010)?
   - CONTRIBUTING: new widgets, integrations, providers, or anything that changes how phone and agent talk should
     start as an issue or a design note. Ask the user whether one exists.

2. **Classify where it belongs.** Run `planner/task-classifier.md` and list the recipes that apply (often several:
   a project page = `new-project-source` + `new-widget` + `new-setting`).

3. **Check `memory/long-term/patterns.md`** and use the canonical pattern: P1 gated route, P4 setting, P5 write-only
   secret, P6 project reader, P7 monitor, P8 widget, P9 `api()`/`bridge`, P13/P14 tests.

4. **Make sure a recipe exists.** If no `tools/new-<entity>.md` covers this type and the type will recur, write one
   now, with a skeleton copied from the code you're about to write.

5. **Implement, following `contracts/code-style.md`**:
   - C#: `sealed` classes with primary constructors, errors as values (P2), cancellation rethrown (P3), structured
     logging with no secrets, owner-only writes for keys (P10), a version check and `IconCommit` for config writes (P11).
   - Panel: `h()`/`textContent` only, `tp()`/`t()`/`tc()` for text, Chromium 83 syntax, an empty state without
     `window.Android`, Studio styling in `studio.css`.
   - Settings: the key in all three `config.default*.json`, normalisation in `ConfigStore.Normalize`, the UI in
     `settings.html` with `data-bind`/`data-i18n`.
   - Privacy: a `PRIVACY.md` row for every new host. Say "opt-in" where the user switches it on.
   - Translations: new interface strings in `i18n.js`/`locale-*.js` (and `locale-zz-projects.js` for project pages).

6. **Write tests, following `contracts/testing.md`**:
   - xUnit for logic, gating, normalisation and redaction (real gate on real ports, real `ConfigStore` on a temp file,
     only the `HttpMessageHandler` stubbed).
   - Playwright for anything visible (`demo.js` mock + spec). For project widgets, cover sample/empty/refused ×
     landscape/upright.
   - Run them: the focused filter first, then the full suites for every layer touched.

7. **Run `evaluations/code-quality.md`.** Check each line, or mark it n/a with a reason.

8. **Record evidence** if any of `config/agent.json` → `require_evidence_for` matched (new dependency, allow-list
   change, `ToPublic` change, new outbound host, setting schema change, new project route…):
   `evidence/decisions/YYYY-MM-DD-<topic>.md`. When the feature is complete, write
   `evidence/validations/YYYY-MM-DD-<feature>.md` with the real test output.

9. **Update `memory/short-term/session.md`** (new entry on top). Also update `known-issues.md` if you found debt,
   and `patterns.md` if you created a reusable shape.

Then report: what changed for the user, files touched (new vs upstream-edited), tests run with their counts, anything
not verified (physical phone, Windows-only code), and whether a commit is wanted. Don't commit unasked.
