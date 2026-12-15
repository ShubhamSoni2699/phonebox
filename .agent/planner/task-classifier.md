# Task classifier

Match the prompt against the tables top to bottom. **Several rows can match, and every matching row applies.** A
security row always adds its checks on top of whatever skill runs. The domain rows use this project's own words.

## 1. Generic intent

| If the prompt contains... | Invoke skill / workflow |
|---|---|
| "add", "new", "create", "build", "support for" | `skills/add-feature.md` + the matching `tools/new-*.md` |
| "fix", "broken", "error", "crash", "doesn't show", "blank", "stuck", "regression" | `skills/fix-bug.md` |
| "refactor", "clean up", "extract", "split", "rename" | Read `contracts/*` first. Check `known-issues.md` ISSUE-009/ISSUE-002 (fork merge cost). Plan, then make a separate change with no behaviour change |
| "test", "coverage", "spec", "flaky" | `contracts/testing.md` (tiers, never-mock list, commands) |
| "migrate", "schema", "rename a setting", "default", "config format" | `evidence/decisions/` first, then `tools/new-setting.md` (migration in `ConfigStore.Normalize`) |
| "deploy", "release", "version", "bump", "tag", "APK", "installer", "winget", "scoop" | `config/workflow.md` §6 + `docs/RELEASING.md`. Never release unless asked |
| "upgrade", "dependency", "package", "NuGet", "npm", "Gradle" | `evidence/decisions/` (new dependency), `known-issues.md` ISSUE-008 |
| "review", "audit" | `evaluations/code-quality.md` + `contracts/security.md` §4 |

## 2. PhoneBox domain vocabulary

| If the prompt contains... | Invoke skill / workflow |
|---|---|
| "widget", "tile", "card", "panel", "page", "template", "Smart Stack" | `tools/new-widget.md` (catalogue `widgets.json`, `widgets/*.js`, `WIDGET_ICONS`, `demo.js`, README count) |
| "setting", "option", "Settings ›", "config.json", "toggle in settings" | `tools/new-setting.md` |
| "endpoint", "route", "API", "`/api/`" | `tools/new-endpoint.md` + `contracts/security.md` §1 (which listener can reach it?) |
| "Wi-Fi", "LAN", "Tailscale", "pairing", "USB", "adb", "tunnel", "allow-list", "token", "webhook key" | **Security-critical.** `contracts/security.md` + anti-drift #1. Evidence entry is mandatory |
| "shortcut", "macro", "command widget", "run", "launch", "kill", "control" | anti-drift #2, #4, #6 (ids only, `ArgumentList`, widget-gated, off by default) + `tools/new-endpoint.md` |
| "project page", "Projects", "Track-IT", "Cadence", "It's a Plan", "AI dev platform", "Export Invoice", "HA extras", "source", "reader" | `tools/new-project-source.md` + ADR-0009 (GET-only, route list, write-only key) |
| "project action", "write to <service>", "approve from the phone" | **Stop**: reserved design, not yet built (ADR-0009). Ask the user, then `evidence/decisions/` |
| "Studio", "theme", "look", "Ledger", "declutter", "style" | `studio.css` only (ADR-0010, anti-drift #10). UI tests `studio.spec.js`, `studio-ledger.spec.js`. Take screenshots at 780×360 and 360×780 |
| "monitor", "sensor", "sampler", "quota", "session", "AI sessions", "GPU", "battery", "media" | `tools/new-monitor.md` (demand-driven, ADR-0007) |
| "hook", "Claude Code hook", "Codex hook", "Cursor hook", "approval", "permission prompt", "replyOnStop" | `contracts/security.md` (reviewed text exceptions), `ClaudeHook.cs`/`CodexHook.cs`/…, `ApprovalStore`. Off by default |
| "privacy", "outbound", "API key", "third-party", "fetch from" | `PRIVACY.md` row required (anti-drift #7) + `evidence/decisions/` |
| "translation", "locale", "language", "i18n", "RTL", "Arabic" | `docs/DEVELOPMENT.md` §Translations: `i18n.js`, `locale-*.js`, `TrayStrings.*.resx`, `res/values-*/strings.xml`, `tools/sync-locales.py`, `i18n*.spec.js` |
| "old phone", "WebView", "Chromium 83", "Android 5", "minSdk", "compat" | anti-drift #9, `syntax-level.spec.js`, `./gradlew lintDebug` (NewApi fatal), ISSUE-001 |
| "settings page", "layout editor", "settings.html" | `X-Config-Version` check, no `innerHTML`. Playwright `settings-*.spec.js` |
| "demo", "web demo", "screenshot", "tour", "media.js" | `tools/pages/demo.js`, `python3 tools/demo-server.py`, `tools/ui-tests/media.js` |
| "upstream", "merge ersinkoc", "sync fork" | `known-issues.md` ISSUE-002 + a retrospective when done |
| "iOS", "iPhone", "XcodeGen" | `ios/PhoneBox`, `IosUsbBridge.cs`, `RequestGate.IsIosApp`. Early companion, ask about scope |
| "installer", "setup.sh", "setup.ps1", "systemd", "launchd", "autostart" | `tools/test-unix-*.py`, `tools/test-windows-*.ps1`. These run on CI matrix legs only |

## 3. Tie-breakers

- Bug wording + a new-feature request in one prompt: fix the bug first (`fix-bug.md`), as a separate change.
- If "add" lands on a security-critical row, the security row's evidence requirement applies before any code.
- If nothing matches, read `contracts/architecture.md` §1 to find the owning folder, then use `add-feature.md` or
  `fix-bug.md`.
