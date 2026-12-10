# Sounds, strong vibration and the laptop voice: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Arcade sound effects and strong vibration in the panel. Dexter speaks with a Kokoro voice made on the laptop and falls back to the phone's voice. After "Dexter", the panel plays a short sound and gives a spoken reply.

**Architecture:**
- A pure Web Audio module (`www/sounds.js`) makes the sounds. `moment()` in `main.js` applies the owner's settings and the night rule, and sends vibration patterns through the existing `bridge.buzz`.
- The agent runs Kokoro through sherpa-onnx and streams 16-bit PCM to the phone. `Speaker.kt` plays the stream with an `AudioTrack`. It falls back to Android `TextToSpeech` when no laptop audio arrives in time, and keeps its `speak` / `stop` / `onDone` interface.

**Tech stack:**
- Panel: vanilla JS modules in a WebView, with Playwright tests on the demo site.
- Agent: .NET 10 minimal API, with xUnit tests. Packages: NuGet `org.k2fsa.sherpa.onnx` 2.0.3 and `SharpZipLib`.
- Phone: Kotlin, with JUnit 4 and `org.json` tests and no Robolectric.

**Spec:** `docs/superpowers/specs/2026-12-06-sounds-haptics-voice-design.md` (approved by the owner on 2026-12-07)

## Global Constraints

- Only the Arcade style ships. Use the Arcade synth of `~/diagrams/phonebox/sound-effects-preview.html`, with its `TRIM.arcade = 1.3`.
- The 15 moments are: `listen, heard, done, approval, error, allow, deny, notify, timer, toggleOn, toggleOff, connect, disconnect, swipe, tap`. All are on by default, except `connect`, `disconnect`, `swipe` and `tap` (sound).
- Strong vibration:
  - `listen 0,50`, `heard 0,30`, `done 0,70,110,70`, `approval 0,90,90,90,90,160`, `error 0,90,90,90,90,160`, `allow 0,45`, `deny 0,110`, `notify 0,70,110,70`, `toggleOn 0,30,50,30`, `toggleOff 0,60`, `tap 0,40`.
  - The timer and reminder widgets keep their own patterns.
  - `connect`, `disconnect` and `swipe` do not vibrate.
- Light vibration halves each vibration pulse, with a floor of 12 ms. Light `tap` is exactly `0,14`.
- Night screen: no sound and no event vibration. Taps still vibrate.
- Sound settings: `sounds: { on: true, volume: 70, vibration: 'strong', moments: {…} }`.
  - Legacy: `display.finishSoundVolume` becomes `volume`, and `display.vibrate: false` becomes `vibration: 'off'`.
  - The widgets' `sound` and `soundVolume` options are no longer read.
- Model: `kokoro-multi-lang-v1_0`, from `https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/kokoro-multi-lang-v1_0.tar.bz2` (about 350 MB).
  - The download starts only from the Settings button.
  - Folder: `AppPaths` data folder + `voices/kokoro-multi-lang-v1_0/`.
- sherpa-onnx runs with 4 threads, one synthesis at a time. A new speak request cancels the one before. The agent unloads the model after 10 minutes without speech.
- Phone fallback: the phone voice speaks if no laptop audio arrives within 2500 ms, if the request fails, or if the agent answers 503 or 404.
- Assistant voice settings and defaults:
  - `voice 'laptop'`
  - `laptopVoice 'af_heart'`, `laptopSpeed 1.0` (0.8–1.3)
  - `phoneEngine ''`, `phoneVoice ''`
  - `phoneSpeed 1.0`, `phonePitch 1.0` (0.5–2.0)
  - `wakeReply true`, `wakeReplies ["Yes?", "Mm-hmm?", "I'm listening."]` (at most 10, each at most 40 characters)
- Routes: the phone uses `/api/panel-home/voice/*` (already allowed over Wi-Fi). Settings uses `/api/settings/voice*` (local only). These names replace the spec's `/api/voice/*` names and follow the code's existing split.
- New Settings text gets `data-i18n` keys in a `locale-zz-*.js` pack with all 24 languages: `en tr de fr es it pt pt-BR ro nl pl ru el vi zh ja ko id th uk hi cs ar zh-Hant`. `i18n.spec.js` must stay green.
- No commits. The owner asks for commits. A task's last step is the test run.
- Run the Android unit tests and builds with `JAVA_HOME=/usr/lib/jvm/java-17-openjdk-amd64`.

## Review Focus

1. The recognizer hears a PhoneBox sound or the spoken reply. `bridge.listen` must not run before the listen sound resolves, and in Part 2 not before `onSpeechDone` of the reply. (Task 4, Task 12)
2. A burst of events must give one sound and one vibration:
   - three sessions that finish in the same poll
   - an approval card that comes with its session's `waiting` transition

   (Task 3)
3. A reply while the laptop voice is missing, downloading, or the agent is older (404). The phone voice must speak at once, not after 2.5 s. (Task 9, Task 10)
4. A long reply with no punctuation (a 2000-character log line). It must stream in pieces of at most 240 characters. Blank text gets 400. (Task 8, Task 9)
5. An old config with no `sounds` key, `display.vibrate: false` and `finishSoundVolume: 30` must give `vibration 'off'` and `volume 30`. Unknown moment keys are dropped, and an out-of-range volume is clamped. (Task 2)

---

# Part 1: sounds and vibration

### Task 1: The Arcade sound module

**Files:**
- Create: `android/app/src/main/assets/www/sounds.js`
- Create: `tools/ui-tests/audio-stub.js` (shared Web Audio recorder for tests)
- Test: `tools/ui-tests/sounds.spec.js`

**Interfaces:**
- Produces, in `www/sounds.js` (no imports from the panel):
  - `export const MOMENTS: string[]` (the 15 names, in the Global Constraints order)
  - `export const DEFAULT_SOUNDS = { on: true, volume: 70, vibration: 'strong', moments: { … } }`
  - `export function vibrationPattern(moment: string, strength: 'off'|'light'|'strong', own = ''): string` returns `''` when there is no vibration.
  - `export function playSound(moment: string, volume: number): Promise<void>`
    - `volume` is 10–100.
    - It resolves when the sound ends.
    - It resolves at once without Web Audio, or for an unknown moment.
  - One AudioContext, suspended 1 s after the last sound.
- Produces, in `tools/ui-tests/audio-stub.js`: `async function stubAudio(page)`. It installs a recording AudioContext (oscillators, gains, compressor, biquad, buffer source). `window.__tones` lists `{ type, freq, peak }`, and `window.__master` holds the last master gain value.

- [ ] **Step 1: Write the failing tests in `sounds.spec.js`** (import with `page.evaluate(() => import('/panel/sounds.js'))`)
  - `vibration patterns scale with the strength`:
    - `vibrationPattern('done','strong') === '0,70,110,70'`
    - `('done','light') === '0,35,110,35'`
    - `('tap','strong') === '0,40'`
    - `('tap','light') === '0,14'`
    - `('heard','light') === '0,15'`
    - `('toggleOn','light') === '0,15,50,15'`
    - `('swipe','strong') === ''`
    - `('done','off') === ''`
    - `('timer','strong','0,300,150,300') === '0,300,150,300'`
    - `('timer','light','0,300,150,300') === '0,150,150,150'`
  - `every moment renders a sound that is not silent and does not clip`: replace `AudioContext` with an `OfflineAudioContext` subclass (the method of `/tmp/claude-1000/s/744799814901/scratchpad/sfx-levels.mjs`). For each of `MOMENTS`, play at volume 70 and render. Expect `0.01 < peak < 1`.
  - `playSound resolves after the sound ends`: with the real context, `listen` resolves after at least 150 ms and within 2000 ms.
  - `without Web Audio playSound resolves at once`: delete `window.AudioContext` before the import, and `playSound('done', 70)` resolves.
  - `the master gain follows the volume`: with `stubAudio`, `window.__master` at volume 50 is half of the value at volume 100.
- [ ] **Step 2: Run the tests and see them fail** (`npx playwright test sounds.spec.js`). Expected: the import fails, because the module does not exist.
- [ ] **Step 3: Implement `sounds.js`.** Port the `tone`, `noise`, envelope and compressor helpers and the `arcade` set from the preview page, without the convolver. Use `master gain = volume/100 * 1.4 * 1.3`. A sound's length is the largest `t + d` of its parts, plus 50 ms.
- [ ] **Step 4: Run the tests and see them pass.**

### Task 2: The agent's `sounds` settings

**Files:**
- Create: `agent/PhoneBox.Agent/SoundsConfig.cs`
- Modify: `agent/PhoneBox.Agent/Config.cs`:
  - `AgentConfig`: add `public SoundsConfig? Sounds { get; set; }`.
  - `Normalize` (near line 1078): add `c.Sounds ??= SoundsConfig.FromLegacy(c.Display); c.Sounds.Normalize();`.
  - `ToPublic` (line 118): add `sounds = Sounds`.
- Test: `agent/PhoneBox.Agent.Tests/SoundsConfigTests.cs`

**Interfaces:**
- Produces:
  - `public sealed class SoundsConfig { bool On = true; int Volume = 70; string Vibration = "strong"; Dictionary<string,bool> Moments }`
  - `internal static readonly string[] Names`
  - `internal static SoundsConfig FromLegacy(DisplayConfig d)`
  - `internal void Normalize()`: volume 10–100. The vibration is one of `off|light|strong`, else `strong`. Known moment keys only, and a missing key gets its default.
  - `DisplayConfig.Vibrate`, `FinishSound`, `ApprovalSound` and `FinishSoundVolume` stay for older phones.

- [ ] **Step 1: Write the failing tests.** Each test name states its expected result.
  - `DefaultsMatchTheSpec`: `connect`, `disconnect`, `swipe` and `tap` are false. The other 11 are true.
  - `LegacyVibrateOffAndVolumeCarryOver`: a JSON config with no `sounds` key, `display.vibrate:false` and `finishSoundVolume:30` → after `ConfigStore` load, `Vibration == "off"` and `Volume == 30`.
  - `UnknownMomentsAreDroppedAndMissingOnesGetDefaults`
  - `VolumeIsClamped`: 3 → 10, 500 → 100.
  - `UnknownVibrationFallsBackToStrong`
  - `ThePhoneGetsTheSoundsSection`: `ToPublic()` has a `sounds` section with `on`, `volume`, `vibration` and `moments`.
- [ ] **Step 2: Run** `dotnet test agent/PhoneBox.Agent.Tests --filter SoundsConfigTests`. Expected: it does not compile, because `SoundsConfig` is missing.
- [ ] **Step 3: Implement `SoundsConfig` and the three `Config.cs` changes.**
- [ ] **Step 4: Run the filter again, then the whole agent test project. All pass.**

### Task 3: Moments in the panel

**Files:**
- Modify: `android/app/src/main/assets/www/main.js`:
  - `DEFAULT_CFG` (line 88): add `sounds: DEFAULT_SOUNDS`.
  - `haptic()` (line 194).
  - Remove `chime` (lines 196–231), and remove `buzz` once nothing imports it.
  - `notifyTransitions` (line 1148), `handleNotify` (line 1409) and `renderApproval` (line 1483).
  - The Allow and Deny handlers (around lines 1662 and 1682).
  - `setOnline` (line 3420), `goPage` (line 2218) and `setAod` (line 3030).
- Modify: `android/app/src/main/assets/www/widgets/time.js:138,246` and `widgets/basic.js:1438`
- Modify: `android/app/src/main/assets/www/panel-home.js`: `window.onMicPrivacy` (line 139) gives toggleOn/toggleOff when the value changes after the first report.
- Modify: `tools/ui-tests/pomodoro.spec.js`: the three sound tests use `stubAudio` from `audio-stub.js` and the moment settings.
- Test: `tools/ui-tests/moments.spec.js`

**Interfaces:**
- Consumes: `MOMENTS`, `DEFAULT_SOUNDS`, `vibrationPattern` and `playSound` (Task 1).
- Produces, in `main.js`:
  - `export function soundSettings()`: `cfg.sounds` merged over `DEFAULT_SOUNDS`, with `moments` merged by key.
  - `export function moment(name: string, { pattern = '' } = {}): Promise<void>`: nothing at night, and nothing when the moment is off. Otherwise it calls `bridge.buzz(vibrationPattern(name, vibration, pattern))` when the pattern is not empty, and returns `playSound(name, volume)` when sound is on.
  - `haptic()`: `bridge.buzz(vibrationPattern('tap', vibration))` at all times (no night check), plus `playSound('tap')` when `moments.tap`, sound is on, and it is not night.
- Mapping:
  - a session finishes → `done`
  - a session starts to wait, or a new approval card shows → `approval`, at most once per 2 s (one request = one sound)
  - a WorkBuddy failure or `handleNotify` level `err` → `error`
  - another `handleNotify` → `notify`, with `d.vibrate === false` meaning no vibration
  - Allow → `allow`; Deny → `deny`
  - Countdown end → `timer` with `0,300,150,300,150,600`
  - Pomodoro step end → `timer` with its own step pattern; the whole sequence finished → `done` (the end of the sequence must still sound different from a step end)
  - reminder interval → `notify` with `0,180,110,180`
  - online changes after the first state → `connect` / `disconnect`
  - a user page turn → `swipe`
  - AOD on/off and mic privacy on/off → `toggleOn` / `toggleOff`

- [ ] **Step 1: Write the failing tests in `moments.spec.js`.** Use a fake `window.Android` with `buzz(key, p)` pushed to `window.__buzz`, plus `stubAudio`.
  - `a finished session plays done once with its vibration`: three sessions finish in one poll → one `0,70,110,70` in `__buzz`.
  - `an approval card and its waiting session give one sound`
  - `a moment that is off is silent and does not vibrate`: `sounds.moments.done = false`.
  - `sound off still vibrates; vibration off still sounds`
  - `light vibration halves the pulses`: `0,35,110,35`.
  - `the night screen is silent and still, and taps still vibrate`
  - `a tap vibrates 40 ms (strong) and 14 ms (light), with no tap sound by default`
  - `Allow and Deny play their moments`
- [ ] **Step 2: Update the pomodoro tests.** `with the Timer done moment on, a step end plays the timer sound at the set volume` checks the master gain ratio between volume 50 and 100. `with the Timer done moment off, a step end stays silent`. `the end of the whole sequence sounds different from a step end` stays.
- [ ] **Step 3: Run** `npx playwright test moments.spec.js pomodoro.spec.js`. Expected: FAIL.
- [ ] **Step 4: Implement `soundSettings`, `moment`, the new `haptic`, and every call site in the mapping. Remove `chime`.**
- [ ] **Step 5: Run the two specs, plus `panel.spec.js`, `session-toasts.spec.js`, `approval-fit.spec.js` and `claude-question-card.spec.js`. All pass.**

### Task 4: The listen, heard and error sounds in Voice command, and the wake sound

**Files:**
- Modify: `android/app/src/main/assets/www/panel-home.js`: `openCommand` (line 565), `mic.onclick` (line 783), and the `speech` and `answerSpeech` end handlers (lines 611 and 629).
- Modify: `android/app/src/main/java/net/oxog/phonebox/deskpanel/MainActivity.kt`: remove from `onWakeWord` (line 502) the `ToneGenerator` beep and the `hapticTick()`. Remove the `wakeBeep` field (line 98) and its release.
- Test: `tools/ui-tests/voice-sounds.spec.js`

**Interfaces:**
- Consumes: `moment` (Task 3).
- Produces, in `panel-home.js` inside `openCommand`: `function startListening(withSound = true): void`.
  - With sound, it awaits `moment('listen')`, then calls `speech.start()`, if the sheet is still open and no other start began.
  - Both `mic.onclick` and the wake path use it.
  - Final words → `moment('heard')`. An error or no words → `moment('error')`.

- [ ] **Step 1: Write the failing tests.** Use a fake bridge that records `listen` calls with `performance.now()`. The `stubAudio` listen sound must resolve after a known delay.
  - `the recognizer starts only after the listen sound ends`: a tap on Record → `listen` is called after the sound promise resolves.
  - `the wake word plays the listen sound, then listens`: `window.onWakeWord('dexter')` gives the same order.
  - `final words play heard, and no words play error`
  - `a second tap during the listen sound does not start two recognizers`
- [ ] **Step 2: Run** `npx playwright test voice-sounds.spec.js`. Expected: FAIL.
- [ ] **Step 3: Implement `startListening` and the handlers. Remove the beep in `MainActivity`.**
- [ ] **Step 4: Run** `voice-sounds.spec.js`, `voice-assistant.spec.js`, `grouped-home.spec.js` and `dictate.spec.js`. Then build with `cd android && ./gradlew assembleDebug`. All pass.

### Task 5: Settings › Display › Sounds and vibration

**Files:**
- Modify: `agent/PhoneBox.Agent/settings.html`:
  - Replace lines 882–886 (the vibrate, finishSound, approvalSound and finishSoundVolume rows) with the new section.
  - Add `<script src="../panel/locale-zz-sounds.js">` after line 1189.
  - The ▶ buttons use `import('../panel/sounds.js')`.
- Create: `android/app/src/main/assets/www/locale-zz-sounds.js` (the same merge shape as `locale-zz-assistant.js`, with all 24 languages)
- Modify: `android/app/src/main/assets/www/index.html:193`: add the script tag.
- Modify: `tools/pages/demo.js`: the demo settings config gets `sounds: DEFAULT_SOUNDS` values.
- Test: `tools/ui-tests/settings-sounds.spec.js`

**Interfaces:**
- Bindings: `sounds.on` (checkbox), `sounds.volume` (number, reuse key `s.display.finishSoundVolume`), `sounds.vibration` (select off/light/strong), `sounds.moments.<name>` (one checkbox each, with a ▶ button `aria-label` "Play <name>").
- Keys (en text):
  - `s.sounds.title` "Sounds and vibration"
  - `s.sounds.on` "Sound effects"
  - `s.sounds.vibration` "Vibration"
  - `s.sounds.vibration.off|light|strong` "Off|Light|Strong"
  - `s.sounds.hint` "Each switch turns a moment's sound and vibration on or off. Taps always vibrate at the strength set here."
  - `s.sounds.play` "Play"
  - `s.sounds.m.<moment>`: Listening starts, Listening ends, Task finished, Permission request, Something failed, Allowed, Denied, Notice, Timer done, Switch on, Switch off, Laptop connected, Laptop lost, Page turn, Button tap

- [ ] **Step 1: Write the failing tests.**
  - `the section shows every moment with its default`
  - `a change saves sounds.* and not display.finishSound`: the saved PUT body has `sounds.moments.swipe === true` after a click.
  - `▶ plays the moment in the browser`: with `stubAudio` on the settings page, a click on the Play button for "Task finished" records tones.
  - `the old sound switches are gone`
- [ ] **Step 2: Run** `npx playwright test settings-sounds.spec.js i18n.spec.js`. Expected: settings-sounds FAIL.
- [ ] **Step 3: Implement the section, the locale pack (24 languages) and the demo config.**
- [ ] **Step 4: Run** `settings-sounds.spec.js`, `i18n.spec.js`, `panel.spec.js` and `settings-live-stage.spec.js`, then `python3 tools/check-release.py`. The settings specs fail on this branch today because of `settings.html:3407`, so compare with the baseline in `ui-test-runs` memory. Pass, apart from that known baseline.

### Task 6: Part 1 check

- [ ] **Step 1: Run the full UI suite** (`npx playwright test --workers=6`), then rerun the failures alone with `--workers=2`. Expected: only the known baseline failures (the settings `cfg.assistant` read at `settings.html:3407`).
- [ ] **Step 2: Run** `dotnet test agent/PhoneBox.Agent.Tests` and `cd android && ./gradlew testDebugUnitTest assembleRelease`. All pass.

---

# Part 2: the laptop voice, the phone fallback and the wake reply

### Task 7: The voice model download

**Files:**
- Modify: `agent/PhoneBox.Agent/PhoneBox.Agent.csproj`: add `org.k2fsa.sherpa.onnx` 2.0.3 and `SharpZipLib` (latest 1.4.x).
- Create: `agent/PhoneBox.Agent/Voice/VoiceModelStore.cs`, `agent/PhoneBox.Agent/Voice/KokoroVoices.cs`
- Test: `agent/PhoneBox.Agent.Tests/VoiceModelStoreTests.cs`

**Interfaces:**
- Produces:
  - `public enum VoiceModelState { Missing, Downloading, Ready, Error }`
  - `public sealed class VoiceModelStore(string dataDir, Func<CancellationToken, Task<(Stream Body, long? Length)>>? source = null)` with:
    - `State`, `Progress` (0–100), `Error`, `Folder`, `bool IsReady`
    - `Task DownloadAsync(CancellationToken ct)`: a second call while downloading is a no-op.
    - `void Remove()`
    - Ready means `model.onnx`, `voices.bin`, `tokens.txt` and `espeak-ng-data/` are in `Folder`.
    - Extraction goes to `Folder + ".part"`, then `Directory.Move`.
  - `public static class KokoroVoices`:
    - `IReadOnlyList<(string Id, int Sid, string Accent, string Gender)> English`, the US and UK voices.
    - `int? Sid(string id)`
    - Read the sid table from the model's own voice list after the first real download. Until then, mark it `// unverified`.

- [ ] **Step 1: Write the failing tests.** Use a tiny `.tar.bz2` made in the test with SharpZipLib, with the four entries.
  - `StartsMissing`
  - `DownloadExtractsAndBecomesReady`
  - `ProgressReachesHundred`
  - `ABrokenArchiveEndsInErrorAndLeavesNoFolder`
  - `RemoveDeletesTheFolder`
  - `ASecondDownloadWhileRunningDoesNothing`
- [ ] **Step 2: Run** `dotnet test --filter VoiceModelStoreTests`. Expected: it does not compile.
- [ ] **Step 3: Implement the store and the voice table.**
- [ ] **Step 4: Run the filter. All pass.**

### Task 8: The synth and the sentence splitter

**Files:**
- Create: `agent/PhoneBox.Agent/Voice/VoiceText.cs`, `Voice/IVoiceSynth.cs` and `Voice/KokoroSynth.cs`
- Test: `agent/PhoneBox.Agent.Tests/VoiceTextTests.cs`, `agent/PhoneBox.Agent.Tests/KokoroSynthTests.cs` (opt-in: skipped unless the model folder is ready)

**Interfaces:**
- Produces:
  - `public static class VoiceText { IReadOnlyList<string> Sentences(string text) }`
    - It splits after `.`, `!`, `?` and line breaks, and trims.
    - A piece longer than 240 characters splits at the last comma or space before 240.
    - Empty pieces are dropped.
  - `public interface IVoiceSynth`:
    - `int SampleRate { get; }` (24000)
    - `IAsyncEnumerable<byte[]> SpeakAsync(string text, string voiceId, float speed, CancellationToken ct)` yields 16-bit LE mono PCM, one chunk per sentence.
  - `public sealed class KokoroSynth(VoiceModelStore store, TimeProvider time) : IVoiceSynth, IDisposable`:
    - It loads `OfflineTts` on first use, with 4 threads.
    - It allows one synthesis at a time.
    - It unloads after 10 idle minutes.
    - It throws `InvalidOperationException("not ready")` when the store is not ready.

- [ ] **Step 1: Write the failing tests.**
  - `SplitsOnSentenceEnds`
  - `KeepsAbbreviationLikeDecimals`: "Version 2.5 is out." stays one piece.
  - `SplitsALongLineWithoutPunctuationIntoPiecesOfAtMost240`: 2000 characters, every piece at most 240 characters, joined text equal ignoring spaces.
  - `BlankTextGivesNoPieces`
  - `KokoroSaysAShortSentenceWithin1500msOfFirstAudio`: opt-in. It also records the time to the first chunk.
- [ ] **Step 2: Run them. Expected: they do not compile.**
- [ ] **Step 3: Implement.** Check the sherpa-onnx 2.0.3 .NET API for `OfflineTtsConfig.Model.Kokoro` (`Model`, `Voices`, `Tokens`, `DataDir`, `Lexicon`) in the package's own examples, and write down what you find in a comment.
- [ ] **Step 4: Run. VoiceText passes. The Kokoro test is skipped until Task 14.**

### Task 9: The voice endpoints and the assistant voice settings

**Files:**
- Create: `agent/PhoneBox.Agent/Voice/VoiceApi.cs`, `agent/PhoneBox.Agent/Voice/PhoneVoiceList.cs`
- Modify: `agent/PhoneBox.Agent/Program.cs`: register the singletons (`VoiceModelStore` with `AppPaths` data, `IVoiceSynth` → `KokoroSynth`, `PhoneVoiceList`) and call `VoiceApi.Map(app)` next to `AssistantApi.Map(app)` (line 1367).
- Modify: `agent/PhoneBox.Agent/Assistant/AssistantConfig.cs`:
  - Add the voice properties (Global Constraints), their `Normalize` rules and `ForPhone()` fields.
  - `LaptopVoice` must be an id of `KokoroVoices.English`, else `af_heart`.
  - `PhoneEngine` must match `^[a-zA-Z0-9_.]{0,200}$`, else `""`.
  - `PhoneVoice` is at most 200 characters.
- Modify: `agent/PhoneBox.Agent/Assistant/AssistantApi.cs`: `POST /api/panel-home/assistant` warms the synth when `Voice == "laptop"` and the model is ready.
- Test: `agent/PhoneBox.Agent.Tests/VoiceApiTests.cs` (the same real-gate setup as `AssistantApiGateTests`), and extend `AssistantConfigTests.cs`

**Interfaces:**
- Routes:
  - `POST /api/panel-home/voice/speak` with `{text, voice, speed}`:
    - 200 `audio/L16`, header `X-Sample-Rate: 24000`, chunked.
    - 400 for blank text or more than 4000 characters.
    - 503 `{error}` when the model is not ready.
    - A newer speak cancels the older stream.
  - `POST /api/panel-home/voice/phone-voices` with `{engines:[{name,label}], voices:[{name,locale,engine,network}]}`. It stores at most 50 engines and 500 voices.
  - `GET /api/settings/voice` returns `{state, progress, error, sizeMb: 350, voices: KokoroVoices.English, phone: {engines, voices, reportedAt}}`.
  - `POST /api/settings/voice/download`, and `DELETE /api/settings/voice`.
  - `GET /api/settings/voice/sample?voice=&speed=` returns `audio/wav` of "Hello, I'm Dexter. How can I help?".

- [ ] **Step 1: Write the failing tests.**
  - `SpeakIs503WhenTheModelIsMissing`
  - `SpeakStreamsPcmWithItsSampleRate`: a fake `IVoiceSynth` yields 2 chunks, and the body is both chunks in order.
  - `BlankOrHugeTextIs400`
  - `ANewSpeakCancelsTheOldStream`
  - `SpeakAndPhoneVoicesWorkOverWifi_SettingsRoutesDoNot`
  - `PhoneVoicesAreCappedAndShownInSettings`
  - `AssistantVoiceDefaultsAndClamps`: the defaults, plus speed 3 → 1.3, 0.1 → 0.8, an unknown voice → `af_heart`, an empty `wakeReplies` → the defaults, 12 replies → 10, a reply of 60 characters → 40.
- [ ] **Step 2: Run** `dotnet test --filter "VoiceApiTests|AssistantConfigTests"`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the filter, then the whole agent test project. All pass.**

### Task 10: Pure phone logic for the voice

**Files:**
- Create in `android/app/src/main/java/net/oxog/phonebox/deskpanel/voice/`: `VoiceSettings.kt`, `VoiceFallback.kt`, `PcmChunker.kt`, `WakeReplyCache.kt`
- Test: the same names with `Test` in `android/app/src/test/java/net/oxog/phonebox/deskpanel/voice/`

**Interfaces:**
- Produces:
  - `data class VoiceSettings(voice: String = "laptop", laptopVoice: String = "af_heart", laptopSpeed: Float = 1f, phoneEngine: String = "", phoneVoice: String = "", phoneSpeed: Float = 1f, phonePitch: Float = 1f, wakeReplies: List<String> = DEFAULT_REPLIES)` with `companion fun parse(json: String): VoiceSettings?`. `parse` clamps like the agent does.
  - `object VoiceFallback`:
    - `const val FIRST_AUDIO_MS = 2500L`
    - `enum Outcome { AUDIO, FALLBACK }`
    - `fun onAnswer(code: Int?): Outcome`: 200 → AUDIO, anything else or null → FALLBACK
    - `fun onWait(elapsedMs: Long, gotAudio: Boolean): Outcome`: FALLBACK when `!gotAudio && elapsedMs >= FIRST_AUDIO_MS`
  - `class PcmChunker { fun feed(bytes: ByteArray, len: Int): ByteArray }` returns whole 16-bit samples and keeps an odd byte for the next call.
  - `object WakeReplyCache { fun key(source: String, voice: String, speed: Float, pitch: Float, text: String): String }` returns the SHA-256 hex, first 32 characters.

- [ ] **Step 1: Write the failing tests.**
  - The parse defaults and clamps.
  - 503, 404 and null fall back at once, without waiting.
  - No audio at 2500 ms → FALLBACK; audio at 100 ms → AUDIO.
  - `[1,2,3]` then `[4]` → `[1,2]` then `[3,4]`.
  - The key changes with each input.
- [ ] **Step 2: Run** `./gradlew testDebugUnitTest --tests '*voice*'`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run. All pass.**

### Task 11: Speaker plays the laptop voice and falls back

**Files:**
- Create: `android/app/src/main/java/net/oxog/phonebox/deskpanel/voice/LaptopVoice.kt`
  - It POSTs to `/api/panel-home/voice/speak` through `AgentLink.request(…, body, "application/json", readTimeoutMs = 15000)`.
  - It writes `PcmChunker` output to an `AudioTrack`: `MODE_STREAM`, `USAGE_ASSISTANT`, `CONTENT_TYPE_SPEECH`, 24000 Hz mono 16-bit.
  - It reports `onFirstAudio`, `onEnd(ok)` and `cancel()`.
- Modify: `android/app/src/main/java/net/oxog/phonebox/deskpanel/Speaker.kt`
  - The constructor gets `link: AgentLink`, `cacheDir: File`, `report: (String) -> Unit`.
  - New `configure(settings: VoiceSettings)` and `speakCue(text, id): Boolean`.
  - `speak(text, id)`: when the laptop voice is selected, it uses `LaptopVoice` and runs `VoiceFallback` on a 2500 ms timer, so a FALLBACK runs the existing TextToSpeech path with the same id.
  - The phone engine, voice, rate and pitch come from the settings, with `TextToSpeech(app, listener, enginePackage)`. An empty engine means `com.google.android.tts` if installed, else the default.
  - It holds audio focus `AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK` while it speaks.
  - `stop()` cancels `LaptopVoice` too.
  - At the first `configure`, it reports the engines and voices as JSON through `report`.
  - `speakCue`: it plays the cached PCM or WAV for `WakeReplyCache.key(...)`. If none is cached, the phone voice says the phrase live. Then it fills the cache in the background: the laptop through `/api/panel-home/voice/speak`, the phone through `synthesizeToFile`.
- Modify: `MainActivity.kt`:
  - The `speakerLazy` construction.
  - New `@JavascriptInterface fun setVoice(key, json)` and `fun speakCue(key, text, id): Boolean`. `speakCue` sets `speaking` like `speak` (line 1385).
  - `report` posts to `/api/panel-home/voice/phone-voices` on a worker.
- Modify: `android/app/src/main/assets/www/main.js:69`: add `'setVoice', 'speakCue'` to `BRIDGE`.

- [ ] **Step 1: Build** `./gradlew assembleDebug testDebugUnitTest`. Expected: PASS. This task has no new unit test. Task 10 covers its logic, and Task 14 checks it on the phone.

### Task 12: The panel sends the voice settings and says the wake reply

**Files:**
- Modify: `android/app/src/main/assets/www/panel-home.js`:
  - New `homeVoiceSync()`, called wherever `homeWakeSync` is called.
  - The wake path in `openCommand`: `moment('listen')`, then, when `cfg.assistant.wakeReply !== false && bridge.speakCue`, `speakCue(random phrase, 'wake-' + uuid())`, then `startListening(false)` after its `onSpeechDone` (ok or not).
  - With the reply off, it calls `startListening(false)` after the listen sound.
- Test: `tools/ui-tests/voice-wake.spec.js`

**Interfaces:**
- Consumes: `startListening` (Task 4) and `bridge.speakCue` / `bridge.setVoice` (Task 11).
- Produces: `export function homeVoiceSync(): void`. It sends `{voice, laptopVoice, laptopSpeed, phoneEngine, phoneVoice, phoneSpeed, phonePitch, wakeReplies}` only when the JSON changes.

- [ ] **Step 1: Write the failing tests.** The fake bridge records `speakCue`, `listen` and `setVoice`.
  - `the wake word says a reply and listens only after it ends`: `listen` comes after `onSpeechDone('wake-…', true)`.
  - `a failed reply still starts listening`: `onSpeechDone(id, false)`.
  - `with the wake reply off it listens after the sound`
  - `a tap on Record says no reply`
  - `the reply is one of the set phrases`
  - `voice settings reach the phone once per change`
- [ ] **Step 2: Run. Expected: FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `voice-wake.spec.js`, `voice-sounds.spec.js` and `voice-assistant.spec.js`. All pass.

### Task 13: Settings › Voice assistant › Voice

**Files:**
- Modify: `agent/PhoneBox.Agent/settings.html`: a voice block in the Voice assistant section (after line 822). It reads `GET /api/settings/voice` with `renderAssistantState` and does not read `cfg.assistant` before load (do not repeat the `settings.html:3407` bug).
- Modify: `android/app/src/main/assets/www/locale-zz-assistant.js`: new `s.assistant.voice.*` keys in all 24 languages.
- Modify: `tools/pages/demo.js`: a mock of `/api/settings/voice` (state `missing`, 3 voices, a phone list with Google and Samsung), plus download and remove.
- Test: `tools/ui-tests/settings-voice.spec.js`

**Interfaces:**
- Bindings:
  - `assistant.voice` (select laptop/phone)
  - `assistant.laptopVoice` (select from `voices`)
  - `assistant.laptopSpeed` (number 0.8–1.3, step 0.05)
  - `assistant.phoneEngine` and `assistant.phoneVoice` (selects from `phone`, voices filtered by engine; first option "Phone default" = `""`)
  - `assistant.phoneSpeed` and `assistant.phonePitch` (number 0.5–2, step 0.1)
  - `assistant.wakeReply` (checkbox)
  - `assistant.wakeReplies` (a textarea, one per line, mapped to an array)
- Status line: "Not downloaded", "Downloading {n}%", "Ready" or "Download failed: {error}". Buttons: "Download (350 MB)", "Remove", "▶ Sample". "The phone has not sent its voices yet." shows when `phone.reportedAt` is 0.

- [ ] **Step 1: Write the failing tests.**
  - `the voice block shows the laptop voices and the phone's engines`
  - `Download shows progress and then Ready`: the demo mock steps 0 → 50 → 100.
  - `the phone voice list follows the chosen engine`
  - `wake replies save as a list`
  - `without a phone report the hint shows`
- [ ] **Step 2: Run** `settings-voice.spec.js` and `i18n.spec.js`. Expected: settings-voice FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `settings-voice.spec.js`, `i18n.spec.js` and `voice-assistant.spec.js`, then `python3 tools/check-release.py`. All pass, apart from the known baseline.

### Task 14: The real model and the phone

- [ ] **Step 1:** Start the agent from this worktree on a spare port (the live agent on 8765 stays untouched). Download the model through `POST /api/settings/voice/download`, and confirm `GET /api/settings/voice` reaches `ready`.
- [ ] **Step 2:** Read the model's voice list, and replace the `// unverified` sid table in `KokoroVoices.cs`. Run the opt-in `KokoroSynthTests`. It passes with the time to the first chunk printed.
- [ ] **Step 3:** Run the full UI suite, the agent tests, `./gradlew testDebugUnitTest assembleRelease` and `python3 tools/check-release.py`. Only the known baseline fails.
- [ ] **Step 4:** Give the owner the APK path and the install commands. Do not install it. Give them the list of checks on the phone:
  - the loudness of each sound
  - how strong the vibration feels
  - the time to the first audio
  - that the recognizer does not hear "Yes?"
  - that the fallback works when the agent stops
