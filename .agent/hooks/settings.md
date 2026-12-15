# Hooks and automation (intent)

This file says **what should happen automatically**. Each agent maps it to its own mechanism:

| Agent | Mechanism |
|---|---|
| Claude Code | `hooks` in `.claude/settings.json` (`PreToolUse`, `PostToolUse`, `Stop`). Note: `.claude/` is gitignored here, so hooks are per-machine |
| Codex / Gemini / Continue / Cline | Instructions in `AGENTS.md` / `GEMINI.md` / rules files that point here. Run the checks by hand |
| Cursor | `.cursor/rules/*.mdc` that reference these files |
| Aider | `.aider.conf.yml` `read:` entries for `.agent/agent.md` and `contracts/*`, plus `lint-cmd`/`test-cmd` |

None of these hook configs are installed yet. This is the specification. Installing one is a tooling change: ask the
user first.

## 1. Files that must never change without an evidence entry

| File / pattern | Why |
|---|---|
| `agent/PhoneBox.Agent/Lan.cs` (`AllowedOverLan`, `AuthorizeRequest`) | Decides what Wi-Fi and USB callers can reach |
| `agent/PhoneBox.Agent/UsbLink.cs`, `RequestGate.cs`, `BrowserGuard.cs`, `Pairing.cs` | Authentication and CSRF/DNS-rebinding defences |
| `AgentConfig.ToPublic()` in `Config.cs` | Everything in it reaches the phone |
| `Projects/ProjectClient.cs`, `McpReadClient.cs`, any reader's route list | GET-only, route-limited project transport |
| `Projects/ProjectsConfig.cs` `Redact`/`KeepKeys`, `MqttConfig.Redact`, Steam redaction in `GET /api/settings` | Write-only secrets |
| `AppPaths.cs` private-write helpers | Key files stay owner-only |
| `config.default*.json` (renamed or removed keys, changed defaults) | Users' settings migrate through these |
| `android/app/build.gradle.kts` (`minSdk`, `targetSdk`, signing) | Device support and release signing |
| `.github/workflows/*.yml`, `.github/actions/*` | Release integrity (SHA-pinned actions, attestations) |
| `PRIVACY.md` | Promise to users about outbound data |
| Any `*.csproj` / `package.json` / `build.gradle.kts` dependency line | New dependency |

Suggested Claude Code `PreToolUse` matcher for `Edit|Write`: if `tool_input.file_path` matches one of these, inject a
reminder: "protected file, evidence entry required (`.agent/hooks/settings.md` §1)".

## 2. Patterns that trigger an automatic evaluation run

| Change detected | Run |
|---|---|
| `agent/**/*.cs` | `~/.dotnet/dotnet test agent/PhoneBox.Agent.Tests --nologo` (the focused filter during work, full at the end) |
| A `MapGet/MapPost/MapPut/MapDelete/MapMethods/Map(` line added in `Program.cs` | The security part of `evaluations/code-quality.md` (audience, allow-list prefix check) |
| `android/app/src/main/assets/www/**` or `settings.html` | `npx playwright test syntax-level.spec.js` + the affected specs |
| `widgets.json`, `templates.json`, `locale-*.js`, `i18n.js`, `README*.md` counts, version files | `python3 tools/check-release.py` |
| `android/**/*.kt`, `*.kts` | `cd android && ./gradlew lintDebug testDebugUnitTest` (when the SDK is available) |
| `AgentStream.kt`, `BridgeClip.kt` | `python3 tools/test-agent-stream.py`, `python3 tools/test-bridge-checks.py` |
| `studio.css` | `npx playwright test studio.spec.js studio-ledger.spec.js` |
| `innerHTML` appears in a diff under `www/` or `settings.html` | Block: manual review required (anti-drift #5) |
| `UseShellExecute = true`, `Arguments =` (string form), or `cmd /c` / `sh -c` in a C# diff | Block: manual review required (anti-drift #4) |
| `??=`, `||=`, `&&=`, `#private` or `static {` in a `www/*.js` diff; `:is(`, `:where(`, `:has(` in a `www/*.css` diff | Block: Chromium 83 floor (anti-drift #9, ISSUE-014) |

## 3. Keywords in a commit message or PR description that require a learning entry

`fix`, `regression`, `revert`, `hotfix`, `workaround`, `wrong`, `broke`, `security`, `leak`, `race`, `flaky`,
`migrate`, `rename setting`, `upstream merge`. Each needs a `learning/lessons.md` entry (or a retrospective, for an
upstream merge) in the same change.

## 4. Pre-task checks

- `git status --short` and `git branch --show-current`. Don't start on `main`. Don't mix tasks into a dirty tree that
  holds someone else's uncommitted work; ask first.
- Read `memory/short-term/session.md` for red tests or unfinished work.
- Before a refactor: the affected suites must be green **before** you start (record the counts).
- Before touching a protected file (§1): announce it, and plan the evidence entry.
- Make sure the .NET SDK is reachable (`~/.dotnet/dotnet --version`). It isn't on `PATH` on the owner's Linux machine.

## 5. Post-task checks

- After any code change: `git diff --check` (whitespace, final newlines per `.editorconfig`).
- After C#: a build with no **new** warnings. The baseline is 4 `xUnit1031` in the tests and 0 in the agent.
- After JS: `syntax-level.spec.js`. No `innerHTML` with dynamic data.
- After anything reaching the phone: re-read `ToPublic()` and the route's JSON for secrets.
- Update `memory/short-term/session.md`, and write evidence/learning if triggered (`config/agent.json`).
- Never commit or push unless asked. Never stage `config.json`, keys, `.temp_files/`, `.ui-site/`, `ui-shots/`.
