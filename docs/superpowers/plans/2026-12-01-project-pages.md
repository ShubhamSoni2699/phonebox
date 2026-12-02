# Project pages Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Seven read-only PhoneBox pages (Track-IT Stocks, Track-IT Cash, AI dev platform, Cadence, It's a Plan, Home Assistant, Export Invoice hidden) fed by agent-side project readers, drawn with Studio components.

**Architecture:** The agent gets a `Projects/` folder: a guarded HTTP client (GET to a route list only), one reader per source that maps the service's answer to a small display view, and `ProjectsHub`, which reads a source only while a phone has asked for it in the last 90 s and one of its widgets is on an enabled page, and keeps the last good view with its time. The panel polls `GET /api/projects/{id}` while a page needing that source is on screen and renders 37 widgets from `www/widgets/proj-*.js`. Keys live in `config.json` under `projects`, write-only from Settings, never in `ToPublic()` or logs.

**Tech Stack:** .NET 10 / ASP.NET Core minimal APIs (`agent/PhoneBox.Agent`), xunit (`agent/PhoneBox.Agent.Tests`), plain ES modules in the Android WebView (`android/app/src/main/assets/www`), the demo server (`tools/pages/demo.js`), Playwright (`tools/ui-tests`).

**Spec:** `docs/superpowers/specs/2026-12-01-project-pages-studio-design.md`. Mock-up with every widget's markup and sample data: `docs/superpowers/specs/2026-12-01-project-pages-studio-mockup.html` (the arrays `stocks`, `cashp`, `aidev`, `cadence`, `plan`, `ha`, `invoice` in its script). Depends on the Studio plan (`docs/superpowers/plans/2026-12-01-studio-theme.md`) Task 2 for the `st-*` classes; agent Tasks 1–10 do not.

## Global Constraints

- Every project client sends GET only, to its fixed route list; Cadence sends MCP `initialize`, `notifications/initialized` and `tools/call` for `get_today`, `get_agenda`, `get_goals`, `get_scorecard` only.
- No redirects followed; HTTPS, or HTTP to a loopback address only; 20 s timeout; 4 MB body cap; `If-None-Match` with the last ETag.
- A key never appears in `ToPublic()`, `/api/settings` responses, a log line, a snapshot `note`, or an exception message the panel sees.
- The hub reads a source only while (a) a widget of that source's types is on an enabled page and (b) a phone asked for it within the last 90 s. Export Invoice's page is added disabled, so it makes no calls.
- Snapshot JSON: `{ id, state, at, note, keyEnds, data }`, camelCase, `state` ∈ `ok | loading | off | unreachable | refused | limited | unreadable`.
- A card never shows a guess: when `data` is null it shows its state line; when the state is not `ok` and data exists it shows the data dimmed with "as of <time>".
- Money pages (`tk-*`, `ei-*`) start masked (`₹ ••••`); the eye reveals for 10 minutes, or until the panel goes idle or to the night screen; percentages always show.
- Indian formats: `₹42,500`, `₹22.37 L` (≥ 1 lakh), `₹1.20 Cr` (≥ 1 crore), minus as `−` (U+2212) before the ₹.
- IST (`Asia/Kolkata`) decides "today" for Track-IT and Export Invoice, whatever the laptop's zone.
- Accents: Track-IT `#0e9fb3`, AI dev `#9887ef`, Cadence `#e76624`, It's a Plan `#338ced`, Home Assistant `#d28e05`, Export Invoice `#e24d8b`.
- The tailnet host name is never written into the repository; Settings derives it from the Home Assistant address.
- Panel text goes through `tp()` in English; no locale files change. Commits go on `projects-studio`; nothing is pushed.

## Review Focus

- The laptop sleeps or leaves the tailnet, then comes back: cards keep the last numbers dimmed with their time, then recover without a panel reload. Test: Task 4 (`StaleThenRecovers`) and Task 11 (stale render).
- A key expires or is revoked mid-day (401/403): the card says the key was refused and where to fix it, keeps the last numbers dimmed, and the hub stops calling for 10 minutes instead of every tick. Test: Task 4 (`RefusedBacksOffTenMinutes`).
- A service changes its answer (a field renamed, as It's a Plan did 1.7 → 1.11): state `unreadable`, no zeros. Test: each reader task has `MissingFieldIsUnreadable`.
- Number formatting at the edges: 0, 99,999 → 1 lakh, 99.99 L → 1 crore, negatives, null. Test: Task 11 (`inr` cases).
- An account with nothing in it (no holdings, no spending in 30 days, no decisions, no issues): every card shows its empty line, never blank or `NaN`. Test: each page task renders its `empty` sample.

## Implementation notes

- The hub tracks each source’s address and key. A change clears that source’s snapshot and retry state. Unrelated settings saves preserve the refresh interval and `Retry-After`. Hub fixtures use a catalogued widget and a second enabled page to exercise the normal config loader.
- Cadence accepts the empty MCP notification acknowledgement and keeps the negotiated session and protocol headers. The four allowed tools do not report a waiting review. It’s a Plan reads started and unstarted issues separately. Its notification and initiative responses use paged objects, and the initiatives route uses the project ref.
- The new Home Assistant widget types participate in the state read list. The existing `ha` type authorizes switching. Export Invoice uses the receivables summary and five due-date buckets when present, with a three-bucket invoice-age fallback.
- The panel uses Studio’s `.amt` and `st-hd` components. It retains the last view on agent disconnect and stops polling on the night screen. Both page creation paths preserve upright placement and the Invoice template’s disabled default. The Playwright page coverage lives in `tools/ui-tests/projects.spec.js`.

---

### Task 1: Toolchain, keys and fixtures

**Files:**
- Create: `agent/PhoneBox.Agent.Tests/Projects/Fixtures/<source>/<name>.json` for sources `trackit`, `aidev`, `cadence`, `itsaplan`, `ha`, `invoice`
- Create: `agent/PhoneBox.Agent.Tests/Projects/Fixtures.cs`
- Modify: `agent/PhoneBox.Agent.Tests/PhoneBox.Agent.Tests.csproj` (`<None Include="Projects/Fixtures/**" CopyToOutputDirectory="PreserveNewest" />`)
- Modify: `docs/superpowers/specs/2026-12-01-project-pages-studio-design.md` (record the settled open facts)

**Interfaces:**
- Produces: `static class Fixtures { public static string Read(string source, string name); }` reading `Projects/Fixtures/{source}/{name}.json` beside the test assembly. Fixture names used by later tasks: `trackit/{analytics,holdings,me,dashboard,categories,transactions,accounts}` plus `trackit/analytics-empty`, `trackit/holdings-empty`, `trackit/dashboard-empty`; `aidev/{state,usage,state-empty}`; `cadence/{initialize,get_today,get_agenda,get_goals,get_scorecard,today-empty}` (each the full JSON-RPC response body); `itsaplan/{me,issues,notifications,unread,projects,initiatives,cycles,issues-empty}`; `ha/{states,history}`; `invoice/{facts,facts-empty}`; `common/{error-401,error-429}`.

- [ ] **Step 1: Install the .NET 10 SDK** if `dotnet --list-sdks` shows none: `curl -fsSL https://dot.net/v1/dotnet-install.sh -o "$TMPDIR/dotnet-install.sh" && bash "$TMPDIR/dotnet-install.sh" --channel 10.0 --install-dir "$HOME/.dotnet"`, then `export PATH="$HOME/.dotnet:$PATH"`.

- [ ] **Step 2: Record the baseline.** Run: `dotnet test agent/PhoneBox.Agent.Tests` and `cd tools/ui-tests && npm ci && npx playwright install chromium && npx playwright test`. Expected: both pass; note the counts in the task report.

- [ ] **Step 3: Ask the owner to create the keys** (they need each app's UI): Track-IT Settings › Developer API › Create key "PhoneBox", scopes `stocks` and `cash`, 1 year; It's a Plan Account settings › API keys › New key "PhoneBox", 365 days; Home Assistant: a non-admin user `phonebox` and its long-lived token; Export Invoice Settings › Developers › API keys, Live, Read reports only. On home-server, with the owner's go-ahead: `cadence token create --name "PhoneBox" --access read`. The AI dev token is the existing dashboard token. Keys go only into the laptop agent's config later (Task 19); never into this repository or a fixture.

- [ ] **Step 4: Write the fixtures** without waiting for the keys, from each service's own source of truth, using made-up values in the shapes shown there: Track-IT from `~/Programming/track-it-3.0-fix/docs/api/openapi.v1.json` (wrap each `data` in `{ data, meta, requestId }`; make `monthly.unrealisedPnl` periods `MMM yyyy` and `monthly.currentValue` periods `yyyy-MM`, as Track-IT's service produces them); AI dev by a live capture on home-server from `http://127.0.0.1:8766/api/state?view=dashboard` and `/api/usage` with the dashboard token, then replacing every project name, title, account label and id with invented ones; Cadence from its tool handlers in `~/cadence` (find with `grep -rn "get_today" ~/cadence/src`); It's a Plan from the 1.11 server in `~/itsaplan-recovery/20261116-upgrade-1.11.0` (routes and serializers) and the client types in `~/cadence/src/server/itsaplan/schemas.ts`; Home Assistant from its REST docs (`/api/states` list including `person.*`, `media_player.*`, `update.*` with state `on`, a `sensor` with `device_class: battery` at 12, one `unavailable` entity, `sensor.backup_last_successful_automatic_backup`; `/api/history/period` with `minimal_response`); Export Invoice from `~/Programming/export-invoice` (`grep -rn "dashboard/facts" ~/Programming/export-invoice --include=*.ts`). Every `*-empty` fixture is the same shape with empty arrays and zero totals.

- [ ] **Step 5: Settle the open facts** and write them into the spec's Sources section: It's a Plan 1.11's active-cycle route (start from `/cycles?status=active`, which Cadence's 1.7 client used, and confirm in the 1.11 server); that Track-IT's `todaysChange` per holding is the position's ₹ change (`data-api/dto/stocks.ts` maps `todaysChangeAmount`); the AI dev state fields for project mode, pending decisions, running jobs, queue counts and finished-today tasks.

- [ ] **Step 6: Write `Fixtures.cs`,** add the csproj item, and run `dotnet test agent/PhoneBox.Agent.Tests`. Expected: PASS, same count as Step 2.

- [ ] **Step 7: Commit.**

```bash
git add agent/PhoneBox.Agent.Tests/Projects agent/PhoneBox.Agent.Tests/PhoneBox.Agent.Tests.csproj docs/superpowers/specs/2026-12-01-project-pages-studio-design.md
git commit -m "Projects: fixtures for the six sources"
```

### Task 2: Projects config with write-only keys

**Files:**
- Create: `agent/PhoneBox.Agent/Projects/ProjectsConfig.cs`
- Modify: `agent/PhoneBox.Agent/Config.cs:73` (property `public ProjectsConfig Projects { get; set; } = new();` with a doc comment saying the keys never go to the phone), `Config.cs:1189` area (call `ProjectsConfig.Normalize(c.Projects ??= new())`)
- Modify: `agent/PhoneBox.Agent/Program.cs:447` (`ProjectsConfig.Redact(settings);` after `MqttConfig.Redact`) and `:470` (`if (ProjectsConfig.KeepKeys(proposed, cfg.Get().Projects)) body = JsonSerializer.Serialize(proposed, ConfigStore.WriteOpts);`)
- Test: `agent/PhoneBox.Agent.Tests/Projects/ProjectsConfigTests.cs`

**Interfaces:**
- Produces:

```csharp
namespace PhoneBox.Agent.Projects;
public sealed class ProjectConnection { public string? Url { get; set; } public string? Key { get; set; } public string? KeyEnds { get; set; } }
public sealed class ProjectsConfig
{
    public ProjectConnection TrackIt { get; set; } = new() { Url = "https://track-it-3-0.vercel.app/api/v1" };
    public ProjectConnection AiDev { get; set; } = new();
    public ProjectConnection Cadence { get; set; } = new();
    public ProjectConnection ItsAPlan { get; set; } = new();
    public ProjectConnection Invoice { get; set; } = new() { Url = "https://api.exportinvoice.in" };
    public IEnumerable<(string Id, ProjectConnection C)> All();   // ids: trackit, aidev, cadence, itsaplan, invoice
    internal static void Normalize(ProjectsConfig p);              // trim; Url TrimEnd('/'); blank → null; KeyEnds must parse as yyyy-MM-dd or becomes null
    internal static void Redact(System.Text.Json.Nodes.JsonObject settings);   // each connection: remove "key", add "keySet": bool, "keyHint": "…" + last 4 chars or null
    internal static bool KeepKeys(AgentConfig? proposed, ProjectsConfig stored); // a connection sent without "key" (null) keeps the stored key when its Url is unchanged; "" clears it
}
```

- [ ] **Step 1: Write the failing tests** in `ProjectsConfigTests.cs`:

```csharp
[Fact] public void DefaultsPointAtTheInternetServicesOnly()
{ var p = new ProjectsConfig(); Assert.Equal("https://track-it-3-0.vercel.app/api/v1", p.TrackIt.Url); Assert.Null(p.AiDev.Url); Assert.Null(p.ItsAPlan.Url); }

[Fact] public void RedactLeavesOnlyAHint()
{
    var c = new AgentConfig(); c.Projects.TrackIt.Key = "trk_live_abcdefa1b2";
    var node = JsonSerializer.SerializeToNode(c, ConfigStore.WriteOpts)!.AsObject();
    ProjectsConfig.Redact(node);
    var t = node["projects"]!["trackIt"]!.AsObject();
    Assert.False(t.ContainsKey("key")); Assert.True((bool)t["keySet"]!); Assert.Equal("…a1b2", (string?)t["keyHint"]);
    Assert.DoesNotContain("trk_live_", node.ToJsonString());
}

[Fact] public void SaveWithoutKeyKeepsItForTheSameAddressOnly()
{
    var stored = new ProjectsConfig(); stored.TrackIt.Key = "k1"; stored.AiDev.Url = "https://a:8443"; stored.AiDev.Key = "k2";
    var proposed = new AgentConfig(); proposed.Projects.AiDev.Url = "https://b:8443";
    ProjectsConfig.KeepKeys(proposed, stored);
    Assert.Equal("k1", proposed.Projects.TrackIt.Key); Assert.Null(proposed.Projects.AiDev.Key);
}

[Fact] public void EmptyKeyClears() { /* proposed TrackIt.Key = "" → after KeepKeys and Normalize, Key is null */ }

[Fact] public void KeysNeverReachThePhone()
{
    var c = new AgentConfig(); c.Projects.ItsAPlan.Key = "itp_secret_zz99";
    Assert.DoesNotContain("itp_secret_zz99", JsonSerializer.Serialize(c.ToPublic()));
}
```

- [ ] **Step 2: Run them to see them fail.** Run: `dotnet test agent/PhoneBox.Agent.Tests --filter ProjectsConfigTests`. Expected: FAIL (type missing).

- [ ] **Step 3: Implement `ProjectsConfig`** and the Config.cs / Program.cs edits.

- [ ] **Step 4: Run the tests.** Same command, then the whole suite. Expected: PASS.

- [ ] **Step 5: Commit.**

```bash
git add agent/PhoneBox.Agent/Projects/ProjectsConfig.cs agent/PhoneBox.Agent/Config.cs agent/PhoneBox.Agent/Program.cs agent/PhoneBox.Agent.Tests/Projects/ProjectsConfigTests.cs
git commit -m "Projects: a config section whose keys are write-only"
```

### Task 3: The guarded project client

**Files:**
- Create: `agent/PhoneBox.Agent/Projects/ProjectClient.cs`
- Test: `agent/PhoneBox.Agent.Tests/Projects/ProjectClientTests.cs`

**Interfaces:**
- Produces:

```csharp
public sealed class ProjectFailure(string state, string note, TimeSpan? retryAfter = null) : Exception(note)
{ public string State { get; } = state; public TimeSpan? RetryAfter { get; } = retryAfter; }   // state: unreachable | refused | limited | unreadable

public sealed class ProjectClient
{
    // routes: allowed path prefixes relative to baseUrl, e.g. "/stocks/analytics"; "{key}" matches one path segment
    public ProjectClient(string name, string baseUrl, IReadOnlyDictionary<string, string> headers, IReadOnlyList<string> routes, HttpMessageHandler? handler = null);
    public Task<JsonDocument> GetJsonAsync(string relativePathAndQuery, CancellationToken ct);
    // MCP only: POST of a JSON-RPC body to baseUrl itself; returns the JSON-RPC message (reads application/json or the first "data:" of text/event-stream) and the response headers
    internal Task<(JsonDocument Body, HttpResponseHeaders Headers)> PostRpcAsync(string json, IReadOnlyDictionary<string, string>? extraHeaders, CancellationToken ct);
}
```

Behaviour: the constructor throws `ArgumentException` unless `baseUrl` is `https://…`, or `http://` to `localhost`, `127.0.0.0/8` or `::1`. A path not matching a route throws `ProjectFailure("unreadable", "<name>: route not allowed")` before any request. The handler is `SocketsHttpHandler { AllowAutoRedirect = false }` unless one is injected; timeout 20 s; ETag cache per path (304 → the cached body). Status map: 2xx → body; 304 with cache → cached body; 3xx → `unreachable` "<name> redirected; check the address"; 401/403 → `refused` "<name> refused the key"; 429 → `limited` with `Retry-After`; 5xx, timeouts, `HttpRequestException` → `unreachable` "<name> is not answering"; body over 4 MB or invalid JSON → `unreadable` "Can't read <name>'s answer". Notes are built only from `name` and fixed text: never from the URL, the exception message or headers.

- [ ] **Step 1: Write the failing tests** with a stub handler (`sealed class Stub(Func<HttpRequestMessage, HttpResponseMessage> f) : HttpMessageHandler`, counting calls):

```csharp
[Fact] public async Task OnlyListedRoutesAreRequested()
{ var stub = Ok("{}"); var c = Client(stub, routes: ["/stocks/holdings"]);
  var e = await Assert.ThrowsAsync<ProjectFailure>(() => c.GetJsonAsync("/cash/transactions", default));
  Assert.Equal("unreadable", e.State); Assert.Equal(0, stub.Calls); }

[Fact] public async Task EverythingSentIsGet() { /* two GetJsonAsync calls → every request.Method == HttpMethod.Get */ }

[Fact] public async Task RedirectIsNotFollowed() { /* stub returns 302 Location: https://evil → ProjectFailure unreachable, stub.Calls == 1 */ }

[Fact] public void PlainHttpOnlyToLoopback()
{ Assert.Throws<ArgumentException>(() => new ProjectClient("X", "http://home-server:8450/api", new Dictionary<string, string>(), ["/me"]));
  _ = new ProjectClient("X", "http://127.0.0.1:8766", new Dictionary<string, string>(), ["/api/usage"]); }

[Theory, InlineData(401, "refused"), InlineData(403, "refused"), InlineData(429, "limited"), InlineData(503, "unreachable")]
public async Task StatusesMapToStates(int status, string state) { /* … */ }

[Fact] public async Task RetryAfterIsKept() { /* 429 with Retry-After: 120 → RetryAfter == 120 s */ }

[Fact] public async Task UnchangedAnswerComesFromTheCache() { /* first 200 with ETag "a"; second request carries If-None-Match "a", stub answers 304; body equals the first */ }

[Fact] public async Task BodyOverFourMegabytesIsUnreadable() { /* 4 MB + 1 byte → unreadable */ }

[Fact] public async Task TheKeyNeverAppearsInANote()
{ var c = Client(Throws(new HttpRequestException("failed https://x/?key=trk_live_SECRET")), headers: new() { ["Authorization"] = "Bearer trk_live_SECRET" });
  var e = await Assert.ThrowsAsync<ProjectFailure>(() => c.GetJsonAsync("/me", default));
  Assert.DoesNotContain("SECRET", e.Message); }
```

- [ ] **Step 2: Run them to see them fail.** Run: `dotnet test agent/PhoneBox.Agent.Tests --filter ProjectClientTests`. Expected: FAIL.

- [ ] **Step 3: Implement `ProjectClient`.**

- [ ] **Step 4: Run the tests.** Expected: PASS.

- [ ] **Step 5: Commit.**

```bash
git add agent/PhoneBox.Agent/Projects/ProjectClient.cs agent/PhoneBox.Agent.Tests/Projects/ProjectClientTests.cs
git commit -m "Projects: a GET-only client limited to each service's routes"
```

### Task 4: The hub, its route and the Wi-Fi allow-list

**Files:**
- Create: `agent/PhoneBox.Agent/Projects/ProjectsHub.cs`
- Modify: `agent/PhoneBox.Agent/Program.cs:139` (register the hub with `AddMonitor<ProjectsHub>`; readers are added as `builder.Services.AddSingleton<IProjectReader, …>()` by Tasks 5–10), and near `:735` (`app.MapGet("/api/projects/{id}", (string id, ProjectsHub hub) => hub.Get(id) is { } s ? Results.Json(s) : Results.NotFound());`)
- Modify: `agent/PhoneBox.Agent/Lan.cs:167` (`|| path.StartsWithSegments("/api/projects")`)
- Test: `agent/PhoneBox.Agent.Tests/Projects/ProjectsHubTests.cs`

**Interfaces:**
- Consumes: `ProjectFailure` (Task 3), `ProjectsConfig` (Task 2).
- Produces:

```csharp
public interface IProjectReader
{
    string Id { get; }                                   // trackit-stocks, trackit-cash, aidev, cadence, itsaplan, ha, invoice
    IReadOnlySet<string> WidgetTypes { get; }            // the widget types that want this source
    bool Configured(AgentConfig cfg);                    // address and key present
    TimeSpan Interval(DateTimeOffset now);               // how often to read while wanted
    Task<object> ReadAsync(AgentConfig cfg, CancellationToken ct);   // the display view; throws ProjectFailure
    string? KeyEnds(AgentConfig cfg);                    // yyyy-MM-dd when known
}
public sealed record ProjectSnapshot(string Id, string State, long? At, string? Note, string? KeyEnds, object? Data);
public sealed class ProjectsHub(ConfigStore config, IEnumerable<IProjectReader> readers, TimeProvider time, ILogger<ProjectsHub> log) : BackgroundService
{
    public ProjectSnapshot? Get(string id);              // null for an unknown id; marks the source wanted for 90 s
    internal Task TickAsync(CancellationToken ct);       // one pass over the sources (ExecuteAsync calls it every second)
}
```

Register `TimeProvider.System` as a singleton if Program.cs has none. Rules: not configured → `off`, note "Add the key in Settings › Projects"; no widget of its types on an enabled page → `off`, note null, and no read; wanted but never read → `loading`; a read is due when `now ≥ lastAttempt + (lastFailed ? backoff : Interval(now))`; backoff starts at 30 s and doubles to 10 min; `refused` waits 10 min; `limited` waits `max(RetryAfter, backoff)`; a failure keeps `Data` and `At` and sets `State`/`Note`; any other exception becomes `unreadable` and is logged at Debug with the reader id only. One read at a time per source; sources read in parallel.

- [ ] **Step 1: Write the failing tests** using a `ManualTime : TimeProvider` (overrides `GetUtcNow`) and a `FakeReader` (scripted results, counts reads):

```csharp
[Fact] public async Task NothingIsReadUntilAPhoneAsks()            // TickAsync ×3 → reads == 0
[Fact] public async Task AskingReadsOnceThenServesTheCopy()         // Get → loading; Tick → reads 1, Get → ok with Data; Tick again before Interval → reads 1
[Fact] public async Task StopsReadingNinetySecondsAfterTheLastAsk() // Get at t0; advance 91 s; Tick → no read
[Fact] public async Task DisabledPageMeansNoCalls()                  // the reader's widget only on a disabled page → Get returns state "off", Tick → reads 0
[Fact] public async Task StaleThenRecovers()                        // ok at t0; failure "unreachable" → state unreachable, Data and At unchanged; next due read succeeds → ok, At updated
[Fact] public async Task RefusedBacksOffTenMinutes()                // refused at t0; Ticks at +1 s … +9 min 59 s → no read; +10 min → read
[Fact] public async Task RateLimitHonoursRetryAfter()               // limited, RetryAfter 120 s → no read before +120 s
[Fact] public void UnknownSourceIsNull()                            // Get("nope") == null
```

And in an existing Lan test file (find with `grep -ln AllowedOverLan agent/PhoneBox.Agent.Tests`): `AllowedOverLan("/api/projects/aidev")` is true and `AllowedOverLan("/api/settings/projects/aidev/test")` is false.

- [ ] **Step 2: Run them to see them fail.** Run: `dotnet test agent/PhoneBox.Agent.Tests --filter "ProjectsHubTests|Lan"`. Expected: FAIL.

- [ ] **Step 3: Implement the hub,** the registration, the route and the Lan.cs line.

- [ ] **Step 4: Run the tests and the suite.** Expected: PASS.

- [ ] **Step 5: Commit.**

```bash
git add agent/PhoneBox.Agent/Projects/ProjectsHub.cs agent/PhoneBox.Agent/Program.cs agent/PhoneBox.Agent/Lan.cs agent/PhoneBox.Agent.Tests/Projects/ProjectsHubTests.cs agent/PhoneBox.Agent.Tests/<lan test file>
git commit -m "Projects: read a source only while its page is on screen"
```

### Task 5: Track-IT readers (Stocks and Cash)

**Files:**
- Create: `agent/PhoneBox.Agent/Projects/TrackIt.cs`
- Modify: `agent/PhoneBox.Agent/Program.cs` (register both readers)
- Test: `agent/PhoneBox.Agent.Tests/Projects/TrackItTests.cs`

**Interfaces:**
- Consumes: `ProjectClient`, `IProjectReader`, `ProjectsConfig.TrackIt`.
- Produces (the panel's contract for Tasks 12–13):

```csharp
public sealed record MonthReturn(string Period, decimal Pnl, decimal? Pct, bool Partial);        // Period yyyy-MM
public sealed record Point(string Period, decimal Value);
public sealed record HoldingRow(string Ticker, string Name, decimal Value, decimal DayPnl, decimal DayPct, decimal TotalPnl, decimal TotalPct);
public sealed record StocksView(decimal Value, decimal Invested, decimal TodayPnl, decimal TodayPct, decimal XirrPct,
    decimal TotalPnl, decimal TotalPct, MonthReturn? LastMonth, IReadOnlyList<MonthReturn> Months, IReadOnlyList<Point> Line,
    IReadOnlyList<HoldingRow> Movers, IReadOnlyList<HoldingRow> Biggest, bool MarketOpen, string AsOfDate);
public sealed record DaySpend(string Date, decimal Spent);
public sealed record CategoryShare(string Name, decimal Total, decimal Pct);
public sealed record TxnRow(string Date, string Category, decimal Amount, string Kind, string? Account);   // Kind: expense | income | transfer; Account "••4821"
public sealed record AccountRow(string Name, string? Last4, decimal Balance);
public sealed record MonthFlow(string Period, decimal Income, decimal Expense);
public sealed record CashView(decimal Today, decimal Week, decimal Month, IReadOnlyList<DaySpend> Days, decimal CategoryTotal,
    IReadOnlyList<CategoryShare> Categories, IReadOnlyList<CategoryShare>? CategoriesThisMonth, IReadOnlyList<TxnRow> Recent,
    decimal Balance, IReadOnlyList<AccountRow> Accounts, IReadOnlyList<MonthFlow> Months, decimal? SavingPct);
public sealed class TrackItStocksReader(TimeProvider time, HttpMessageHandler? handler = null) : IProjectReader   // Id "trackit-stocks"; WidgetTypes tk-today, tk-returns, tk-movers, tk-monthly, tk-holdings
public sealed class TrackItCashReader(TimeProvider time, HttpMessageHandler? handler = null) : IProjectReader     // Id "trackit-cash";  WidgetTypes tk-spend, tk-categories, tk-recent, tk-balance, tk-months
internal static IReadOnlyList<MonthReturn> TrackIt.MonthlyReturns(JsonElement monthly);                            // pure, tested directly
```

Requests (headers `Authorization: Bearer <key>`; routes `/me`, `/stocks/analytics`, `/stocks/holdings`, `/cash/dashboard`, `/cash/categories`, `/cash/transactions`, `/accounts`; "today" is the IST date):
- Stocks: `/stocks/analytics?from=<first day of the month 11 months before this one>&to=<today>`, `/stocks/holdings`. `Movers`: up to 6 holdings by `|todaysChangePercent|` descending. `Biggest`: up to 5 by `currentValue`. `TotalPnl = unrealisedPnl`, `TotalPct = unrealisedPnl / invested × 100`. `MarketOpen`: Monday–Friday 09:15–15:30 IST. `Interval`: 5 min while open, 30 min otherwise. `Line`: `monthly.currentValue`.
- Cash: `/cash/dashboard?from=<first day of the month 5 months before this one>&to=<today>` (gives `monthly` and `daily`), `/cash/categories?from=<today − 29 days>&to=<today>`, `/cash/transactions?from=<today − 29 days>&to=<today>&page=1&pageSize=8`, `/accounts`. `Today`, `Week` (today and the 6 days before), `Month` (30 days) are sums of `daily.spent`; `Days` the last 7, oldest first, missing days as 0. `Categories` all, by `total` descending, `Pct` from the API. `CategoriesThisMonth`: a second `/cash/categories?from=<1st of this month>&to=<today>`, made only while a `tk-categories` widget on an enabled page has option `window` = `month`; otherwise null. `Recent`: newest first, `Kind` from `type`/`isTransfer`, `Account` from the account's `numberLast4`. `Balance`: sum of `currentBalance` over active `savings`, `current` and `wallet` accounts; `Accounts` those, by balance. `Months`: the last 6 of `monthly`. `SavingPct`: `(income − expense) / income × 100` of the last complete month, null when its income is 0. `Interval`: 15 min.
- `KeyEnds`: `/me` `key.expiresAt` as `yyyy-MM-dd`, read at most once a day.
- `MonthlyReturns` algorithm: index the three series by period read as `yyyy-MM` (accept `yyyy-MM` and `MMM yyyy`, invariant culture); walk the `currentValue` periods in order; for each period `m` after the first, `Pnl = (U[m] − U[m−1]) + (R[m] ?? 0)`, `Pct = V[m−1] > 0 ? Pnl / V[m−1] × 100 : null`, `Partial = m is the current month`. `LastMonth` is the newest non-partial entry.

- [ ] **Step 1: Write the failing tests:**

```csharp
[Fact] public void MonthlyReturnIsTheChangeInUnrealisedPlusBookedOverOpeningValue()
{   // U: Sep 2026 = 100,000; Oct 2026 = 112,000. R: 2026-10 = 3,000. V: 2026-09 = 1,000,000
    var r = TrackIt.MonthlyReturns(Json("""{"unrealisedPnl":[{"period":"Sep 2026","value":100000},{"period":"Oct 2026","value":112000}],
        "realisedPnl":[{"period":"2026-10","value":3000}],"currentValue":[{"period":"2026-09","value":1000000},{"period":"2026-10","value":1015000}]}"""));
    var oct = Assert.Single(r); Assert.Equal("2026-10", oct.Period); Assert.Equal(15000m, oct.Pnl); Assert.Equal(1.5m, oct.Pct);
}
[Fact] public void ZeroOpeningValueGivesNoPercentage()
[Fact] public async Task StocksViewFromFixtures()        // ManualTime 2026-12-01T05:00Z (10:30 IST, Tuesday): Value, TodayPnl, XirrPct equal the fixture's; Movers ordered by |day %|; MarketOpen true; Interval 5 min
[Fact] public async Task CashWindowsAreRolling()          // ManualTime 2026-12-01 IST: Today = daily[2026-12-01], Week = sum 2026-11-25..12-01, Days.Count == 7 and Days[0].Date == "2026-11-25"
[Fact] public async Task CategoriesKeepPercentAndRupees() // order by total desc; Pct equals the API's
[Fact] public async Task CalendarMonthCategoriesOnlyWhenAWidgetAsks() // no widget with window=month → one /cash/categories call and CategoriesThisMonth null; with one → two calls
[Fact] public async Task AccountsShowOnlyLastFour()       // Recent[i].Account matches "^••\d{4}$" or null; the serialized view contains no account id
[Fact] public async Task EmptyAccountGivesEmptyLists()     // *-empty fixtures → Movers, Biggest, Categories, Recent empty; no exception
[Fact] public async Task MissingFieldIsUnreadable()         // analytics without "xirrPercent" → ProjectFailure "unreadable"
[Fact] public async Task OnlyTheListedRoutesAreCalled()    // record every request path: subset of the route list; methods all GET
```

- [ ] **Step 2: Run them to see them fail.** Run: `dotnet test agent/PhoneBox.Agent.Tests --filter TrackItTests`. Expected: FAIL.

- [ ] **Step 3: Implement both readers** and register them.

- [ ] **Step 4: Run the tests and the suite.** Expected: PASS.

- [ ] **Step 5: Commit.**

```bash
git add agent/PhoneBox.Agent/Projects/TrackIt.cs agent/PhoneBox.Agent/Program.cs agent/PhoneBox.Agent.Tests/Projects/TrackItTests.cs
git commit -m "Projects: Track-IT stocks and cash readers"
```

### Task 6: AI dev platform reader

**Files:**
- Create: `agent/PhoneBox.Agent/Projects/AiDev.cs`
- Modify: `agent/PhoneBox.Agent/Program.cs` (register)
- Test: `agent/PhoneBox.Agent.Tests/Projects/AiDevTests.cs`

**Interfaces:**
- Produces:

```csharp
public sealed record AutopilotRow(string Project, string Mode, string? Now);                 // Mode: running | paused | draining | off
public sealed record DecisionRow(string Project, string Title, string Urgency, long? DueAt, bool Overdue);
public sealed record JobRow(string Project, string Role, string Task, string? Account, long StartedAt);
public sealed record QueueView(int Ready, int Blocked, int DoneToday, IReadOnlyList<string> Next);
public sealed record ShippedRow(string Project, string Task, string? Commit, long At);         // Commit: 7-char short hash
public sealed record AccountUse(string Label, int? FiveHourPct, long? FiveHourResetAt, int? WeekPct, long? WeekResetAt, int Runs24h);
public sealed record AiDevView(IReadOnlyList<AutopilotRow> Projects, IReadOnlyList<DecisionRow> Waiting, IReadOnlyList<JobRow> Running,
    int Slots, QueueView Queue, IReadOnlyList<ShippedRow> Shipped, IReadOnlyList<AccountUse> Accounts);
public sealed class AiDevReader(TimeProvider time, HttpMessageHandler? handler = null) : IProjectReader   // Id "aidev"; WidgetTypes ad-autopilot, ad-waiting, ad-running, ad-queue, ad-shipped, ad-subs
```

Routes `/api/state` (always with `?view=dashboard`) and `/api/usage`; header `Authorization: Bearer <token>`. `Interval` 10 s; `/api/usage` re-read at most every 60 s (kept in the reader). `Slots` 3. `Waiting` overdue first, then by due time. Titles cut to 80 characters. The field mapping follows the fixture and the facts recorded in Task 1 Step 5.

- [ ] **Step 1: Write the failing tests:** `ViewFromFixtures` (counts and first rows equal the fixture's), `OverdueDecisionsComeFirst`, `UsageIsReadOncePerMinute` (two reads 10 s apart → one `/api/usage` request), `OnlyStateAndUsageAreCalled` (paths ⊂ {`/api/state?view=dashboard`, `/api/usage`}, all GET), `TheTokenIsNotInTheView` (serialized view does not contain the token), `MissingFieldIsUnreadable`, `EmptyStateGivesEmptyLists`.

- [ ] **Step 2: Run to see them fail.** `dotnet test agent/PhoneBox.Agent.Tests --filter AiDevTests`. Expected: FAIL.

- [ ] **Step 3: Implement and register.**

- [ ] **Step 4: Run the tests and the suite.** Expected: PASS.

- [ ] **Step 5: Commit** (`git commit -m "Projects: AI dev platform reader"` with the three files).

### Task 7: Cadence reader and its MCP client

**Files:**
- Create: `agent/PhoneBox.Agent/Projects/McpReadClient.cs`, `agent/PhoneBox.Agent/Projects/Cadence.cs`
- Modify: `agent/PhoneBox.Agent/Program.cs` (register)
- Test: `agent/PhoneBox.Agent.Tests/Projects/CadenceTests.cs`

**Interfaces:**
- Consumes: `ProjectClient.PostRpcAsync`.
- Produces:

```csharp
public sealed class McpReadClient(ProjectClient client, string token, IReadOnlySet<string> tools)
{
    public Task<JsonElement> CallAsync(string tool, object? args, CancellationToken ct);   // initialize once (protocolVersion "2025-06-18", clientInfo {name:"PhoneBox"}), keep Mcp-Session-Id, send notifications/initialized; re-initialize once on 400/404 session errors; a tool outside `tools` throws ProjectFailure("unreadable") without a request; returns result.structuredContent, or JSON-parses result.content[0].text
}
public sealed record FocusItem(string Title, bool Done, string? Source);                  // Source: "It's a Plan", "Cadence", project name
public sealed record TodayView(int Done, int Total, bool CheckinDone, int Streak, bool ReviewDue);
public sealed record AgendaDay(string Date, IReadOnlyList<string> Todos, IReadOnlyList<string> Due);
public sealed record PlateItem(string Title, string Bucket, int Moved);                     // Bucket: must | doing | leftover
public sealed record GoalRow(string Title, string Horizon, decimal Progress, string Pace);  // Horizon week|month|quarter|year; Pace ahead|on|behind
public sealed record ScoreWeek(string Week, decimal? Average);
public sealed record CadenceView(IReadOnlyList<FocusItem> Top3, TodayView Today, IReadOnlyList<AgendaDay> Week,
    IReadOnlyList<PlateItem> Plate, IReadOnlyList<GoalRow> Goals, IReadOnlyList<ScoreWeek> Scorecard);
public sealed class CadenceReader(TimeProvider time, HttpMessageHandler? handler = null) : IProjectReader   // Id "cadence"; WidgetTypes cd-top3, cd-today, cd-week, cd-plate, cd-goals, cd-scorecard
```

The tool set is exactly `get_today`, `get_agenda`, `get_goals`, `get_scorecard`; header `Authorization: Bearer <token>`; `Accept: application/json, text/event-stream`. `get_today` every 60 s; the other three at most every 5 min (kept in the reader). `Week` is 7 days from today; a day with nothing has empty lists. Goals sorted behind-pace first.

- [ ] **Step 1: Write the failing tests:** `InitializesOnceAndReusesTheSession` (two calls → one `initialize`, both `tools/call` carry the `Mcp-Session-Id`), `ReadsEventStreamAnswers` (a `text/event-stream` body with one `data:` line parses), `WriteToolsAreRefused` (`CallAsync("complete_todo", …)` throws, zero requests), `ViewFromFixtures`, `GoalsBehindPaceFirst`, `EmptyDaysStayInTheWeek` (7 days always), `MissingFieldIsUnreadable`.

- [ ] **Step 2: Run to see them fail.** `dotnet test agent/PhoneBox.Agent.Tests --filter CadenceTests`. Expected: FAIL.

- [ ] **Step 3: Implement and register.**

- [ ] **Step 4: Run the tests and the suite.** Expected: PASS.

- [ ] **Step 5: Commit** (`"Projects: Cadence reader over MCP, read tools only"`).

### Task 8: It's a Plan reader

**Files:**
- Create: `agent/PhoneBox.Agent/Projects/ItsAPlan.cs`
- Modify: `agent/PhoneBox.Agent/Program.cs` (register)
- Test: `agent/PhoneBox.Agent.Tests/Projects/ItsAPlanTests.cs`

**Interfaces:**
- Produces:

```csharp
public sealed record IssueCounts(int Late, int Today, int Urgent, int InProgress, int Next7);
public sealed record IssueRow(string Key, string Title, int Priority, string? Due, string Bucket, string Project);   // Priority 0–4 (4 urgent); Due yyyy-MM-dd; Bucket late | today | doing
public sealed record CycleView(string Name, int DaysLeft, int Completed, int Total);
public sealed record InboxRow(string Kind, string Text, long At, bool Unread);                                       // Kind mention | assigned | comment | status
public sealed record ProjectCount(string Key, string Name, int Open, int Late);
public sealed record InitiativeRow(string Name, string Project, string? Due, string Health, decimal Progress);         // Health on-track | at-risk | off-track
public sealed record ItsAPlanView(IssueCounts Counts, IReadOnlyList<IssueRow> Today, CycleView? Cycle, int Unread,
    IReadOnlyList<InboxRow> Inbox, IReadOnlyList<ProjectCount> Projects, IReadOnlyList<InitiativeRow> Initiatives);
public sealed class ItsAPlanReader(TimeProvider time, HttpMessageHandler? handler = null) : IProjectReader   // Id "itsaplan"; WidgetTypes ip-counts, ip-today, ip-cycle, ip-inbox, ip-projects, ip-initiatives
```

Header `x-api-key: <key>`. Routes: `/me`, `/projects`, `/issues`, `/notifications`, `/notifications/unread`, `/projects/{key}/initiatives`, and the cycle route settled in Task 1. Reads: `/me` (user id, cached for the reader's life), `/issues?assigneeUserId=<me>&stateTypes=unstarted,started&limit=200`, `/notifications/unread`, `/notifications?limit=8`, `/projects`, initiatives for at most 6 projects (those with open issues first), the active cycle. Counts use the laptop's local date. `Today`: late, then due today, then in progress; at most 12. Initiatives: due within 14 days. `KeyEnds`: the typed `projects.itsAPlan.keyEnds`. `Interval` 60 s.

- [ ] **Step 1: Write the failing tests:** `CountsFromFixtures` (with ManualTime pinned to the fixture's dates), `TodayOrdersLateFirst`, `InitiativesOnlyWithinFourteenDays`, `NoCycleIsNull`, `OnlyGetToTheListedRoutes`, `MissingFieldIsUnreadable`, `NoIssuesGivesZeros`.

- [ ] **Step 2: Run to see them fail.** `dotnet test agent/PhoneBox.Agent.Tests --filter ItsAPlanTests`. Expected: FAIL.

- [ ] **Step 3: Implement and register.**

- [ ] **Step 4: Run the tests and the suite.** Expected: PASS.

- [ ] **Step 5: Commit** (`"Projects: It's a Plan reader, GET only"`).

### Task 9: Home Assistant extras

**Files:**
- Create: `agent/PhoneBox.Agent/Projects/HaExtras.cs`
- Modify: `agent/PhoneBox.Agent/HomeAssistant.cs:78` (`Widgets()` also counts `ha-people`, `ha-climate`, `ha-media`, so their entities are readable through `/api/ha/states`)
- Modify: `agent/PhoneBox.Agent/Program.cs` (register)
- Test: `agent/PhoneBox.Agent.Tests/Projects/HaExtrasTests.cs`

**Interfaces:**
- Consumes: `HomeAssistantConfig` (`cfg.HomeAssistant.Url`, `.Token`), `HomeAssistant.ItemsOf(WidgetConfig)`.
- Produces:

```csharp
public sealed record ClimateSeries(string Entity, IReadOnlyList<double?> Hourly);        // 24 values, oldest first, null where missing
public sealed record Attention(IReadOnlyList<string> Updates, IReadOnlyList<(string Name, int Pct)> LowBattery,
    int Unavailable, IReadOnlyList<string> UnavailableNames, long? LastBackupAt);
public sealed record HaView(IReadOnlyList<ClimateSeries> Climate, Attention Attention);
public sealed class HaExtrasReader(TimeProvider time, HttpMessageHandler? handler = null) : IProjectReader   // Id "ha"; WidgetTypes ha-climate, ha-attention
```

Routes `/api/states` and `/api/history/period/{key}` (one segment: the start time). Climate: for the entities in `ha-climate` widgets' `items`, `/api/history/period/<now − 24 h, ISO>?filter_entity_id=<ids>&minimal_response&no_attributes`, bucketed to 24 hourly means; re-read at most every 10 min. Attention: from `/api/states`: `update.*` with state `on` (friendly names); sensors with `device_class: battery` and a numeric state below 20; entities with state `unavailable` (count, and the first 5 friendly names, sorted); `LastBackupAt` from `sensor.backup_last_successful_automatic_backup`. States every 60 s. `Configured` = HA URL and token present.

- [ ] **Step 1: Write the failing tests:** `AttentionFromStates`, `ClimateBucketsToTwentyFourHours`, `ClimateOnlyForPickedEntities` (the history request's `filter_entity_id` equals the widget's items), `NewWidgetTypesCountForStates` (a config with only an `ha-people` widget listing `person.a`: `HomeAssistant.StatesAsync(["person.a"])` is allowed — follow the existing HomeAssistant tests' setup), `OnlyGetToTheListedRoutes`.

- [ ] **Step 2: Run to see them fail.** `dotnet test agent/PhoneBox.Agent.Tests --filter HaExtrasTests`. Expected: FAIL.

- [ ] **Step 3: Implement, edit `HomeAssistant.cs`, register.**

- [ ] **Step 4: Run the tests and the suite** (including the existing Home Assistant tests). Expected: PASS.

- [ ] **Step 5: Commit** (`"Projects: Home Assistant climate history and attention"`).

### Task 10: Export Invoice reader

**Files:**
- Create: `agent/PhoneBox.Agent/Projects/Invoice.cs`
- Modify: `agent/PhoneBox.Agent/Program.cs` (register)
- Test: `agent/PhoneBox.Agent.Tests/Projects/InvoiceTests.cs`

**Interfaces:**
- Produces:

```csharp
public sealed record Ageing(decimal NotDue, decimal D1To30, decimal D31To90, decimal Over90);
public sealed record FyMonth(string Period, decimal Gst, decimal Export);
public sealed record InvoiceRow(string Number, string Customer, decimal Amount, string Paid, string Date);   // Paid: paid | part | unpaid; Customer at most 18 chars then "…"
public sealed record InvoiceView(decimal MonthTotal, decimal? MonthChangePct, decimal FyTotal, decimal Outstanding, int OutstandingCount,
    decimal Overdue, int OverdueCount, Ageing Ageing, IReadOnlyList<FyMonth> Year, IReadOnlyList<InvoiceRow> Recent);
public sealed class InvoiceReader(TimeProvider time, HttpMessageHandler? handler = null) : IProjectReader   // Id "invoice"; WidgetTypes ei-month, ei-receivables, ei-ageing, ei-year, ei-recent
```

One route, `/v1/dashboard/facts?from=<1 April of this financial year>&to=<today>` (IST; the financial year starts 1 April). Header per the Export Invoice public API (`Authorization: Bearer <key>` unless `api-keys.ts` says otherwise). `Interval` 15 min. `Recent` at most 8.

- [ ] **Step 1: Write the failing tests:** `ViewFromFixtures`, `FinancialYearStartsInApril` (ManualTime 2027-02-10 → `from=2026-04-01`; 2026-12-01 → `from=2026-04-01`; 2026-03-31 → `from=2025-04-01`), `CustomerNamesAreShortened`, `HiddenPageMakesNoCalls` (through `ProjectsHub` with the `ei-*` widgets on a disabled page: zero requests after asking), `MissingFieldIsUnreadable`.

- [ ] **Step 2: Run to see them fail.** `dotnet test agent/PhoneBox.Agent.Tests --filter InvoiceTests`. Expected: FAIL.

- [ ] **Step 3: Implement and register.**

- [ ] **Step 4: Run the tests and the suite.** Expected: PASS.

- [ ] **Step 5: Commit** (`"Projects: Export Invoice reader (page off by default)"`).

### Task 11: Panel kit: formats, masking, states and polling

**Files:**
- Create: `android/app/src/main/assets/www/widgets/projects-kit.js`, `android/app/src/main/assets/www/widgets/projects.js` (imports every `proj-*.js`; Tasks 12–18 add their import line)
- Modify: `android/app/src/main/assets/www/main.js:22` (`import './widgets/projects.js';`) and in `goPage` (`document.body.dataset.proj = <the new page section>.querySelector('[data-proj]')?.dataset.proj || '';`)
- Modify: `android/app/src/main/assets/www/studio.css` (`body[data-proj="trackit"] #dots i.on { background: var(--a-trackit) }` and the same for each project)
- Modify: `tools/pages/demo.js` (route `GET /api/projects/<id>` → `json(PROJECT_SAMPLES[id] ?? { id, state: 'off' })`, with `PROJECT_SAMPLES` filled by Tasks 12–18; `?sample=empty|refused|stale` on the page URL switches every sample, for tests)
- Test: `tools/ui-tests/projects-kit.spec.js`

**Interfaces:**
- Consumes: `api`, `D`, `emit`, `pageOf`, `idle` (export it from main.js if it is not exported), `h` and `tp` as basic.js imports them; the Studio classes.
- Produces:

```js
export const ACCENT = { trackit: '#0e9fb3', aidev: '#9887ef', cadence: '#e76624', itsaplan: '#338ced', ha: '#d28e05', invoice: '#e24d8b' };
export function inr(v, { compact = true } = {})   // compact: ₹42,500 · ₹22.37 L · ₹1.20 Cr; not compact: ₹22,37,000; null/undefined → '–'
export function pct(v, { sign = true } = {})       // |v| < 10 → 2 decimals, else 1: '+0.92%', '−3.40%', '+18.4%'; null → '–'
export function amount(v, opts)                     // <span class="a"><span class="a-v">inr(v)</span><span class="a-m">₹ ••••</span></span>
export function ago(ms, now = Date.now())           // 'just now' (< 60 s), '4 min ago', '2 h ago', then '30 Nov'
export function projectCard(box, { proj, source, title, money = false })   // sets box.dataset.proj and --pa, builds st-card header + body; returns { body, meta(text), snapshot() → D.projects[source] or null, state(s) }
// card.state(s) draws the state line and returns whether the widget may draw s.data: loading → 'Loading…'; off + note → note;
// refused → note + 'Settings › Projects'; unreachable/limited/unreadable with data → st-stale and meta 'as of <ago(s.at)>' (returns true);
// without data → the note (returns false); s.keyEnds within 14 days → a warn chip 'Key ends in N days' in the header
export const reveal = { shown(), toggle(), hide() } // one panel-wide state; toggle() shows for 10 min; hide() when idle() turns true or the night screen shows; flips body.classList 'amounts-shown'; money cards carry .masked unless shown; the eye button sits in each money card's header
// D.projects is created by the kit (D.projects ??= {})
export function poll(source, everyMs)               // registers the source; a 2 s ticker fetches api('/projects/' + source, 'GET', 8000) when pageOf('proj:' + source) && !idle() and the last fetch is older than everyMs; stores D.projects[source]; emit('proj:' + source)
```

Widgets declare `needs: ['proj:<source>']`. Poll intervals: `aidev` 10 s, others 30 s.

- [ ] **Step 1: Write the failing tests** in `projects-kit.spec.js` (import the kit in the page with `await import('/panel/widgets/projects-kit.js')`):

```js
test('rupees in Indian style', async ({ page }) => {
  const r = await kit(page, (k) => [0, 99999, 100000, 2237000, 9999999, 10000000, 12000000, -1240, null].map((v) => k.inr(v)));
  expect(r).toEqual(['₹0', '₹99,999', '₹1.00 L', '₹22.37 L', '₹1.00 Cr', '₹1.00 Cr', '₹1.20 Cr', '−₹1,240', '–']);
});
test('long form keeps lakh grouping', async ({ page }) => { expect(await kit(page, (k) => k.inr(2237000, { compact: false }))).toBe('₹22,37,000'); });
test('percentages', async ({ page }) => { expect(await kit(page, (k) => [0.923, -3.4, 18.43, null].map((v) => k.pct(v)))).toEqual(['+0.92%', '−3.40%', '+18.4%', '–']); });
test('amounts start hidden and come back hidden after ten minutes', async ({ page }) => { /* page.clock.install(); a money card shows '₹ ••••'; reveal.toggle() → value visible; clock.runFor(10 * 60_000) → hidden again; percentages visible throughout */ });
test('a stale snapshot is dimmed with its time', async ({ page }) => { /* card.state({ state: 'unreachable', at: now − 4 min, data: {…} }) → true; card has st-stale and meta 'as of 4 min ago' */ });
test('a refused key says where to fix it and draws no numbers', async ({ page }) => { /* card.state({ state: 'refused', note: 'Track-IT refused the key', data: null }) → false; text contains 'Settings › Projects', no digits */ });
test('a key ending within 14 days is flagged', async ({ page }) => { /* keyEnds = today + 9 days → header chip 'Key ends in 9 days'; + 30 days → no chip */ });
test('polling runs only while the page is on screen', async ({ page }) => { /* two pages, a proj widget on page 2: count /api/projects requests over 5 s on page 1 → 0; swipe to page 2 → ≥ 1 */ });
```

- [ ] **Step 2: Run to see them fail.** `cd tools/ui-tests && npx playwright test projects-kit.spec.js`. Expected: FAIL.

- [ ] **Step 3: Implement the kit, `projects.js`, the main.js lines, the dots rule and the demo route.**

- [ ] **Step 4: Run the tests, then the full UI suite and `python3 tools/check-release.py`.** Expected: PASS.

- [ ] **Step 5: Commit** (`"Projects: panel kit for formats, hidden amounts, states and polling"`).

### Tasks 12–18: one page each

Each of these tasks has the same shape. Per task:

**Files:**
- Create: `android/app/src/main/assets/www/widgets/proj-<project>.js` (Task 13 adds to Task 12's `proj-trackit.js`)
- Modify: `android/app/src/main/assets/www/widgets/projects.js` (one import), `main.js` `WIDGET_ICONS` (one entry per new type), `agent/PhoneBox.Agent/widgets.json` (one entry per type, appended, `"category": "Projects"`), `agent/PhoneBox.Agent/templates.json` (the page, appended, every widget with `x/y/w/h` and an `upright` position on the 6 × 12 grid), `tools/pages/demo.js` (`PROJECT_SAMPLES[<source>]` from the mock-up's sample array, plus `empty` and `refused` variants; the template id in `PAGES`), `README.md` (the `**N widgets**` and `**N templates**` counts)
- Test: `tools/ui-tests/projects-<project>.spec.js`

**Steps:**
- [ ] **Step 1: Write the failing test.** For each orientation (780 × 360, 360 × 780) and each sample (`sample`, `empty`, `refused`): load the template's page, wait for its widgets, and assert (a) no widget overflows its box (`scrollWidth/scrollHeight` within 1 px), (b) the page-specific assertions listed below, (c) with `empty`, every widget shows its empty line and the page contains no `NaN`, `undefined` or `Infinity`, (d) with `refused`, every widget shows the note and no amount.
- [ ] **Step 2: Run it to see it fail.** `cd tools/ui-tests && npx playwright test projects-<project>.spec.js`. Expected: FAIL.
- [ ] **Step 3: Build the widgets** from the mock-up's markup for that page (same classes, same element order), each with `projectCard(box, { proj, source, title, money })` and `needs: ['proj:<source>']`; add the catalogue entries, the template, the icons, the demo samples and the counts.
- [ ] **Step 4: Run the test, the full UI suite and `python3 tools/check-release.py`.** Expected: PASS.
- [ ] **Step 5: Look at it.** With the demo server, screenshot the page in both orientations and compare with the mock-up's page; fix what differs.
- [ ] **Step 6: Commit** (`"Projects: <page> page"`).

| Task | Page (template id, accent key) | Widgets: type → view fields (title) | Page-specific assertions |
|---|---|---|---|
| 12 | Track-IT Stocks (`trackit-stocks`, trackit, money) | `tk-today` → Value, TodayPnl, TodayPct, MarketOpen/AsOfDate, Line ("Stocks today"); `tk-returns` → XirrPct, TotalPnl, TotalPct, LastMonth ("Returns"); `tk-movers` → Movers ("Today's movers"); `tk-monthly` → Months as `mr` bars, latest labelled, partial month hatched ("Monthly returns"); `tk-holdings` → Biggest ("Biggest holdings") | masked on load: no `₹` followed by a digit; `0.92%` and `18.4%` visible; after the eye, `₹22.37 L` visible; 11 `mr` bars |
| 13 | Track-IT Cash (`trackit-cash`, trackit, money) | `tk-spend` → Today, Week, Month, Days as `st-bars` ("Spending"); `tk-categories` → Categories (or CategoriesThisMonth with option `window` = `month`; default `rolling30`) as `ct` rows ("By category"); `tk-recent` → Recent ("Recent"); `tk-balance` → Balance, Accounts ("Balance"); `tk-months` → Months, SavingPct ("Months") | category %s visible while masked; account labels match `••\d{4}`; 7 day bars |
| 14 | AI dev platform (`aidev`, aidev) | `ad-autopilot` ("Autopilot"); `ad-waiting` ("Waiting for you"); `ad-running` → with "n of 3 slots" ("Running now"); `ad-queue` + `ad-shipped` in one Smart Stack (`stack` widget with both as children) ("Queue", "Shipped"); `ad-subs` → `st-meter` per window, amber ≥ 70 %, red ≥ 90 %, "runs in 24 h" when no usage ("Subscriptions") | an overdue decision is first and carries a warn mark with the word "overdue"; a 92 % meter has class `crit` |
| 15 | Cadence (`cadence`, cadence) | `cd-top3` ("Top 3 today"); `cd-today` → `st-ring` ("Today"); `cd-week` → 7 `ag-d` days, "Nothing planned" on empty ones ("Next 7 days"); `cd-plate` ("On your plate"); `cd-goals` + `cd-scorecard` in one Smart Stack ("Goals", "Scorecard") | 7 agenda days with the `empty` sample; a behind-pace goal comes first |
| 16 | It's a Plan (`itsaplan`, itsaplan) | `ip-counts` → `kpi` strip, dot on Late and Urgent when > 0 ("Your issues"); `ip-today` → rows with `pr` priority, key chip, `due` label ("Today's work"); `ip-cycle` → `st-ring` ("Cycle"); `ip-inbox` ("Inbox"); `ip-projects` ("Projects"); `ip-initiatives` → health pill + progress ("Initiatives due soon") | without a cycle, `ip-cycle` says "No active cycle" |
| 17 | Home Assistant (`home-assistant`, ha) | `ha-people` (items: person.*) ("People"); `ha-climate` (items: indoor temperature, indoor humidity, outdoor temperature; line from `ha` snapshot) ("Climate"); `ha-media` (items: media_player.*) ("Media"); two existing `ha` widgets with `control: false` titled "Lights and switches" and "Sensors"; `ha-attention` ("Needs attention"). People, climate values and media read `/api/ha/states` the way `W.ha` does | no toggle responds on tap (control off); attention lists the low battery with its % |
| 18 | Export Invoice (`export-invoice`, invoice, money) | `ei-month` ("Invoiced this month"); `ei-receivables` ("Receivables"); `ei-ageing` → `st-share` with a legend naming all four parts ("Ageing"); `ei-year` → stacked `st-bars`, GST in `--d1` and export in `--d2` ("This financial year"); `ei-recent` ("Recent invoices") | masked on load; ageing legend has 4 entries |

### Task 19: Settings › Projects, and the docs

**Files:**
- Modify: `agent/PhoneBox.Agent/settings.html` (a "Projects" block in the General section after Home Assistant's, `:703` area)
- Modify: `agent/PhoneBox.Agent/Program.cs` (`app.MapPost("/api/settings/projects/{id}/test", …)`, local only like the rest of `/api/settings`)
- Modify: each connection's reader (`TrackIt.cs`, `AiDev.cs`, `Cadence.cs`, `ItsAPlan.cs`, `Invoice.cs`) with `public static Task<ProjectTest> TestAsync(ProjectConnection c, HttpMessageHandler? handler, CancellationToken ct)`
- Create: `docs/PROJECTS.md`
- Modify: `PRIVACY.md` (what each project sends to the phone and keeps: the spec's Keys and privacy table)
- Test: `agent/PhoneBox.Agent.Tests/Projects/ProjectTestRouteTests.cs`, `tools/ui-tests/projects-settings.spec.js`

**Interfaces:**
- Produces: `public sealed record ProjectTest(bool Ok, string Note, IReadOnlyList<string>? Scopes, string? KeyEnds);` The route body is `{ url?, key? }`; a missing key uses the stored one only when `url` equals the stored address (as Task 2's KeepKeys). Notes: "Connected as <workspace or user>", "Key refused", "Not answering", "This key can also read <scope>: make one with stocks and cash only" (Track-IT, when `/me` lists more scopes).

Settings block, per connection (Track-IT, AI dev platform, Cadence, It's a Plan, Export Invoice): Address (prefilled for AI dev `:8443`, Cadence `:8452/mcp` and It's a Plan `:8450/api` from the Home Assistant address's host when it ends in `.ts.net`, otherwise empty with placeholder `https://home-server.<your-tailnet>.ts.net:8450/api`); Key (password input, write-only; shows "Saved, ends …a1b2" from `keySet`/`keyHint`; typing replaces; a Clear button sends `""`); Key ends (date input, for It's a Plan, Cadence and Export Invoice; Track-IT shows the date from Test); Test connection; Add page (adds that project's template; Export Invoice's page is added with `enabled: false`).

- [ ] **Step 1: Write the failing tests.** `ProjectTestRouteTests`: `TestUsesStoredKeyForSameAddress`, `TestRefusesStoredKeyForNewAddress` (key not sent: the stub sees no Authorization header), `TrackItWarnsAboutExtraScopes`, `RouteIsNotOnWiFi` (`Lan.AllowedOverLan("/api/settings/projects/trackit/test")` false). `projects-settings.spec.js` (against the demo's settings page): the key field never shows a stored key; Add page for Export Invoice creates a disabled page; the AI dev address is prefilled from an HA address `https://home-server.example.ts.net`.

- [ ] **Step 2: Run to see them fail.** `dotnet test agent/PhoneBox.Agent.Tests --filter ProjectTestRouteTests` and `cd tools/ui-tests && npx playwright test projects-settings.spec.js`. Expected: FAIL.

- [ ] **Step 3: Implement the route, the testers, the Settings block, `docs/PROJECTS.md` (set-up per project: where to make the key, which scopes, what the page shows) and the PRIVACY.md section.** Extend the demo's settings handlers so the spec runs.

- [ ] **Step 4: Run the tests, both suites and `python3 tools/check-release.py`.** Expected: PASS.

- [ ] **Step 5: Commit** (`"Projects: Settings section with write-only keys and connection tests"`).

### Task 20: On the laptop and the phones

**Files:**
- Modify: `docs/PROJECTS.md` (anything learnt), `docs/superpowers/specs/2026-12-01-project-pages-studio-design.md` (status)

This task is run with the owner; each step's result goes in the task report.

- [ ] **Step 1: Build and install on the laptop** (`shubham-soni`): `./scripts/build.sh linux-x64` (or `dotnet run --project agent/PhoneBox.Agent -f net10.0 -- --config <test config> --port 18765` first, per docs/DEVELOPMENT.md "Isolated agent runs"). Enter the keys from Task 1 Step 3 in Settings › Projects; every Test connection says Connected. Set Display › Theme Studio and Appearance › Studio.
- [ ] **Step 2: Live check per source.** With each page on screen, check `GET /api/projects/<id>` on the isolated agent for `state: ok`. Temporarily enable Export Invoice for this check and turn it off again afterward. Compare Track-IT's monthly returns for two past months with Track-IT’s own screens. If they differ, fix `MonthlyReturns` with a test pinning the real numbers.
- [ ] **Step 3: Replace the hand-written fixtures** whose live answers differ in shape with scrubbed live captures (invented names and amounts, same shape); `dotnet test` passes.
- [ ] **Step 4: Phones.** OnePlus 15R and OnePlus Pad 4 over Wi-Fi and over Tailscale: all six visible pages render in both orientations; swiping stays smooth (Chrome remote inspector performance trace, no long frames above 50 ms on a swipe).
- [ ] **Step 5: Overnight soak.** Leave a project page on screen; the laptop sleeps overnight; in the morning cards show "as of" times, then recover within one interval of the laptop waking, with no reload. Track-IT's `/me`-reported usage stays near 600 calls for the day.
- [ ] **Step 6: Hand back.** Report to the owner; merging `projects-studio` into their `main` happens when they say so.
