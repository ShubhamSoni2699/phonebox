# PhoneBox voice assistant with a wake word: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The owner says a wake word near the desk phone and speaks a request. PhoneBox acts on the laptop, the home
server and the owner's tools and answers aloud, in Review mode (a tap runs the request) or Direct mode (no tap). A
privacy switch stops all PhoneBox listening.

**Architecture:** The phone owns the microphone. `MicGate` (privacy) guards the speech recognizer, the Intercom recorder
and a new `WakeListener` that runs sherpa-onnx keyword spotting while the panel is on screen. The panel sends the
transcript to a new `AssistantService` in the laptop agent. The service runs phrase rules, else a warm Claude Code
process (stream-json) that calls PhoneBox tools through a loopback MCP endpoint, where risk tiers, spoken confirmations
and approval cards apply. Replies return as `assistant` events on `/api/stream`, and the phone speaks them with Android
`TextToSpeech`.

**Tech Stack:** Kotlin (Android, minSdk 21, JUnit 4), sherpa-onnx keyword spotting (Android AAR), vanilla JS modules
(Chromium 83), .NET 10 minimal API (C#, xUnit), Claude Code CLI 2.1.337 headless, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-06-voice-assistant-design.md`

## Global Constraints

- `minSdk = 21` stays. Guard each newer Android API with `Build.VERSION.SDK_INT`. `./gradlew lintDebug` passes (NewApi).
- Panel JavaScript: Chromium 83 syntax only. No `??=`, `||=`, `&&=`, `#private` members or class static blocks
  (CONTRIBUTING.md).
- Each PhoneBox microphone path calls `MicGate.canOpen()` before it opens the microphone.
- No transcript, reply text, MCP token or API key goes into a log, the repo or a file. One exception:
  `~/.local/share/phonebox/assistant/mcp.json` holds the token, file mode 0600. Logs keep turn ids, tool names, tiers,
  outcomes and durations only.
- The MCP endpoint answers only on the agent's local port (`Port`, `Program.cs:9`), from a loopback address, with the
  bearer token.
- Times: wake re-arm 1.5 s after release; hold limit 90 s; microphone-busy retry 30 s; privacy releases the microphone
  within 200 ms; turn limit 45 s; spoken-confirmation limit 20 s; `followUpSeconds` 120 (30–600) for the panel
  conversation and for the Claude Code idle close; "Lost the laptop connection." within 10 s.
- Sizes: transcript at most 2000 characters; request body at most 16 384 bytes.
- Sensitivity: `low` threshold 0.35, boost 1.0; `normal` 0.25, 1.5; `high` 0.15, 2.0. If Task 0 changes them, change
  the spec too.
- Phrase ids: `dexter` (default; the owner's choice), `hey-dexter`, `hey-jarvis`. Display names: "Dexter", "Hey Dexter",
  "Hey Jarvis".
- Text the owner sees or hears: the exact strings of spec section 9 and of the tasks below.
- Settings text: translations in a new `android/app/src/main/assets/www/locale-zz-assistant.js`, with the shape of
  `locale-zz-projects.js` (`check-release.py` parses its JSON literal). `index.html` and
  `agent/PhoneBox.Agent/settings.html` (line 1166) load it next to `locale-zz-projects.js`. `i18n-coverage.spec.js`
  passes.
- `PRIVACY.md` gets the rows of spec section 8, in the table near line 333.
- Never commit `.agent/`, `AGENTS.md`, `CLAUDE.md`, any `config.json`, keys, or the Chrome profile's e-mail address.
- Android builds and tests need JDK 17. The owner installs APKs on the phone (the app can be in the Work profile only).
- Commit messages use the repo style `Area: what changed`, plus the attribution lines that the session requires.
- Before each commit, run the suites that the task touches: `dotnet test agent/PhoneBox.Agent.Tests`;
  `cd tools/ui-tests && npx playwright test <file>`; `cd android && ./gradlew testDebugUnitTest lintDebug assembleDebug`.
- Panel UI tests run at the default 780 x 360. Tests of the Voice command sheet also run at the phone's 610 x 320.
- Fake bridges in UI tests follow `tools/ui-tests/grouped-home.spec.js:21-26`: each `window.Android` method gets the
  bridge key as its first argument. Stream events reach the panel as
  `window.onAgentStream('event', JSON.stringify({seq, kind, data, at}))`.

## Review Focus

1. A replayed laptop "turn on privacy" event (a new stream connection, a panel reload) after the owner turned privacy
   off on the phone: privacy stays off. Tests: Task 1 `replayedLaptopRequestIsIgnored`; Task 3 `the panel forwards the
   request id`.
2. Privacy turns on while a wake detection starts the speech recognizer: the recognizer stops, the sheet shows the
   privacy message, and nothing goes to the laptop. Test: Task 7 `privacy during a wake turn sends nothing`.
3. A second wake word or a second Direct send while a turn runs: the agent cancels the first turn, and the panel ignores
   late events of the first turn. Tests: Task 11 `NewTurnCancelsTheRunningTurn`; Task 12 `events of an old turn are
   ignored`.
4. A spoken answer that is not a clear yes ("yes no", "yeah maybe", "not yet", silence, a new request): it counts as
   no. Test: Task 14 `confirmAnswer accepts only a clear yes`.
5. Claude Code is missing, logged out, crashes or hangs: phrase rules still work, the sheet gives the "not ready"
   message, a crashed process restarts at the next turn, and a hung turn ends at 45 s. Tests: Task 10
   `CrashedProcessRestartsOnNextTurn`; Task 11 `HungBrainEndsAt45Seconds`, `RulesWorkWhenTheBrainIsNotReady`.

## File Structure

Phone, Kotlin (`android/app/src/main/java/net/oxog/phonebox/deskpanel/`):

| File | Responsibility |
|---|---|
| `MicGate.kt` (new) | Privacy state, listeners, the laptop-on-only rule, request-id dedupe. Pure Kotlin. |
| `MicGates.kt` (new) | The process-wide `MicGate` on SharedPreferences `panel-ui` (keys `micPrivacy`, `micPrivacyRequest`). |
| `MicPrivacyTile.kt` (new) | Quick Settings tile "Mic privacy". |
| `wake/WakeGate.kt`, `wake/WakePhrases.kt`, `wake/WakeEngine.kt`, `wake/WakeListener.kt` (new) | Wake-state rules, keyword lines, engine and audio interfaces, the listen loop. Pure Kotlin. |
| `wake/SherpaWakeEngine.kt`, `wake/MicAudioSource.kt` (new) | sherpa-onnx and `AudioRecord` adapters. |
| `Speaker.kt` (new) | `TextToSpeech` wrapper. |
| `Dictation.kt`, `PanelHome.kt`, `MainActivity.kt` (modify) | Gate checks, wiring, bridge methods. |
| `AndroidManifest.xml`, `res/values/strings.xml`, `app/build.gradle.kts`, `assets/kws/` | Tile, label, sherpa-onnx, model files. |

Panel (`android/app/src/main/assets/www/`):

| File | Responsibility |
|---|---|
| `assistant.js` (new) | Turn client: send, events of the current turn, confirm words, cancel, follow-up conversation. |
| `panel-home.js`, `panel-home.css` (modify) | Privacy button, wake indicator, Ask PhoneBox mode, turn view. |
| `main.js` (modify) | `BRIDGE` names (line 69); `handleEvent` (line 1806) passes `assistant` and `mic-privacy` events on as window events. |
| `locale-zz-assistant.js` (new), `index.html` (modify) | Translations. |

Agent (`agent/PhoneBox.Agent/Assistant/`, namespace `PhoneBox.Agent.Assistant`, all new):

| File | Responsibility |
|---|---|
| `AssistantConfig.cs` | Settings, `Normalize`, `ForPhone`. |
| `MicPrivacyState.cs` | The phone's reported privacy; the laptop's request. |
| `AssistantTools.cs` | Tool registry, input checks, tiers, handlers. |
| `AssistantRules.cs` | Phrase rules → tool calls. |
| `McpToken.cs`, `AssistantMcpEndpoint.cs` | Token; `/mcp/phonebox` JSON-RPC. |
| `IAssistantBrain.cs`, `StreamJson.cs`, `ClaudeProcess.cs`, `ClaudeCodeBrain.cs` | Brain interface; Claude Code lines; process; warm brain. |
| `AssistantService.cs` | Turns, tiers in use, events, limits. |
| `AssistantApi.cs` | Routes. |

Agent files to change: `Config.cs` (`AgentConfig` near line 88, `Normalize`, `ToPublic` at line 116), `Program.cs`
(services; `AssistantApi.Map(app)` after `PanelHome.Map(app)` at line 1358; the media action at line 1298),
`PanelHome.cs` (make `GroupWidget`, `Workspaces`, `Executable`, `Services` and `Probe` internal; move the core of
`Launch`, line 127), `PhoneMic.cs:90`, `ClaudeHook.cs:68,266`, `settings.html` (card after the Phone mic card, line 794),
`PRIVACY.md`.

Tests: `agent/PhoneBox.Agent.Tests/` (`AssistantFixtures.cs`, `MicPrivacyTests.cs`, `AssistantConfigTests.cs`,
`AssistantToolsTests.cs`, `AssistantRulesTests.cs`, `AssistantMcpEndpointTests.cs`, `StreamJsonTests.cs`,
`ClaudeCodeBrainTests.cs`, `AssistantServiceTests.cs`, `AssistantApiGateTests.cs`, `OwnerMcpServersTests.cs`);
`android/app/src/test/java/net/oxog/phonebox/deskpanel/` (`MicGateTest.kt`, `wake/WakeGateTest.kt`,
`wake/WakePhrasesTest.kt`, `wake/WakeListenerTest.kt`, `ManifestTest.kt`); `tools/ui-tests/voice-assistant.spec.js`.

---

## Phase 0: Spike (thrown away)

### Task 0: Measure the wake-word engine and the Claude Code controls

The owner must be present: the phone must be connected, and the owner speaks the test phrases. Do not commit spike
code. Keep only the results and the fixtures.

**Files:**
- Modify: `docs/superpowers/specs/2026-12-06-voice-assistant-design.md` (new section "Spike results")
- Create: `agent/PhoneBox.Agent.Tests/AssistantFixtures.cs`

**Interfaces:**
- Produces: the phone's API level and ABIs; go or no-go for sherpa-onnx; the sherpa-onnx AAR source, version and
  SHA-256; the lowest API level it runs on; the token line of each preset; the sensitivity values; the keywords form
  that works (`createStream(keywords)` or a keywords file); the Claude Code facts (a) to (f) below; the constants
  `AssistantFixtures.InitLine`, `TextDeltaLines` (string[]), `ToolUseLine`, `ResultSuccessLine`, `ResultErrorLine`,
  `UserLineExample`.

- [ ] **Step 1:** Connect the phone. Run `adb shell getprop ro.build.version.sdk` and
  `adb shell getprop ro.product.cpu.abilist`. Write down the values.
- [ ] **Step 2:** Build the sherpa-onnx keyword-spotting Android example with the model
  `sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01` (int8 encoder and joiner) for the phone's ABI. The owner
  installs it. If it cannot run on the phone's API level, stop and give the numbers to the owner: the fallback
  (openWakeWord) needs a new plan section.
- [ ] **Step 3:** Make the token lines with
  `sherpa-onnx-cli text2token --tokens tokens.txt --tokens-type bpe --bpe-model bpe.model in.txt out.txt`. Input
  lines: `DEXTER @DEXTER`, `HEY DEXTER @HEY_DEXTER`, `HEY JARVIS @HEY_JARVIS`.
- [ ] **Step 4:** Measure each preset at `normal`. Detection: 10 tries at 1 m (target: at least 9). False triggers: one
  8-hour run of normal desk sound, detections logged (target: at most 1). CPU: the app's average with
  `adb shell top -b -d 10 -n 30` (target: at most 15 % of one core). Also the APK size increase. If a target fails, try
  `low` and `high`, and write down the values that pass. If `dexter` fails the false-trigger target at every
  sensitivity, make `hey-dexter` the default (spec section 2) in the spec and in Tasks 4 and 5.
- [ ] **Step 5:** In an empty folder, start Claude Code with the arguments of spec section 5 and a stub MCP server with
  one tool, `echo`. Record:
  (a) all stdout lines of a turn that calls `echo`;
  (b) whether the permission prompt tool is called for a tool that `--allowedTools` lists (expected: no), and which form
  allows all `phonebox` tools (`mcp__phonebox__*` or `mcp__phonebox`);
  (c) whether a PermissionRequest or Stop hook reaches the agent with `--settings '{"disableAllHooks":true}'`
  (expected: no);
  (d) the time to the first text of a warm process (target: at most 2.5 s);
  (e) whether a stdin interrupt request stops a running turn, or only a kill does;
  (f) the stdin line that starts a turn, and the MCP `protocolVersion` that Claude Code sends.
- [ ] **Step 6:** Record one error result: run the same command with `HOME=$(mktemp -d)`, so that Claude Code is
  logged out.
- [ ] **Step 7:** Write the section "Spike results" in the spec. Put the lines of Steps 5 and 6 into
  `AssistantFixtures.cs` as `internal const string` raw string literals.
- [ ] **Step 8:** Commit.

```bash
git add docs/superpowers/specs/2026-12-06-voice-assistant-design.md agent/PhoneBox.Agent.Tests/AssistantFixtures.cs
git commit -m "Voice assistant: record the wake-word and Claude Code spike results"
```

## Phase 1: Privacy switch

### Task 1: One microphone gate on the phone

**Files:**
- Create: `MicGate.kt`, `MicGates.kt`
- Modify: `Dictation.kt:40` (`start`), `PanelHome.kt:66` (`onPermissionRequest`), `MainActivity.kt` (Bridge, near
  line 1210), `www/main.js:69` (`BRIDGE`), `www/panel-home.js:417` (`speechError`)
- Test: `android/app/src/test/java/net/oxog/phonebox/deskpanel/MicGateTest.kt`

**Interfaces:**
- Produces:

```kotlin
interface PrivacyStore { fun load(): Boolean; fun save(on: Boolean); fun lastRequest(): String?; fun saveRequest(id: String) }
class MicGate(store: PrivacyStore) {
    enum class Source { PANEL, TILE, LAPTOP }
    val on: Boolean
    fun canOpen(): Boolean                                                  // !on
    fun set(on: Boolean, source: Source, request: String? = null): Boolean  // true = the state changed; blank request = none
    fun addListener(listener: (Boolean) -> Unit): () -> Unit                // returns the remover
}
object MicGates { fun of(context: Context): MicGate }                       // one per process, on applicationContext
```

  Bridge: `micPrivacy(key): Boolean`; `setMicPrivacy(key, on: Boolean, source: String, request: String)`, where
  `source` is `panel` or `laptop`. Native → JS: `window.onMicPrivacy(on)`. New Dictation error code: `privacy`.

- [ ] **Step 1:** Write the failing tests (an in-memory fake `PrivacyStore`):

```kotlin
@Test fun offByDefault() { val g = MicGate(store); assertFalse(g.on); assertTrue(g.canOpen()) }
@Test fun turningOnNotifiesOnceAndPersists() {
    g.addListener { seen += it }; assertTrue(g.set(true, PANEL)); assertFalse(g.set(true, PANEL))
    assertEquals(listOf(true), seen); assertTrue(store.load())
}
@Test fun laptopCanOnlyTurnPrivacyOn() { g.set(true, PANEL); assertFalse(g.set(false, LAPTOP, "r1")); assertTrue(g.on) }
@Test fun replayedLaptopRequestIsIgnored() {
    assertTrue(g.set(true, LAPTOP, "r1")); g.set(false, PANEL); assertFalse(g.set(true, LAPTOP, "r1")); assertFalse(g.on)
}
@Test fun stateSurvivesANewGate() { MicGate(store).set(true, TILE); assertTrue(MicGate(store).on) }
```

- [ ] **Step 2:** Run `cd android && ./gradlew testDebugUnitTest --tests '*MicGateTest'`. Expected: FAIL (`MicGate` is
  unresolved).
- [ ] **Step 3:** Implement `MicGate` (`set` is `@Synchronized`; listeners run on the caller's thread) and `MicGates`.
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5:** Use the gate:
  - `Dictation.start`: if `!gate.canOpen()`, post `send("error", "privacy", id)` and return the id. Start nothing and
    ask for no permission.
  - A gate listener in `Dictation`: privacy on → cancel the running session and the request that waits for the
    permission (`send("error", "cancelled", id)`).
  - `PanelHome.kt` `onPermissionRequest`: deny if `!gate.canOpen()`. A gate listener closes the recorder dialog when
    privacy turns on.
  - Bridge `micPrivacy` and `setMicPrivacy`. A gate listener calls `window.onMicPrivacy(on)` on the UI thread.
  - `speechError('privacy')` returns "The microphone is off (privacy). Turn privacy off to use it."
  - Add `'micPrivacy', 'setMicPrivacy'` to `BRIDGE`.
- [ ] **Step 6:** Run `./gradlew testDebugUnitTest lintDebug assembleDebug`. Expected: PASS, no NewApi error.
- [ ] **Step 7:** Commit: `git commit -m "Microphone privacy: one gate for every phone microphone path"`.

### Task 2: Privacy controls on the phone

**Files:**
- Create: `MicPrivacyTile.kt`
- Modify: `AndroidManifest.xml` (a service like `PanelTile`, line 192), `res/values/strings.xml` (`mic_privacy_tile`
  = "Mic privacy"), `www/panel-home.js:99-108` (top bar), `www/panel-home.css`
- Test: `ManifestTest.kt`, `tools/ui-tests/voice-assistant.spec.js` (new)

**Interfaces:**
- Consumes: `MicGates.of(context)`, `micPrivacy`, `setMicPrivacy`, `window.onMicPrivacy` (Task 1).

- [ ] **Step 1:** Write the failing tests:

```kotlin
@Test fun micPrivacyTileIsDeclared() {
    val tile = Regex("""<service[^>]*android:name="\.MicPrivacyTile"[^>]*>""").find(manifest)!!.value
    assertTrue(tile.contains("""android:permission="android.permission.BIND_QUICK_SETTINGS_TILE""""))
    assertTrue(tile.contains("""android:enabled="@bool/quick_settings_tile""""))
}
```

```js
test('privacy button toggles and shows the state', async ({ page }) => {
  // fake bridge: micPrivacy(k) → window.priv; setMicPrivacy(k, on, src, req) → window.calls.push([on, src, req])
  const btn = page.getByRole('button', { name: 'Microphone privacy' });
  await expect(btn).toHaveAttribute('aria-pressed', 'false');
  await btn.click();
  expect(await page.evaluate(() => window.calls)).toEqual([[true, 'panel', '']]);
  await page.evaluate(() => window.onMicPrivacy(true));
  await expect(btn).toHaveAttribute('aria-pressed', 'true');
});
test('privacy button fits at 610 x 320', ...); // the corner buttons do not overlap the brand title (bounding boxes)
```

- [ ] **Step 2:** Run `./gradlew testDebugUnitTest --tests '*ManifestTest'` and
  `npx playwright test voice-assistant.spec.js`. Expected: FAIL.
- [ ] **Step 3:** Implement:
  - `MicPrivacyTile`: `onStartListening` shows `STATE_ACTIVE` when privacy is on, else `STATE_INACTIVE`. `onClick`
    calls `MicGates.of(this).set(!on, TILE)`. On API 24+, a gate listener in `MicGates` calls
    `TileService.requestListeningState(context, ComponentName(context, MicPrivacyTile::class.java))`.
  - Panel: `iconButton(on ? 'mic-off' : 'mic', 'Microphone privacy', toggle, 'home-privacy')` before the Voice command
    button, with `aria-pressed`. Show it only when `bridge?.micPrivacy` exists. Add the privacy state to `navKey`
    (line 95). `window.onMicPrivacy` renders the bar again.
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5:** Commit: `git commit -m "Microphone privacy: Home button and Quick Settings tile"`.

### Task 3: The laptop side of privacy

**Files:**
- Create: `Assistant/MicPrivacyState.cs`, `Assistant/AssistantApi.cs` (privacy routes only), `www/locale-zz-assistant.js`
- Modify: `Program.cs` (register `MicPrivacyState`; `AssistantApi.Map(app)` after line 1358), `PhoneMic.cs:90`
  (`Enabled`), `MainActivity.kt` (report the state), `www/main.js:1806` (`handleEvent`), `settings.html` (new card
  "Voice assistant" after line 794, privacy row only), `www/index.html` and `settings.html:1166` (script tags),
  `PRIVACY.md`
- Test: `agent/PhoneBox.Agent.Tests/MicPrivacyTests.cs`, `voice-assistant.spec.js`

**Interfaces:**
- Produces:

```csharp
public sealed class MicPrivacyState(PushStore push, TimeProvider clock) {
    public bool On { get; }            // the last phone report; true from RequestOn until the next report
    public long ReportedAt { get; }    // unix ms; 0 = never
    public void Report(bool on);
    public string RequestOn();         // On = true; emits "mic-privacy" {value: "on", request: <id>}; returns the id
}
```

  Routes:
  - `POST /api/panel-home/mic-privacy?id=<uuid>&value=on|off` → 200 `{ok: true}`, 400 for another value. Normal phone
    authentication only.
  - `POST /api/settings/mic-privacy-on` → 200 `{request}`.
  - `GET /api/settings/assistant` → `{privacy: {on, reportedAt}}` (Task 11 adds `brain`).

  Panel: `handleEvent` dispatches `new CustomEvent('phonebox-mic-privacy', {detail: e.data})`. Its listener calls
  `bridge.setMicPrivacy(true, 'laptop', detail.request)`. Phone: off the UI thread,
  `link.request("POST", "/api/panel-home/mic-privacy?id=$uuid&value=$value", ByteArray(0), "text/plain", 23000)`, at
  each gate change and at each stream `open`.

- [ ] **Step 1:** Write the failing tests (plain `[Fact]` with a fake `TimeProvider`; the gate tests follow
  `HaSpeakerGateTests`: real sockets on the local, USB and Wi-Fi ports):
  - `PhoneReportSetsTheState`: `Report(true)` → `On == true`, `ReportedAt == now`.
  - `RequestOnEmitsOneEventWithItsRequestId`: `var id = s.RequestOn();` → one `mic-privacy` event in `PushStore`,
    `data.value == "on"`, `data.request == id`, and `On == true`.
  - `PhoneMicIsOffWhilePrivacyIsOn`: a `PhoneMic` with a fake output factory and `phoneMic.enabled = true` →
    `Report(true)` → `Enabled == false`; `Report(false)` → `Enabled == true`.
  - `PrivacyRouteTakesOnlyOnOrOff`: `value=maybe` → 400; `value=on` → 200 and `On == true`.
  - `PrivacyOnRouteIsLocalOnly`: `POST /api/settings/mic-privacy-on` on the Wi-Fi port → not 200, and no event.
  - Playwright `the panel forwards the request id`:
    `onAgentStream('event', JSON.stringify({seq: 5, kind: 'mic-privacy', data: {value: 'on', request: 'r1'}, at: Date.now()}))`
    → `calls` equals `[[true, 'laptop', 'r1']]`.
- [ ] **Step 2:** Run `dotnet test agent/PhoneBox.Agent.Tests --filter "FullyQualifiedName~MicPrivacy"` and the
  Playwright file. Expected: FAIL.
- [ ] **Step 3:** Implement:
  - `PhoneMic` gets `MicPrivacyState` in its constructors (optional in the internal test constructor). `Enabled` adds
    `&& !_privacy.On`. When `On` turns true, stop a running capture with the path that `phoneMic.enabled = false` uses.
  - Settings card: title "Voice assistant"; state line "Phone microphone: privacy on", "Phone microphone: privacy off"
    or "Phone microphone: no report yet"; button "Turn on privacy"; hint "Only a tap on the phone turns privacy off."
    Keys `s.assistant.*` in `locale-zz-assistant.js`.
  - `PRIVACY.md` row "Microphone privacy".
- [ ] **Step 4:** Run the agent tests, `voice-assistant.spec.js` and `i18n-coverage.spec.js`. Expected: PASS.
- [ ] **Step 5:** Commit: `git commit -m "Microphone privacy: laptop request, phone report and Phone mic stop"`.

## Phase 2: Wake word, Review mode

### Task 4: Assistant settings

**Files:**
- Create: `Assistant/AssistantConfig.cs`
- Modify: `Config.cs` (`public AssistantConfig Assistant { get; set; } = new();` after `PhoneMic`, line 88;
  `Normalize` calls `c.Assistant.Normalize()`; `ToPublic` adds `assistant = Assistant.ForPhone()`), `settings.html`
  (card fields), `locale-zz-assistant.js`
- Test: `AssistantConfigTests.cs`

**Interfaces:**
- Produces:

```csharp
public sealed class AssistantConfig {
    public bool Enabled { get; set; }                     // false
    public bool WakeWord { get; set; }                    // false
    public string Phrase { get; set; } = "dexter";        // dexter | hey-dexter | hey-jarvis
    public string Sensitivity { get; set; } = "normal";   // low | normal | high
    public string Mode { get; set; } = "review";          // review | direct
    public string Brain { get; set; } = "claude-code";    // claude-code | rules (Task 17 adds claude-api)
    public string CliModel { get; set; } = "";            // "" = Claude Code's default
    public string Effort { get; set; } = "low";           // low | medium | high
    public bool SpeakReplies { get; set; } = true;
    public int FollowUpSeconds { get; set; } = 120;       // 30..600
    public Dictionary<string, string> Tiers { get; set; } = new();   // tool → auto | confirm | tap | off
    public List<string> McpServers { get; set; } = [];
    internal void Normalize();
    public object ForPhone();   // enabled, wakeWord, phrase, sensitivity, mode, speakReplies, followUpSeconds
}
```

- [ ] **Step 1:** Write the failing tests:
  - `DefaultsMatchTheSpec` (each default above).
  - `UnknownValuesFallBack`: `Phrase "hey-siri"` → `"dexter"`; `Sensitivity "max"` → `"normal"`;
    `Mode "auto"` → `"review"`; `Brain "gpt"` → `"claude-code"`; `Effort "ultra"` → `"low"`.
  - `FollowUpIsClamped`: 5 → 30; 9999 → 600.
  - `TiersKeepOnlyKnownValues`: `{"ha_switch":"auto","get_status":"yolo"}` → `{"ha_switch":"auto"}`.
  - `CliModelIsOneSafeWord`: `"claude-haiku-5-5"` stays; `"x --dangerously-skip-permissions"` → `""` (allowed:
    `^[A-Za-z0-9._\[\]-]{1,64}$`).
  - `PhoneSeesNoTiersModelOrServers`: `JsonSerializer.Serialize(cfg.ForPhone())` has no `tiers`, `cliModel` or
    `mcpServers`.
  - `PublicConfigCarriesTheAssistant`: the JSON of `new AgentConfig().ToPublic()` has `assistant.enabled == false`.
- [ ] **Step 2:** Run `dotnet test agent/PhoneBox.Agent.Tests --filter "FullyQualifiedName~AssistantConfig"`.
  Expected: FAIL.
- [ ] **Step 3:** Implement. Add the fields to the settings card with `data-bind="assistant.<key>"`, as the Phone mic
  card does: switches (enabled, wake word, speak replies); selects (phrase, sensitivity, brain, effort); the Review /
  Direct choice with the hint "Direct: a spoken request runs without a tap. Actions marked Tap still need a tap on the
  phone."; a text field (CLI model); a number (follow-up seconds).
- [ ] **Step 4:** Run the agent tests and `i18n-coverage.spec.js`. Expected: PASS.
- [ ] **Step 5:** Commit: `git commit -m "Voice assistant: settings"`.

### Task 5: Wake-word logic

**Files:**
- Create: `wake/WakeGate.kt`, `wake/WakePhrases.kt`, `wake/WakeEngine.kt`, `wake/WakeListener.kt`
- Test: `src/test/java/net/oxog/phonebox/deskpanel/wake/WakeGateTest.kt`, `WakePhrasesTest.kt`, `WakeListenerTest.kt`

**Interfaces:**
- Consumes: the token lines and sensitivity values of Task 0.
- Produces:

```kotlin
enum class WakeState(val js: String) { ARMED("armed"), OFF("off"), PRIVACY("privacy"), OFFLINE("offline"),
    BUSY("busy"), MIC_BUSY("mic-busy"), NO_PERMISSION("no-permission"), UNSUPPORTED("unsupported") }
enum class Sensitivity(val threshold: Double, val boost: Double) { LOW(0.35, 1.0), NORMAL(0.25, 1.5), HIGH(0.15, 2.0) }
data class WakeInputs(val enabled: Boolean = false, val phrase: String = "dexter",
    val sensitivity: Sensitivity = Sensitivity.NORMAL, val privacy: Boolean = false, val micGranted: Boolean = false,
    val supported: Boolean = true, val online: Boolean = false, val resumed: Boolean = false,
    val dictating: Boolean = false, val recording: Boolean = false, val speaking: Boolean = false)
object WakeGate { fun state(i: WakeInputs, held: Boolean, micBusy: Boolean): WakeState }
object WakePhrases {
    val ids: List<String>                                   // dexter, hey-dexter, hey-jarvis
    fun normalize(id: String?): String                      // unknown → "dexter"
    fun keywordLine(id: String, s: Sensitivity): String     // "<tokens> :<boost> #<threshold> @<ID>"
}
interface WakeEngine : java.io.Closeable { fun accept(samples: FloatArray): String?; fun reset() }
interface AudioSource : java.io.Closeable { fun open(): Boolean; fun read(buffer: ShortArray): Int }
class WakeListener(engine: (WakeInputs) -> WakeEngine?, audio: () -> AudioSource, clock: () -> Long,
                   onDetected: (String) -> Unit, onState: (WakeState) -> Unit) {
    fun update(inputs: WakeInputs)   // evaluates the gate; opens or closes the microphone; a new phrase or sensitivity makes a new engine
    fun release()                    // the panel ended the turn
    fun step(): Boolean              // reads and checks one chunk; false = not listening now
    fun nextCheckAt(): Long?         // the time of the next re-arm or retry, or null
    fun close()
    companion object { const val SAMPLE_RATE = 16_000; const val CHUNK = 1_600; const val REARM_MS = 1_500L
                       const val HOLD_MAX_MS = 90_000L; const val BUSY_RETRY_MS = 30_000L }
}
```

  `WakeGate.state` order: `!enabled` → OFF; `!supported` → UNSUPPORTED; `privacy` → PRIVACY; `!micGranted` →
  NO_PERMISSION; `!online` → OFFLINE; `!resumed` → OFF; `dictating || recording || speaking || held` → BUSY;
  `micBusy` → MIC_BUSY; else ARMED. The listener reads audio only in ARMED.

- [ ] **Step 1:** Write the failing tests:
  - WakeGate: `armedWhenNothingBlocks` (enabled, granted, online, resumed → ARMED); `privacyWinsOverOffline`;
    `offWinsOverPrivacy`; `aSpokenReplyBlocks` (speaking → BUSY); `aHeldWakeBlocks`; `pausedPanelIsOff`;
    `busyMicrophone` (→ MIC_BUSY).
  - WakePhrases: `normalLineForDexter` → `"<Task 0 tokens> :1.5 #0.25 @DEXTER"`; `unknownPhraseFallsBack`;
    `numbersUseADotInEveryLocale` (`Locale.setDefault(Locale.GERMANY)` → the line contains `":1.5 #0.25"`; restore the
    locale after the test).
  - WakeListener (a fake audio source that counts `open` and `close`, a fake engine that detects on the third chunk,
    a manual clock):

```kotlin
@Test fun detectionClosesTheMicrophoneBeforeTheCallback() { /* in onDetected: assertTrue(audio.closed) */ }
@Test fun noListeningWhileHeld() { detect(); assertFalse(l.step()); assertEquals(1, audio.opens); assertEquals(WakeState.BUSY, states.last()) }
@Test fun rearmsOneAndAHalfSecondsAfterRelease() {
    detect(); l.release(); now += 1_499; l.update(inputs); assertFalse(l.step())
    now += 1; l.update(inputs); assertTrue(l.step()); assertEquals(2, audio.opens)
}
@Test fun rearmsNinetySecondsAfterDetectionWithoutRelease() { detect(); now += 90_000; l.update(inputs); assertTrue(l.step()) }
@Test fun privacyStopsWithinOneChunk() {
    l.step(); l.update(inputs.copy(privacy = true)); assertFalse(l.step()); assertTrue(audio.closed)
    assertEquals(WakeState.PRIVACY, states.last())
}
@Test fun busyMicrophoneRetriesAfterThirtySeconds() {
    audio.fail = true; l.update(inputs); assertEquals(WakeState.MIC_BUSY, states.last())
    now += 29_999; l.update(inputs); assertEquals(1, audio.opens); now += 1; l.update(inputs); assertEquals(2, audio.opens)
}
@Test fun unsupportedEngineNeverOpensTheMicrophone() { /* factory returns null → UNSUPPORTED, audio.opens == 0 */ }
@Test fun engineIsResetAfterADetection() { detect(); assertEquals(1, engine.resets) }
@Test fun aNewPhraseMakesANewEngine() { l.update(inputs.copy(phrase = "hey-dexter")); assertEquals(2, engines.size); assertTrue(engines[0].closed) }
```

  One chunk is 100 ms, so privacy releases the microphone within the 200 ms limit.

- [ ] **Step 2:** Run `./gradlew testDebugUnitTest --tests '*wake*'`. Expected: FAIL.
- [ ] **Step 3:** Implement. `keywordLine` formats numbers with `Locale.ROOT`. `step()` converts the 16-bit samples to
  floats (`/ 32768f`).
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5:** Commit: `git commit -m "Wake word: gate, phrases and listen loop"`.

### Task 6: sherpa-onnx engine and phone wiring

**Files:**
- Create: `wake/SherpaWakeEngine.kt`, `wake/MicAudioSource.kt`, `android/app/src/main/assets/kws/` (the encoder,
  decoder and joiner `.onnx` files and `tokens.txt` of Task 0, and the model's licence file)
- Modify: `android/app/build.gradle.kts` (the sherpa-onnx dependency of Task 0; `androidResources { noCompress += "onnx" }`;
  the ABIs of Task 0, default `arm64-v8a` and `armeabi-v7a`), `MainActivity.kt` (the listener, its thread, lifecycle
  at lines 763 and 802, bridge methods), `www/main.js:69` (`BRIDGE` adds `setWake`, `wakeState`, `releaseWake`),
  `PRIVACY.md` (row "Wake word")

**Interfaces:**
- Consumes: Task 5 (all), `MicGates.of`, `Dictation` (a session runs), `PanelHome` (the recorder shows).
- Produces:
  - `SherpaWakeEngine.create(assets: AssetManager, phrase: String, s: Sensitivity): SherpaWakeEngine?` — null if the
    native library does not load or the API level is below the Task 0 minimum.
  - `MicAudioSource()` — source `VOICE_RECOGNITION`, 16 kHz, mono, 16-bit. `open()` is false if `AudioRecord` does
    not initialize or does not record.
  - Bridge `setWake(key, json)` with `{enabled, phrase, sensitivity, online}`; `wakeState(key): String`;
    `releaseWake(key)`. Native → JS: `window.onWakeWord(phraseId)`, `window.onWakeState(state)`.

- [ ] **Step 1:** Add the dependency and the assets. Implement the two adapters with the keywords form that Task 0
  confirmed.
- [ ] **Step 2:** Wire `MainActivity`. One `WakeListener` and one thread named `wake`: it calls `step()` while
  `step()` returns true, and else it waits for `update`, `release` or `nextCheckAt()`. Inputs: `resumed` from
  `onResume` and `onPause` (stop the listener in `onPause` before `dictation.cancel(0)`, line 807); `privacy` from a
  gate listener; `dictating` and `recording` from `Dictation` and `PanelHome`; `speaking` is false until Task 12; the
  rest from `setWake`. On a detection: a short beep (`ToneGenerator`, `TONE_PROP_BEEP`, 120 ms), the existing haptic
  helper, then `window.onWakeWord(id)` on the UI thread. Log `detected <phrase id>` with the tag `PhoneBoxWake`. Log no
  audio data.
- [ ] **Step 3:** Run `./gradlew testDebugUnitTest lintDebug assembleDebug`. Expected: PASS.
- [ ] **Step 4:** Check on the phone (the owner installs the APK; the assistant and the wake word are on in the
  settings):
  - "Dexter" at 1 m → a beep within 1 s; `adb logcat -s PhoneBoxWake` shows `detected dexter`.
  - Privacy on → within 1 s, `adb shell dumpsys audio` shows no recording client of `net.oxog.phonebox.deskpanel`.
  - Screen off, then another app in front → the same check passes.
- [ ] **Step 5:** Commit: `git commit -m "Wake word: sherpa-onnx keyword spotting on the phone"`.

### Task 7: The wake word opens Voice command (Review mode)

**Files:**
- Modify: `www/panel-home.js` (indicator, `window.onWakeWord`, `window.onWakeState`, `setWake` calls, release),
  `www/panel-home.css`
- Test: `voice-assistant.spec.js`

**Interfaces:**
- Consumes: `setWake`, `wakeState`, `releaseWake`, `window.onWakeWord`, `window.onWakeState` (Task 6);
  `cfg.assistant` (Task 4); `online()` (main.js).

  Behavior:
  - The panel calls `bridge.setWake(JSON.stringify({enabled: a.enabled && a.wakeWord, phrase, sensitivity, online: online()}))`
    at start and when the config or `online()` changes.
  - `onWakeWord` opens the Voice command sheet in its last mode and starts the speech recognizer, as a tap on the
    sheet's microphone does.
  - The panel calls `releaseWake()` one time when the sheet closes, when a command runs, or when the recognizer ends
    without text.
  - Indicator: the class `armed` on the Voice command button only in the state `armed`. The button's label tells the
    state: "Listening for “Dexter”", "Wake word off", "Microphone privacy is on", "Laptop offline", "Busy",
    "Microphone busy", "Tap the microphone to allow it", "Wake word not supported on this phone".

- [ ] **Step 1:** Write the failing tests:

```js
test('wake word opens Voice command and listens', async ({ page }) => {
  await page.evaluate(() => window.onWakeWord('dexter'));
  await expect(page.getByRole('dialog')).toBeVisible();
  expect(await page.evaluate(() => window.listens)).toBe(1);
  await page.evaluate(() => window.onAndroidSpeech('final', 'next track', 7));
  // the review shows "next track"; no request was sent; closing the sheet calls releaseWake once
});
test('privacy during a wake turn sends nothing', async ({ page }) => {
  // onWakeWord → onAndroidSpeech('error', 'privacy', 7)
  // shows "The microphone is off (privacy). Turn privacy off to use it."; no POST at all; releaseWake called once
});
test('indicator follows the wake state', ...);              // 'armed' → class armed; 'privacy' → no class, label has "privacy"
test('setWake gets the settings and the link state', ...);  // JSON = {enabled: true, phrase: 'dexter', sensitivity: 'normal', online: true}
```

- [ ] **Step 2:** Run `npx playwright test voice-assistant.spec.js`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the file at 780 x 360 and at 610 x 320. Expected: PASS.
- [ ] **Step 5:** Commit: `git commit -m "Wake word: open Voice command and listen"`.

## Phase 3: Assistant core

### Task 8: Tools, tiers and phrase rules

**Files:**
- Create: `Assistant/AssistantTools.cs`, `Assistant/AssistantRules.cs`
- Modify:
  - `Program.cs:1298`: move the body of `/api/media/{action}` into
    `internal static Task<(bool Ok, object? Media)> MediaAction(string action, long? ms, MediaMonitor media, ControlDeck deck, CancellationToken ct)`;
    the route calls it.
  - `PanelHome.cs`: make `GroupWidget`, `Workspaces`, `Executable`, `Services` and `Probe` internal. Move the part of
    `Launch` after its input checks into
    `internal static Task<(bool Opened, string? Error)> StartTaskAsync(WidgetConfig widget, VoiceTask task, SessionMonitor monitor)`.
  - `AssistantConfig.Normalize`: drop tier names that are not in `AssistantTools.Names`.
- Test: `AssistantToolsTests.cs`, `AssistantRulesTests.cs`

**Interfaces:**
- Produces:

```csharp
public enum Tier { Off, Auto, Confirm, Tap }
public sealed record ToolResult(bool Ok, string Text);                     // one short sentence
public sealed record TurnScope(AgentConfig Config, WidgetConfig HomeWidget);
public sealed record AssistantTool(string Name, string Description, JsonElement Schema, Tier Default,
    Func<JsonElement, Tier> Floor, Func<JsonElement, TurnScope, string> Describe,
    Func<JsonElement, TurnScope, CancellationToken, Task<ToolResult>> Run);
public sealed class AssistantTools {
    public AssistantTools(IServiceProvider services);                      // the real tools
    internal AssistantTools(IEnumerable<AssistantTool> tools);             // tests
    public static IReadOnlyList<string> Names { get; }
    public AssistantTool? Find(string name);
    public static string? Validate(AssistantTool tool, JsonElement input); // null = valid; else the problem in one sentence
    public Tier TierFor(AssistantTool tool, JsonElement input, AssistantConfig cfg); // Off stays Off; else max(setting ?? default, floor)
    public IEnumerable<AssistantTool> Visible(AssistantConfig cfg);       // the tools whose tier is not Off
}
public sealed record RuleMatch(string Tool, JsonElement Input);
public static class AssistantRules { public static RuleMatch? Match(string text, AgentConfig cfg); }
```

  `Validate` supports what the schemas use: `type` (object, string, integer, boolean), `properties`, `required`, `enum`,
  `minimum`, `maximum`, `maxLength`, `additionalProperties: false`.

  The v1 tools (spec section 6):

| Tool | Input | Default tier | Handler |
|---|---|---|---|
| `get_status` | `{}` | auto | `SystemMonitor.Snapshot()` |
| `now_playing` | `{}` | auto | `ControlDeck.EffectiveMedia(MediaMonitor.Snapshot())` |
| `media_control` | `action`: `playpause` \| `next` \| `prev` | auto | `Program.MediaAction` |
| `set_volume` | `level`: integer 0–100 | auto | `AudioControl.SetVolume`, then `StateSignal.Poke()` |
| `run_shortcut` | `name`: string ≤ 100 (a shortcut label, case ignored) | confirm | `Shortcuts.Run(cfg, id, log, push, audio)`; an error goes through `Program.HintOrGeneric` |
| `list_ai_sessions` | `{}` | auto | `SessionMonitor.Snapshot()` |
| `start_ai_task` | `client`: `claude` \| `codex` \| `agy`; `prompt`: string ≤ 2000; `workspace`: `home` \| `project` (optional) | confirm | `PanelHome.StartTaskAsync` |
| `calendar_today` | `{}` | auto | `CalendarMonitor.Snapshot()`, the rest of today |
| `ha_states` | `{}` | auto | `HomeAssistant.StatesAsync` for the entities of the `ha` and `ha-player` widgets on enabled pages |
| `ha_switch` | `entity`: string ≤ 255; `on`: boolean | confirm; floor tap for `lock.`, `cover.`, `siren.` | `HomeAssistant.SwitchAsync(entity, on)`; it refuses an entity that no widget allows |
| `service_status` | `{}` | auto | `PanelHome.Services` and `PanelHome.Probe` |

  `Describe` examples: "Set the laptop volume to 30 %", "Turn off Desk lamp" (the friendly name if known, else the
  entity id), "Run the shortcut Focus", "Start a Claude Code task: <first 60 characters>".

- [ ] **Step 1:** Write the failing tests:
  - `V1ToolsHaveTheSpecDefaultTiers` (the table above).
  - `TierSettingCannotGoBelowTheFloor`: `Tiers["ha_switch"] = "auto"` → `light.desk` Auto; `lock.front`, `cover.garage`
    and `siren.hall` Tap.
  - `OffHidesATool`: `Tiers["set_volume"] = "off"` → not in `Visible`, and `TierFor` is Off.
  - `ValidateFindsTheProblem`: `set_volume` with `{"level":140}`, `{"level":"loud"}` or `{"level":30,"x":1}` → not
    null; `{"level":30}` → null.
  - `EmptySourcesGiveShortSentences`: no sessions → `list_ai_sessions` says "No AI sessions are running."; no events →
    `calendar_today` says "You have no more events today."
  - `HaSwitchRefusesAnEntityThatNoWidgetAllows` (a fake Home Assistant on an `HttpListener`, as in
    `HaSpeakerGateTests`) → `Ok == false`, and the fake got no service call.
  - Rules (a port of `recognizeAction`, panel-home.js:395, with the same patterns): `"volume 30"` and
    `"set the laptop volume to 30 percent"` → `set_volume {level: 30}`; `"volume 130"` → null; `"next"`,
    `"skip song"`, `"skip to the next track"` → `media_control next`; `"go back a song"` → `prev`; `"pause the music"`,
    `"resume"` → `playpause`; with a shortcut labelled "Terminal": `"open terminal"` and `"Terminal."` →
    `run_shortcut {name: "Terminal"}`; `"open spaceship"` → null; `"turn off the desk lamp"` → null.
- [ ] **Step 2:** Run
  `dotnet test agent/PhoneBox.Agent.Tests --filter "FullyQualifiedName~AssistantTools|FullyQualifiedName~AssistantRules"`.
  Expected: FAIL.
- [ ] **Step 3:** Implement. Register `AssistantTools` as a singleton.
- [ ] **Step 4:** Run all agent tests (the media and voice routes must still pass). Expected: PASS.
- [ ] **Step 5:** Commit: `git commit -m "Voice assistant: tools, tiers and phrase rules"`.

### Task 9: MCP endpoint

**Files:**
- Create: `Assistant/McpToken.cs`, `Assistant/AssistantMcpEndpoint.cs`
- Modify: `Program.cs` (register; map)
- Test: `AssistantMcpEndpointTests.cs`

**Interfaces:**
- Consumes: `AssistantTools` (Task 8).
- Produces:

```csharp
public sealed class McpToken { public string Value { get; } }   // 32 random bytes as hex, new at each agent start
public interface IAssistantTurns {                                // AssistantService implements it (Task 11)
    Task<ToolResult> RunToolAsync(string name, JsonElement input, CancellationToken ct);   // the tiers apply inside
    Task<string> ApproveAsync(string toolName, JsonElement input, CancellationToken ct);  // the permission-prompt answer as JSON text
}
public sealed class AssistantMcpEndpoint(AssistantTools tools, IAssistantTurns turns, McpToken token, ConfigStore cfg) {
    public static void Map(WebApplication app, int localPort);    // POST /mcp/phonebox
    internal Task<JsonObject?> HandleAsync(JsonObject request, CancellationToken ct);      // null for a notification
}
```

  Methods: `initialize` → `{protocolVersion: <the client's>, capabilities: {tools: {}}, serverInfo: {name: "phonebox", version}}`;
  `notifications/initialized` → HTTP 202 with no body; `ping` → `{}`; `tools/list` → the visible tools plus `approve`
  (input as Task 0 recorded, for example `{tool_name, input}`); `tools/call` →
  `{content: [{type: "text", text}], isError: !ok}`; another method → error -32601; bad JSON → error -32700. Replies are
  `application/json`. GET → 405. A request that is not on `localPort`, not from loopback, or without
  `Authorization: Bearer <token>` → 404. Body at most 64 KB.

- [ ] **Step 1:** Write the failing tests (a fake `IAssistantTurns` records its calls):
  - `InitializeEchoesTheClientVersion`.
  - `ToolsListShowsVisibleToolsAndApprove`: `Tiers["set_volume"] = "off"` → no `set_volume`; `approve` is there.
  - `ToolsCallGoesThroughTheTurns`: the fake returns `ToolResult(true, "Done.")` → text "Done.", `isError == false`.
  - `InvalidInputIsAToolErrorNotAThrow`: `set_volume {"level":"loud"}` → `isError == true`; the fake got no call.
  - `UnknownMethodIs32601`; `NotificationGetsNoBody`.
  - Real sockets: `WrongTokenIs404`, `WifiPortIs404`, `LocalPortWithTheTokenWorks`.
- [ ] **Step 2:** Run `--filter "FullyQualifiedName~AssistantMcpEndpoint"`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5:** Commit: `git commit -m "Voice assistant: loopback MCP endpoint for the tools"`.

### Task 10: Claude Code brain

**Files:**
- Create: `Assistant/IAssistantBrain.cs`, `Assistant/StreamJson.cs`, `Assistant/ClaudeProcess.cs`,
  `Assistant/ClaudeCodeBrain.cs`
- Modify: `ClaudeHook.cs:68,266` (a hook call whose `cwd` is the assistant work folder gets the "no decision" answer
  and makes no card), `Program.cs` (register; start the warm process when `assistant.enabled` and
  `brain == "claude-code"`)
- Test: `StreamJsonTests.cs`, `ClaudeCodeBrainTests.cs`

**Interfaces:**
- Consumes: `McpToken`, `Port`, `AssistantConfig`, `AssistantFixtures` (Task 0), `ToolProcess.Find("claude")` (as
  `PanelHome.Executable` uses it).
- Produces:

```csharp
public abstract record BrainEvent;
public sealed record BrainText(string Delta) : BrainEvent;
public sealed record BrainDone(string Text) : BrainEvent;
public sealed record BrainFailed(string Code, string Text) : BrainEvent;    // not-ready | crashed | error
public sealed record BrainStatus(bool Ready, string Text);                  // "Claude Code 2.1.337 ready", or the problem
public interface IAssistantBrain {
    BrainStatus Status { get; }
    IAsyncEnumerable<BrainEvent> AskAsync(string text, Guid conversation, CancellationToken ct);
}
public interface IClaudeProcess : IAsyncDisposable {
    Task WriteLineAsync(string line, CancellationToken ct);
    IAsyncEnumerable<string> ReadLinesAsync(CancellationToken ct);
    bool HasExited { get; }
}
public sealed record AssistantPaths(string WorkDir, string McpJson);   // ~/.local/share/phonebox/assistant/work, …/assistant/mcp.json
public static class StreamJson {
    public static string UserLine(string text);     // the stdin line of Task 0 (f)
    public static BrainEvent? Parse(string line);   // null = a line to ignore
}
public sealed class ClaudeCodeBrain(Func<IReadOnlyList<string>, string, IClaudeProcess> start, AssistantPaths paths,
    ConfigStore cfg, McpToken token, TimeProvider clock, ILogger<ClaudeCodeBrain> log) : IAssistantBrain {
    internal static IReadOnlyList<string> Args(AssistantConfig a, AssistantPaths p);
    internal const string VoiceRules = "<the exact text of spec section 5>";
}
```

  `mcp.json`:
  `{"mcpServers":{"phonebox":{"type":"http","url":"http://127.0.0.1:<Port>/mcp/phonebox","headers":{"Authorization":"Bearer <token>"}}}}`,
  written at start with mode 0600 (`File.SetUnixFileMode` on Linux and macOS). The process starts with
  `ProcessStartInfo.ArgumentList` (no shell), in `WorkDir`.

- [ ] **Step 1:** Write the failing tests (`FakeClaude : IClaudeProcess` plays fixture lines and records the lines it
  gets):
  - `ArgsMatchTheSpec`: `Args(new AssistantConfig(), paths)` equals the list of spec section 5, in order, with `""`
    after `--tools`, the `--allowedTools` form of Task 0, `--effort low`, and no `--model`. With
    `CliModel = "claude-haiku-5-5"`, the list ends with `--model`, `claude-haiku-5-5`.
  - `RecordedTurnParses`: the fixture lines → `BrainText` items whose joined text equals the `BrainDone` text.
  - `ErrorResultIsNotReady`: `ResultErrorLine` → `BrainFailed("not-ready", …)`; `Status.Ready` turns false with that
    text (at most 200 characters).
  - `OneProcessServesOneConversation`: two turns with the same conversation → 1 start.
  - `ANewConversationRestartsAUsedProcess`: conversation A, then B → 2 starts; the first process is disposed.
  - `IdleProcessIsReplacedAfterTheFollowUpTime`: advance the clock by `FollowUpSeconds` → the old process is
    disposed, and a new one starts.
  - `CrashedProcessRestartsOnNextTurn`: the fake exits during a turn → `BrainFailed("crashed", "Claude Code stopped. Try again.")`;
    the next turn starts a new process and ends with `BrainDone`.
  - `CancelEndsTheTurn`: cancel the token during a turn → the turn ends without `BrainDone`, by the method of Task 0
    (e) (an interrupt line, or a kill and a new warm process).
  - `MissingClaudeIsNotReady`: no executable → `Status == (false, "Claude Code is not installed on this laptop.")`.
  - `McpJsonIsPrivate` (Linux only): the file mode is `UserRead | UserWrite`.
  - `HookFromTheAssistantFolderMakesNoCard`: a PermissionRequest input with `cwd == paths.WorkDir` → no pending
    approval.
  - `LiveClaudeAnswers` (runs only when `PHONEBOX_LIVE_CLAUDE=1`): the real `claude`, "Reply with only the word OK" →
    a `BrainDone` that contains "OK" within 15 s.
- [ ] **Step 2:** Run `--filter "FullyQualifiedName~StreamJson|FullyQualifiedName~ClaudeCodeBrain"`. Expected: FAIL.
- [ ] **Step 3:** Implement. `Status` comes from `claude --version` at start ("Claude Code <version> ready") and from
  the last error result.
- [ ] **Step 4:** Run the tests. Then run `PHONEBOX_LIVE_CLAUDE=1 dotnet test agent/PhoneBox.Agent.Tests --filter LiveClaudeAnswers`
  one time on the laptop. Expected: PASS.
- [ ] **Step 5:** Commit: `git commit -m "Voice assistant: warm Claude Code brain"`.

### Task 11: Assistant service and routes

**Files:**
- Create: `Assistant/AssistantService.cs`
- Modify: `Assistant/AssistantApi.cs` (turn routes; `brain` in `GET /api/settings/assistant`), `Program.cs` (register
  `AssistantService` as itself and as `IAssistantTurns`)
- Test: `AssistantServiceTests.cs`, `AssistantApiGateTests.cs`

**Interfaces:**
- Consumes: `AssistantTools`, `AssistantRules`, `IAssistantBrain`, `ApprovalStore.AskAsync`, `PushStore.Emit`,
  `PanelHome.GroupWidget`.
- Produces:

```csharp
public enum TurnMode { Review, Direct }
public sealed class AssistantService(ConfigStore cfg, PushStore push, ApprovalStore approvals, AssistantTools tools,
    IAssistantBrain brain, TimeProvider clock, ILogger<AssistantService> log) : IAssistantTurns {
    public static readonly TimeSpan TurnLimit = TimeSpan.FromSeconds(45);
    public Guid? Current { get; }
    public void Start(Guid turn, Guid conversation, TurnMode mode, string text, TurnScope scope);  // cancels a running turn
    public bool Cancel(Guid turn);
}
```

  Events, through `push.Emit("assistant", …)`: `{turn, type: "say", text, final}` (at most one partial event per
  250 ms; a partial event carries the text so far), `{turn, type: "action", tool, text, ok}`,
  `{turn, type: "approval", id, text}`, `{turn, type: "done"}`, `{turn, type: "error", code, text}`. A cancelled turn
  emits nothing more.

  Turn flow:
  1. Rules first (`AssistantRules.Match`): the tool runs through the tier logic → `say` with its result → `done`.
  2. Else, if `brain == "rules"`: `say` "I can do volume, tracks and shortcuts. The AI assistant is off in the
     settings." → `done`.
  3. Else, if the brain is not ready: `error` `not-ready` "Claude Code is not ready on the laptop: <problem>."
  4. Else the brain. After 45 s: `error` `timeout` "That took too long."

  `RunToolAsync`: no current turn → "No request is active."; invalid input → the `Validate` text; tier Off → "That
  action is turned off in the settings."; Auto → run; Confirm in Review → run (the tap on Ask approved the request);
  Confirm in Direct → Task 13; Tap → an `approval` event "Tap Allow on the phone to <description>.", then an approval
  card (`Source` "PhoneBox assistant", `Tool` = the tool name, `Detail` = the description, `HighRisk` true, expiry at
  the end of the turn limit); "allow" → run, anything else → "You did not allow it." After a run: an `action` event.
  `ApproveAsync` in Phase 3: always `{"behavior":"deny","message":"PhoneBox allows only its own tools."}`.

  Routes (the gate of `/api/panel-home/voice` plus `assistant.enabled`; else 403):
  - `GET /api/panel-home/assistant` → `{mode, followUpSeconds, brain: {ready, text}}`.
  - `POST /api/panel-home/assistant?id=<guid>&mode=review|direct&conv=<guid>` with `{text, lang}` → 202 `{turn}`. Body
    over 16 384 bytes → 413. Text empty, over 2000 characters, or with a control character other than `\n` and `\t` →
    400. `mode=direct` while `assistant.mode` is `review` → 409 "Direct mode is off."
  - `POST /api/panel-home/assistant-cancel?id=<guid>` → 200, or 404 for an unknown turn.
  - `GET /api/settings/assistant` adds `brain: {ready, text}`.

- [ ] **Step 1:** Write the failing tests (a fake brain; tools from the internal `AssistantTools` constructor; real
  `PushStore` and `ApprovalStore`; `FakeTimeProvider`):
  - `RulePhraseRunsWithoutTheBrain`: "volume 30" → the `set_volume` fake ran with 30; the brain got no call; events
    `action`, `say`, `done`.
  - `BrainReplyBecomesSayEventsThenDone`: deltas "Hel" and "lo", then done "Hello" → at least one `say` with
    `final == false`, then `say {text: "Hello", final: true}`, then `done`. Each event has the turn id.
  - `NewTurnCancelsTheRunningTurn`: turn 1 waits in the brain; `Start` turn 2 → the token of turn 1 is cancelled; no
    event of turn 1 comes after the first event of turn 2.
  - `HungBrainEndsAt45Seconds`: advance the clock by 45 s → `error {code: "timeout", text: "That took too long."}`.
  - `RulesWorkWhenTheBrainIsNotReady`: "next track" → the tool runs; "what is the weather" → `error` `not-ready` with
    the spec text.
  - `ToolCallWithoutATurnIsRefused`; `OffToolIsRefused`; `ConfirmToolRunsInReviewMode`.
  - `TapToolWaitsForTheCard`: `Decide(id, "allow")` → the tool runs; `Decide(id, "deny")` → "You did not allow it.";
    the `approval` event comes first.
  - `LogsHoldNoText`: with a capturing logger, "secret phrase 123" (transcript) and "reply 456" (reply) are in no log
    message.
  - Gate (real sockets): `AssistantRoutesNeedVoiceControlAndTheAssistant` (403 both ways), `BodyOver16KbIs413`,
    `DirectModeIsRefusedWhenOff` (409), `ATurnStartsWith202`, `SettingsStatusIsLocalOnly`.
- [ ] **Step 2:** Run `--filter "FullyQualifiedName~AssistantService|FullyQualifiedName~AssistantApiGate"`. Expected:
  FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run all agent tests. Expected: PASS.
- [ ] **Step 5:** Commit: `git commit -m "Voice assistant: turns, tiers and routes"`.

### Task 12: Ask PhoneBox on the phone, with spoken replies

**Files:**
- Create: `www/assistant.js`, `Speaker.kt`
- Modify: `www/panel-home.js` (`openCommand`, line 473: mode `ask`; turn view), `www/panel-home.css`, `www/main.js`
  (`handleEvent` → `new CustomEvent('phonebox-assistant', {detail: e.data})`; `BRIDGE` adds `speak`, `stopSpeaking`),
  `MainActivity.kt` (`Speaker`, bridge, `window.onSpeechDone(id, ok)`, `speaking` into the wake inputs),
  `settings.html` (the brain status line from `GET /api/settings/assistant`; the tier list: one select per tool, bound
  to `assistant.tiers.<tool>`), `locale-zz-assistant.js`, `PRIVACY.md` (rows "Voice assistant" and "Spoken replies")
- Test: `voice-assistant.spec.js`

**Interfaces:**
- Consumes: the routes and events of Task 11.
- Produces:

```js
// assistant.js
export const STOP_WORDS = ['cancel', 'stop', 'never mind'];
export function startTurn(text, mode)   // → turn id; POST /panel-home/assistant?id=&mode=&conv=
export function cancelTurn()            // POST /panel-home/assistant-cancel?id=<current turn>
export function onTurn(listener)        // listener(event) for events of the current turn only
export function answerConfirm(id, yes)  // Task 14
export function confirmAnswer(text)     // Task 14: 'yes' | 'no'
```

```kotlin
class Speaker(context: Context, onDone: (id: String, ok: Boolean) -> Unit) {
    fun speak(text: String, id: String): Boolean   // false: no TTS engine
    fun stop()
    val speaking: Boolean
    fun close()
}
```

  Bridge `speak(key, text, id): Boolean`, `stopSpeaking(key)`.

  Behavior:
  - When `cfg.assistant.enabled`, the sheet shows "Ask PhoneBox" first (then "Laptop action", "New AI task"), and
    `onWakeWord` opens this mode.
  - Review: the text box and an **Ask** button. The reply area has `role="status"` and `aria-live="polite"`: the say
    text, action lines (✓ or ✗ with the description), the error line. **Cancel** shows while a turn runs.
  - A final `say` or an `error` is spoken when `speakReplies` is on.
  - An empty transcript → "I did not hear a request." and no request. A transcript that is one of `STOP_WORDS` →
    `cancelTurn()`, and the sheet closes.
  - If `streaming()` (main.js) stays false for 10 s during a turn → "Lost the laptop connection.", and the turn ends
    on the phone.
  - A new conversation id, unless the last turn ended less than `followUpSeconds` ago.
  - `releaseWake()` after the reply was spoken, after a cancel, and when the sheet closes.

- [ ] **Step 1:** Write the failing tests (the fake `speak` records its calls and returns true):
  - `ask mode sends the reviewed text`: `onAndroidSpeech('final', 'is the server ok', 7)` → no request yet; click Ask
    → a POST with `mode=review`, `id` and `conv` that are UUIDs, and the body `{text: 'is the server ok', lang}`.
  - `reply is shown and spoken`: the events `say {text: 'All', final: false}` and
    `say {text: 'All services are up.', final: true}` for that turn → the status area has "All services are up.", and
    `speak` was called one time with it.
  - `events of an old turn are ignored`: a `say` with another turn id shows nothing.
  - `empty transcript sends nothing`; `stop word cancels the turn` (POST `assistant-cancel?id=<turn>`).
  - `stream lost during a turn`: `onAgentStream('close', '{}')`, then `page.clock.fastForward(10000)` → "Lost the laptop
    connection."
  - `follow-up keeps the conversation`: turns 30 s apart → the same `conv`; 121 s apart → a new `conv`.
  - `not-ready error is shown and spoken`.
  - `sheet fits at 610 x 320`: a three-line reply → no horizontal overflow; Cancel and Ask are visible.
- [ ] **Step 2:** Run the file. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `voice-assistant.spec.js`, `grouped-home.spec.js` and `i18n-coverage.spec.js`, then
  `./gradlew testDebugUnitTest lintDebug assembleDebug`. Expected: PASS.
- [ ] **Step 5:** Check on the phone: "Dexter" → "Is the home server OK?" → tap Ask → a spoken answer.
- [ ] **Step 6:** Commit: `git commit -m "Voice assistant: Ask PhoneBox with spoken replies"`.

## Phase 4: Direct mode

### Task 13: Spoken confirmation in the agent

**Files:**
- Modify: `Assistant/AssistantService.cs`, `Assistant/AssistantApi.cs`
- Test: `AssistantServiceTests.cs`

**Interfaces:**
- Produces: `public bool Confirm(Guid confirmId, bool yes)` (false for an unknown or used id);
  `public static readonly TimeSpan ConfirmLimit = TimeSpan.FromSeconds(20)`; the event
  `{turn, type: "confirm", id, text: "<description>?", timeoutMs: 20000}`; the route
  `POST /api/panel-home/assistant-confirm?id=<guid>&value=yes|no` → 200, 404 (unknown id), 400 (another value).

  Direct mode and the Confirm tier: emit `confirm` and wait for `Confirm` for up to 20 s. Yes → run. No, or no answer →
  `ToolResult(false, "Not done: you did not confirm.")`.

- [ ] **Step 1:** Write the failing tests: `DirectConfirmRunsAfterYes`, `DirectConfirmStopsAfterNo`,
  `DirectConfirmIsNoAfter20Seconds` (fake clock), `ConfirmIdsAreSingleUse`, `ReviewModeNeverAsks` (no `confirm` event
  in Review mode), `ConfirmRouteTakesOnlyYesOrNo`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run all agent tests. Expected: PASS.
- [ ] **Step 5:** Commit: `git commit -m "Voice assistant: spoken confirmation for Direct mode"`.

### Task 14: Direct mode on the phone

**Files:**
- Modify: `www/assistant.js`, `www/panel-home.js`
- Test: `voice-assistant.spec.js`

**Interfaces:**
- Consumes: the event and route of Task 13; `speak`, `window.onSpeechDone`, `listen`.

  `confirmAnswer(text)`: make the text lower-case, remove punctuation, and join the spaces. The answer is `'yes'` only
  if the whole text is one of `yes`, `yes please`, `yeah`, `yep`, `sure`, `ok`, `okay`, `do it`, `go ahead`, `confirm`.
  Else it is `'no'`.

  Behavior:
  - With `cfg.assistant.mode === 'direct'`, a final transcript that is not empty and not a stop word goes out at once
    with `mode=direct`. The sheet shows "Sent" and Cancel.
  - A `confirm` event shows the question with **Yes** and **No**, speaks it, and after `onSpeechDone` starts one
    recognizer session. The result goes through `confirmAnswer` to `answerConfirm`. A tap on a button posts at once.
  - After `timeoutMs`, the panel stops listening and hides the buttons. It posts nothing: the agent counts no.
  - An `approval` event shows and speaks its text.

- [ ] **Step 1:** Write the failing tests:

```js
test('confirmAnswer accepts only a clear yes', async ({ page }) => {
  const r = await page.evaluate(async () => {
    const { confirmAnswer } = await import('./assistant.js');   // resolved against the panel page URL
    return ['yes', 'Yes.', 'yes please', 'okay', 'yes no', 'yeah maybe', 'not yet', '', 'turn off the lights'].map(confirmAnswer);
  });
  expect(r).toEqual(['yes', 'yes', 'yes', 'yes', 'no', 'no', 'no', 'no', 'no']);
});
```

  - `direct mode sends without a tap`.
  - `spoken confirmation flow`: `confirm {id: 'c1'}` → `speak` called with the question → `onSpeechDone` → `listen`
    called → `onAndroidSpeech('final', 'yes', 9)` → POST `assistant-confirm?id=c1&value=yes`.
  - `tapping No posts no`; `approval event is shown and spoken`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the file at both sizes. Expected: PASS.
- [ ] **Step 5:** Check on the phone in Direct mode: "Dexter" → "turn off the desk lamp" → the spoken question →
  "yes" → the lamp turns off.
- [ ] **Step 6:** Commit: `git commit -m "Voice assistant: Direct mode on the phone"`.

## Phase 5: More tools

### Task 15: Home-server, AI and laptop tools

**Files:**
- Modify: `Assistant/AssistantTools.cs`. Where a route holds the logic, move it into a method that the route and the
  tool both call: `Program.cs:742` (`/api/docker/{id}/{action}`), `Program.cs:1392` (`/api/procs/kill`), `HaVolumeApi.cs`,
  `HaSkipApi.cs`. Typing uses the path that the agent's `Dictation.cs` and `KeySender.cs` use.
- Test: `AssistantToolsTests.cs`

| Tool | Input | Default tier | Uses |
|---|---|---|---|
| `send_ai_followup` | `session`: string; `text`: string ≤ 2000 | confirm | `PanelHome.StartTaskAsync` with `VoiceTask.Session` (the path of `openSessionVoice`, panel-home.js:579) |
| `speaker_volume` | `entity`: string; `level`: 0–100 | auto | the `HaVolumeApi` logic, with its widget check and rate gate |
| `speaker_skip` | `entity`: string; `direction`: `next` \| `prev` | auto | the `HaSkipApi` logic |
| `announce` | `text`: string ≤ 200; `target`: a `media_player` entity | confirm | Home Assistant TTS; hidden when Home Assistant has no `tts.` entity |
| `ai_task_background` | `prompt`: string ≤ 2000; `workspace`: `home` \| `project` | confirm | a headless `claude -p` in the workspace; its permission prompts reach the phone through `ClaudeHook`, as today; at the end, a `say` event "<project>: <first sentence of the result>" |
| `docker_action` | `container`: string; `action`: `start` \| `stop` \| `restart` | tap (floor) | the Docker route logic |
| `kill_process` | `pid`: integer, or `name`: string | tap (floor) | the process-kill route logic |
| `type_on_laptop` | `text`: string ≤ 500 | confirm | the agent's dictation typing path |

- [ ] **Step 1:** Write the failing tests: `PhaseFiveToolsHaveTheirTiers` (the table); `DockerAndKillCannotGoBelowTap`
  (`Tiers["docker_action"] = "auto"` → Tap); `AnnounceIsHiddenWithoutTts`; `TypeOnLaptopRefusesControlCharacters`; one
  handler test per tool, with the fake that the route's own tests use.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run all agent tests. Expected: PASS.
- [ ] **Step 5:** Commit: `git commit -m "Voice assistant: home-server, AI and laptop tools"`.

### Task 16: The owner's MCP servers (opt-in)

**Files:**
- Modify: `Assistant/AssistantConfig.cs` (`McpServers` keeps names that exist), `Assistant/ClaudeCodeBrain.cs` (copies
  the chosen entries of the top-level `mcpServers` in `~/.claude.json` into `mcp.json`), `Assistant/AssistantService.cs`
  (`ApproveAsync`), `Assistant/AssistantApi.cs` (`GET /api/settings/assistant/mcp-servers` → names only),
  `settings.html` (check boxes)
- Test: `OwnerMcpServersTests.cs`

  `ApproveAsync(toolName, input)`: a tool `mcp__<server>__<tool>` of a chosen server → the tier
  `Tiers["mcp:<server>"]`, default Tap → an approval card. Allow → `{"behavior":"allow","updatedInput":<input>}`. Deny
  or no answer → `{"behavior":"deny","message":"The owner did not allow it."}`. Every other name → deny.

  The copied entries can hold secrets (headers, environment values). They go only into `mcp.json` (0600), never into
  a log, a reply or the phone.

- [ ] **Step 1:** Write the failing tests: `OnlyChosenServersAreWritten` (a fake `.claude.json` with the servers `a` and
  `b`, `McpServers = ["b"]` → `mcp.json` has `phonebox` and `b` only); `UnknownChosenServerIsDropped`;
  `OwnerToolGoesThroughTheCard` (allow and deny); `BuiltInToolIsDenied` (`ApproveAsync("Bash", …)` → deny);
  `ServerListShowsNamesOnly` (the route JSON has no `headers`, `env` or `url`).
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run all agent tests. Expected: PASS.
- [ ] **Step 5:** Commit: `git commit -m "Voice assistant: opt-in MCP servers of the owner"`.

## Phase 6: Claude API brain (optional; start only after the owner says yes)

### Task 17: Claude API brain

**Files:**
- Create: `Assistant/ClaudeApiBrain.cs`
- Modify: `agent/PhoneBox.Agent/PhoneBox.Agent.csproj` (the official `Anthropic` package, the newest stable version),
  `Assistant/AssistantConfig.cs` (`Brain` adds `claude-api`; `ApiModel` default `"claude-opus-5-5"`; the settings also
  offer `"claude-haiku-5-5"` as the faster, cheaper choice), `Program.cs` (the brain comes from the settings),
  `settings.html`
- Test: `ClaudeApiBrainTests.cs`

Requirements:
- Use the official C# SDK as the claude-api skill documents it (its C# README and tool-use pages). Do not guess type or
  method names.
- Credentials: `ant auth login` on the laptop (a client with no arguments finds it), or `ANTHROPIC_API_KEY` in the
  agent's environment. Never in `config.json`, a log or the phone.
- Caution for the owner, before the sign-in: if Claude Code warns that its own `/login` is expiring or has ended, run
  `/login` first. Else Claude Code can change to the `ant auth login` sign-in without a question. Then it sends the
  conversation so far to the Console organization, and the Console bills it.
- A manual tool loop over `AssistantTools.Visible(cfg)`. Each tool call goes through `IAssistantTurns.RunToolAsync`, so
  the tiers are the same as with Claude Code.
- Streaming: text deltas become `BrainText`. Prompt caching on the system prompt and the tool list. Check the
  `max_tokens` and `refusal` stop reasons before tools run. Check each tool input with `AssistantTools.Validate`.
  Refusal fallbacks as the skill sets them by default. `effort` from the settings.
- Conversation memory: the message list per conversation id, in memory only, for `followUpSeconds`.

- [ ] **Step 1:** Write the failing tests, with a fake HTTP handler that serves recorded responses:
  `TextStreamsAsBrainText`, `ToolUseGoesThroughTheTurns`, `RefusalStopsWithoutTools`,
  `ConversationIsForgottenAfterTheFollowUpTime`, `MissingCredentialsIsNotReady`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run all agent tests. Expected: PASS.
- [ ] **Step 5:** Commit: `git commit -m "Voice assistant: optional Claude API brain"`.

## Not in this plan (spec Phase 7)

Listening with the screen off (a foreground service of type `microphone`), a privacy schedule, typed wake phrases,
replies on the home speaker, a local model through llama-swap, Whisper on the home server, and the Android 18 DSP wake
word.
