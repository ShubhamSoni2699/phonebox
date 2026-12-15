# Code-style contract

> Taken from the code as it is (2026-12-04), not from a style guide. When the code and this file disagree, the
> surrounding file's local style wins and this file gets a `learning/lessons.md` entry plus a fix.

## 1. Formatting (`.editorconfig`, the only formatter config in the repo)

| Files | Indent | Other |
|---|---|---|
| `*.cs`, `*.kt`, `*.kts`, `*.py` | 4 spaces | UTF-8, LF, final newline, trailing whitespace trimmed |
| `*.js`, `*.mjs`, `*.json`, `*.yml`, `*.yaml`, `*.csproj` | 2 spaces | same |
| `*.cmd`, `*.bat` | n/a | CRLF |
| `*.md` | n/a | trailing whitespace kept |

C# lines run long (~120–150 columns is normal in `Program.cs` and `Config.cs`). Don't re-wrap existing code.

## 2. Naming, with real examples

### C# (`agent/PhoneBox.Agent`, namespace `PhoneBox.Agent`, sub-namespace `PhoneBox.Agent.Projects`)

| Thing | Convention | Examples |
|---|---|---|
| Files | One main type per file, file = type name. Partial classes split by concern with a dot suffix | `ControlDeck.cs` + `ControlDeck.Hls.cs`, `ControlDeck.Leases.cs`; `QuotaMonitor.Grok.cs`; platform splits `AppCatalog.Linux.cs`, `OtherGames.Linux.cs`, `PhoneMic.Windows.cs` |
| Classes | PascalCase, `sealed` by default, primary constructors | `public sealed class PingMonitor(ConfigStore? config = null) : BackgroundService`; `internal sealed class RequestGate(int localPort, …)` |
| Samplers | `<Thing>Monitor` | `SystemMonitor`, `DockerMonitor`, `LlamaSwapMonitor` |
| Project readers | `<Service>Reader` + view records `<Service>View` | `CadenceReader`, `CadenceView`, `AgendaDay`, `GoalRow` |
| DTOs / results | `sealed record`, positional | `public sealed record ProjectTest(bool Ok, string Note, …)`; `internal sealed record PairClaim(string? Code)` |
| Methods | PascalCase verbs; async ends in `Async`; snapshots are `Snapshot()` | `ReadViewAsync`, `ProbeAsync`, `StatesAsync`, `Snapshot()`, `Status()` |
| Private fields | `_camelCase` | `_client`, `_connection`, `_snap`, `_samples` |
| Constants / static readonly | PascalCase | `MaxBytes = 4 * 1024 * 1024`, `RequestTimeout`, `DefaultHost`, `Wanted = TimeSpan.FromSeconds(90)` |
| Locals | camelCase, short when obvious | `cfg`, `ct`, `res`, `req`, `log` (these exact names recur in route lambdas) |
| Config properties | PascalCase in C#, serialised camelCase (`JsonNamingPolicy.CamelCase`) | `Display.WeekStart` ↔ `"weekStart"` |
| Tests | Class `<Subject>Tests`; method names are full English sentences in PascalCase | `TheTodayViewReusesItsSessionAndKeepsSevenAgendaDays`, `AToolOutsideTheReadListIsRefusedBeforeConnecting`, `InvalidPortsAreRejected` |

### JavaScript (`android/app/src/main/assets/www`, `tools/`)

| Thing | Convention | Examples |
|---|---|---|
| Files | kebab-case modules | `widgets/proj-cadence.js`, `widgets/projects-kit.js`, `widgets/prayer-times.js` |
| Widget types | kebab-case, project widgets prefixed by source | `water-intake`, `steam-library`, `cd-top3`, `tk-today`, `ip-cycle`, `ad-waiting`, `ei-ageing` |
| Widget root class | `.w-<type>` | `.w-cd-week`, `.w-water-intake` |
| Studio classes | short, `st-` prefix for components | `st-card`, `st-r2`, `st-meter`, `st-chip`; layout bits `ag-d`, `gl-r`, `kv` |
| Functions / vars | camelCase, arrow functions for helpers | `projectWidget`, `lineList`, `shortDay`, `chimeCtx` |
| Module constants | UPPER_SNAKE | `COLS`, `ROWS`, `WIDGET_ICONS`, `BRIDGE`, `DEFAULT_CFG`, `FALLBACK_PAGES` |
| Strings | single quotes, semicolons, template literals only when interpolating | |
| Spec files | `tools/ui-tests/<feature>.spec.js`; helpers without `.spec` | `projects.spec.js`, `time-progress.js` |

### Kotlin (`android/app/src/main/java/net/oxog/phonebox/deskpanel`)

PascalCase files, one top-level type each (`UsbProbe.kt`, `AgentLink.kt`), `internal object` for stateless helpers,
enum entries UPPER_SNAKE (`REACHABLE`, `REFUSED`, `STALLED`), KDoc `/** … */` explaining why.

## 3. Comments

- **Comments explain why, not what** (CONTRIBUTING). Typical: `// a control character (a stray newline from a paste)
  can't be part of a token, and would break the request header`.
- Reference the issue that forced a behaviour: `(#616)`, `(#710)`, `(#497)`. Keep these when editing nearby code.
- `/// <summary>` XML docs on public/internal members whose contract isn't obvious (security, concurrency, what
  reaches the phone). See `RequestGate`, `Program.RunShortcutForPhone`, `ToPublic`. Trivial members get none.
- Security-relevant routes say in a comment whether they're local-only or on the Wi-Fi list
  (`// Settings › General › OBS › Test (local only: deliberately not under /api/obs, …)`).
- Settings paths in comments use the UI path with `›`: `Settings › General › MQTT`.
- Write in English, plain words, full sentences. No banner comments except the existing route-section separators
  `// ---------------------------------------------------------------- phone panel API`.
- JS: `/** … */` above exported helpers with non-obvious behaviour (`api()`, `chime`, `en()`), `//` inline otherwise.

## 4. Error handling (the patterns actually used)

**C#: errors are values at service boundaries, and routes map them to HTTP:**

```csharp
app.MapPost("/api/docker/{id}/{action}", async (string id, string action, DockerMonitor docker) =>
    await docker.ActAsync(id, action) is { } error ? Results.BadRequest(new { error }) : Results.Ok(new { ok = true }));
```

- A service action returns `string?` (null = success) or a `(int Status, string? Error)` tuple. Routes answer
  `{ error }` with 400/403/404/409/429 and `{ ok = true }` on success.
- Typed failure exceptions exist where a state machine needs them: `ProjectFailure(state, message)` (state ∈
  `off|unreachable|refused|limited|unreadable`).
- Cancellation is rethrown, everything else becomes a user-safe message:
  `catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }` then `catch (Exception ex) { … }`.
- Samplers swallow and degrade: `catch { return null; }` (`PingMonitor.PingOnce`). A widget shows "no data", never a guess.
- **Exception text never reaches the phone** when it could carry configured commands or keys: see
  `Program.HintOrGeneric`, `SteamMonitor.Redact`. The detail goes to the agent log.
- Logging: `ILogger<T>` with structured templates (`"slow request: {Route} took {Ms} ms"`), `FileLoggerProvider` +
  single-line console. `LogCritical` only for "can't start". Never log keys, tokens, request URLs carrying text
  (dictation), or config bodies.

**JavaScript:**

- `api(path, method, timeout)` throws `Error('HTTP ' + status)` with `.status`, or `Error('timeout')`. Callers catch
  and show an empty or stale state.
- Native bridge and storage calls are wrapped: `try { bridge && bridge.haptic(); } catch (_) {}`.
- A promise that may lose a race gets `.catch(() => {})` so nothing surfaces as an unhandled rejection.
- Outside the app (no `window.Android`, i.e. the web demo and UI tests) widgets render an empty state, never throw.

**Kotlin:** catch the specific exception (`SocketTimeoutException`) and turn it into a result enum. Don't throw across
the JS bridge.

## 5. Imports and usings

- C#: `ImplicitUsings` is on. Explicit `using System.*;` lines come first, alphabetical (`System.Globalization`,
  `System.Net`, `System.Text.Json`, `System.Text.Json.Nodes`), then `using PhoneBox.Agent;` /
  `using PhoneBox.Agent.Projects;`, then third-party (`using Xunit;` last in tests). File-scoped namespaces
  (`namespace PhoneBox.Agent.Projects;`). Root-level test files often have no namespace; tests under `Projects/` use
  `PhoneBox.Agent.Tests.Projects`.
- JS widget modules import in this order: `../main.js` (core: `h`, `tp`, `tpv`, `api`, …), then
  `../registry.js` (`W`), then sibling helpers (`./projects-kit.js`, `./helpers.js`). Names inside braces sorted
  alphabetically.
- Kotlin: `package` line, then `android.*`, then `java.*`/`javax.*`, alphabetical, no wildcards.

## 6. Linters, analyzers, checks that act as style rules

| Tool | Where | Active rules |
|---|---|---|
| `.editorconfig` | repo root | as in §1 |
| C# compiler | csproj | `Nullable` enabled, `ImplicitUsings` enabled; release builds are expected to have **zero warnings** (audit 2026-11-10). No `TreatWarningsAsErrors`, no `dotnet format` in CI |
| Android lint | `android/app/build.gradle.kts` | `fatal += "NewApi"`; run `./gradlew lintDebug` |
| `syntax-level.spec.js` | Playwright | panel JS must not use logical assignment, private methods or class static blocks |
| `i18n*.spec.js`, `panel-strings.spec.js` | Playwright | interface text goes through `t()` / `tc()` / `tp()` and exists in the locale files |
| `tools/check-release.py` | CI `metadata` job | version agreement, widget/template counts in README, locale lists |
| CodeRabbit (`.coderabbit.yaml`) | PRs | per-path security rules (profile `chill`) |

No ESLint, Prettier, ktlint, detekt or Roslyn analyzer packages are configured. **Do not add one as a side effect of
another task.** That is a dependency decision (`config/agent.json` → `require_evidence_for`).

## 7. Text and commits

- All code, comments, UI text and commit messages in English. UI text is sentence case and plain (CONTRIBUTING).
- Commit subject: `Area: what changes`, e.g. `Projects: read a source only while its page is on screen`,
  `Studio: rows and bars for Home and AI quotas`. Upstream appends `(#issue) (#PR)`.
- Leave `CHANGELOG.md` and version numbers alone unless the user asks (maintainer's job per CONTRIBUTING).
