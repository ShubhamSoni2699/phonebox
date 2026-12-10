# Sounds, strong vibration and the laptop voice: design

Date: 2026-12-06. Status: draft for the owner's approval. Branch: `voice-assistant`.

## Why

The owner asked for four things:

1. "Cool sound effects in the app". After the preview (`~/diagrams/phonebox/sound-effects-preview.html`), the owner picked the **Arcade** style.
2. "Strong haptic feedback in the app."
3. A better voice for Dexter's replies. The owner picked option B: a natural voice that the laptop makes. The phone's own voice (option A) is the fallback.
4. A spoken reply to the wake word ("when I say Dexter it should say ahh or something like that", like Siri or Google).

Today a tap vibrates for 14 ms. On the Galaxy J6 motor that is too short to feel. The phone speaks with Samsung TTS, the phone default. After "Dexter" the phone plays a 120 ms beep and opens the microphone.

## Goals

- G1. Arcade sounds for 15 moments of the panel, with a switch for each moment.
- G2. Strong vibration for taps and for the same moments, with a strength setting.
- G3. Dexter speaks with a Kokoro voice that the laptop makes. The audio streams to the phone while the laptop makes it.
- G4. If the laptop voice cannot speak in time, the phone voice speaks the same words. The owner picks the phone's engine, voice, speed and pitch.
- G5. After "Dexter", the panel plays a short sound, vibrates and says a short reply ("Yes?"). Listening starts after the reply.

## Non-goals

- The Glass and Sci-fi styles. Only Arcade ships.
- Sound files, and sounds on the laptop.
- Laptop voices in languages other than English. The phone voice covers other languages.
- A command said in one breath ("Dexter, pause the music"). The first words are lost today too.
- Voice cloning or custom voices.

## Anti-goals (a failure even if it works)

- The recognizer hears a PhoneBox sound or the spoken reply and types it into the command.
- A long silence while the phone waits for the laptop voice.
- Sound or event vibration on the night screen.

## Constraints

- Phone: Galaxy J6 (SM-J600G), Android 10, panel at 610 x 320 CSS px. Its system touch vibration is off, and PhoneBox drives the vibration motor directly. The motor probably has no amplitude control (unverified), so strength means pulse length.
- Panel sounds use Web Audio in the WebView, the same as `chime()` today (`www/main.js:203`).
- Agent: .NET 10 on Windows, macOS and Linux. Owner's laptop: i5-13450HX, 16 threads, 30 GB RAM, 352 GB free.
- Over Wi-Fi the phone can call only the paths in `Lan.AllowedOverLan` (`agent/PhoneBox.Agent/Lan.cs:147`).
- Commit only when the owner asks.

## Approaches

| | Voice option | Result |
|---|---|---|
| A | Phone voice: engine, voice, speed and pitch picker (Android TextToSpeech) | **Picked as the fallback** |
| B | Laptop voice: Kokoro through sherpa-onnx in the agent, streamed to the phone | **Picked as the main voice** |
| C | Gemini cloud voice | Not picked: it needs the cloud, uses API quota, and sends the reply text to Google |
| D | Piper on the phone | Dropped: too slow on the J6 |

Sound style: Glass, Sci-fi or Arcade. The owner picked **Arcade**.

Vibration (my call): longer direct pulses from the motor, plus a pattern for each moment. I did not use Android's haptic feedback API, because it is off on this phone and gives weak ticks.

## Design

The work has two parts. Part 1 does not depend on Part 2, and the owner can try it on the phone first.

### Part 1: sounds and vibration (panel and phone)

**`www/sounds.js`.** This is the Arcade synth from the preview page, with its shared helpers and only the Arcade set.
- It imports nothing from the panel. The caller gives it the settings and the night state, so the settings page can load it too.
- It uses one AudioContext, which suspends after 1 s without sound, the same as `chime()`.
- It has a master volume and no sound on the night screen.
- `play(moment)` plays the moment's sound when sound effects are on. It vibrates when vibration is on. Each moment's switch must be on for either.
- `play` returns a promise that resolves when the sound ends. The listen moment uses it.
- It replaces `chime()`.

**Moments.** "Today" in the vibration column means the `buzz()` pattern that the event uses now.

| Moment | When it plays | Default | Vibration (Strong) |
|---|---|---|---|
| listen | The microphone opens for Voice command (after "Dexter" or a tap on Record) | on | 50 ms |
| heard | Listening ends with words | on | 30 ms |
| done | An AI session finishes (`notifyTransitions`, `main.js:1148`) | on | today: `0,70,110,70` |
| approval | A permission card appears, or a session starts to wait for input. Play it one time for each request. | on | today: `0,90,90,90,90,160` |
| error | A failed WorkBuddy turn, an error notice (`handleNotify`), or a voice command that failed or heard nothing | on | today: `0,90,90,90,90,160` |
| allow | A tap on Allow | on | 45 ms |
| deny | A tap on Deny | on | 110 ms |
| notify | A notice that is not an error (`handleNotify`, assistant notices, the reminder widget at `time.js:246`) | on | today: `0,70,110,70` |
| timer | A Countdown or Pomodoro step ends (`time.js:138`, `basic.js:1438`) | on | today: each widget's own alarm pattern |
| toggleOn / toggleOff | Microphone privacy or always-on display turns on or off | on | `0,30,50,30` / 60 ms |
| connect / disconnect | The panel reaches or loses the laptop | off | none |
| swipe | A page turn | off | none |
| tap | Any button | sound off | 40 ms; Light 14 ms |

- **Light** halves each pulse, with a minimum of 12 ms. Light taps stay at today's 14 ms.
- **Taps:** vibration follows the Vibration setting only. The "Button tap" switch adds a click sound, which is off by default.
- **Night screen:** no sound and no event vibration, the same as today's `chime()` and `buzz()`. Taps vibrate as they do today.

**Phone (Kotlin).**
- `haptic()` in JS calls `bridge.buzz(key, '0,40')` directly, not the JS `buzz()`, which is silent at night. Taps keep today's behavior at night. `bridge.haptic` and `hapticTick()` stay for older callers.
- `MainActivity.onWakeWord` drops its `ToneGenerator` beep and its tick. The panel now plays the listen moment.

**Settings › Display › Sounds and vibration** (desktop settings page):
- Sound effects: on or off.
- Volume: % of the phone's media volume.
- Vibration: Off, Light or Strong.
- One switch per moment, each with a ▶ button that plays the sound in the browser. The page loads `/panel/sounds.js`.

**Config.** This is new:

```
sounds: { on: true, volume: 70, vibration: 'strong', moments: { listen: true, heard: true, … tap: false } }
```

These old settings carry over:
- `display.finishSoundVolume` becomes `sounds.volume`.
- `display.vibrate: false` becomes `vibration: 'off'`.
- The old "Sound when a session finishes" and "Sound when a permission prompt appears" switches go away. Their moments are on by default.
- The Sound and Sound volume options of the Countdown, Pomodoro and reminder widgets go away. The global moment switches take over, so the owner controls sounds in one place.

### Part 2: the laptop voice, the phone fallback and the wake reply

**Agent: the voice engine.**
- NuGet `org.k2fsa.sherpa.onnx` 2.0.3 runs Kokoro through `OfflineTts` with 4 threads.
- Model: `kokoro-multi-lang-v1_0` (350 MB) from the sherpa-onnx GitHub release `tts-models`. A Download button in Settings starts the download. Nothing downloads by itself.
- Folder: `AppPaths` data folder + `voices/` (Linux: `~/.local/share/PhoneBox/voices/`).
- .NET cannot read `.tar.bz2`, so the agent extracts it with SharpZipLib (my call).
- The agent loads the model when an assistant turn starts and the laptop voice is selected. It unloads the model after 10 minutes without speech, to free memory.
- One synthesis runs at a time. A new request from the phone stops the request before it.

**Agent: endpoints.**
- `POST /api/voice/speak {text, voice, speed}` returns raw 16-bit mono PCM (`audio/L16`, header `X-Sample-Rate: 24000`). It streams one sentence at a time as each sentence is ready. When the model is not ready, it returns 503 with the reason. Add this path to `Lan.AllowedOverLan`.
- `GET /api/voice/status` returns the model state (missing, downloading with %, ready, error) and the English voices of Kokoro. It also returns the voices that the phone reported.
- `POST /api/voice/download` and `DELETE /api/voice` start the download and remove the model. They are local only.
- `GET /api/voice/sample?voice=&speed=` returns a WAV file of one fixed sentence for ▶ in Settings. It is local only.
- `POST /api/voice/phone-voices` is where the phone reports its engines and voices. It is allowed over Wi-Fi.

**Phone: `Speaker.kt`.** All speech goes through `Speaker`: replies, notices, questions and the wake reply. It keeps its interface (`speak(text, id)`, `stop()`, `onDone`), so `WakeGate`'s `speaking` input and `window.onSpeechDone` stay correct.
- **Laptop voice selected:** `Speaker` posts the text with `AgentLink.request` on a worker thread. It writes the PCM to an `AudioTrack` (stream mode, speech content type, media volume) as the PCM arrives. `onDone(id, true)` comes when the track ends. While it speaks, it holds a short audio focus that lowers other sound.
- **Fallback:** the phone voice says the same text with the same id when one of these happens:
  - no audio arrives within 2.5 s
  - the request fails
  - the agent answers 503 or 404

  If the stream breaks after the audio starts, the reply ends there with `ok = false`.
- **Phone voice settings:** engine, voice, speed and pitch. If Google's engine is installed, it is the default; if not, the phone default is used.
- `stop()` cancels the request and stops the track.
- **Settings reach Kotlin:** the panel sends the voice settings with a new `bridge.setVoice(json)` when the config loads or changes, the same way it sends the wake settings with `setWake`.
- **Phone voice list:** at the first `setVoice` after the app starts, `Speaker` starts the engine in the background, reads its engines and voices, and posts them to `/api/voice/phone-voices`.

**Wake reply.**
1. The panel accepts the wake word (`window.onWakeWord`, `panel-home.js:125`).
2. The panel plays the listen moment: the Arcade sound and a 50 ms vibration.
3. If the wake reply is on, the panel says one phrase at random from `assistant.wakeReplies`. The defaults are "Yes?", "Mm-hmm?" and "I'm listening."
4. After `onSpeechDone`, the panel starts the recognizer (`mic.onclick()`).

If the wake reply is off, the recognizer starts after the listen sound ends.

The reply never waits on the network:
- `Speaker` keeps each phrase's audio in the app's cache, with one copy for each voice and speed.
- With the laptop voice, the phone gets the audio in the background when the voice settings change.
- With the phone voice, the phone makes the clip one time with `synthesizeToFile`.
- If a clip is missing, the phone voice says the phrase live, and the clip is fetched for the next time.

A tap on Record plays the listen moment, but no spoken reply.

**Settings › Voice assistant** (desktop settings page):
- Voice: Laptop (natural) or Phone. Until the laptop voice is downloaded, the phone voice speaks.
- Laptop voice: a status line, Download (350 MB) and Remove buttons, a voice list (the US and UK English voices), speed (0.8–1.3) and ▶ sample.
- Phone voice (also the fallback): engine, voice, speed and pitch, from the phone's list. Until the phone reports its list, the page shows "The phone has not sent its voices yet".
- Wake reply: a switch, and a text box with one phrase on each line.

All new Settings text gets `data-i18n` keys, the same as the rest of the page.

**Config.** These keys are new in `assistant`:
- `voice: 'laptop' | 'phone'`
- `laptopVoice: 'af_heart'`
- `laptopSpeed: 1.0`
- `phoneEngine: ''`
- `phoneVoice: ''`
- `phoneSpeed: 1.0`
- `phonePitch: 1.0`
- `wakeReply: true`
- `wakeReplies: [...]`

## Tests

- **Panel (Playwright, demo):**
  - Each moment plays when on, and is silent when off and on the night screen.
  - The vibration pattern scales with Light and Strong.
  - The Settings bindings work.
  - The wake order is listen sound → spoken reply → recognizer. The recognizer must not start before `onSpeechDone`.
- **Agent (xUnit):**
  - The download state machine (with a fake downloader).
  - Sentence splitting.
  - `/api/voice/speak` returns 503 when the model is not ready, and streams PCM with its header when it is ready (with a fake engine).
  - Only `/api/voice/speak` and `/api/voice/phone-voices` pass over Wi-Fi.
- **Agent, with the real model:** an opt-in test that is skipped when the model is not downloaded. It measures the time to the first audio.
- **Phone (JUnit):**
  - The fallback rules (timeout, 503, 404, a break in the stream).
  - The cache key of the wake reply.
  - PCM chunks that split in the middle of a sample.
- **On the phone by hand:** loudness of each sound, how strong the vibration feels, the time to the first audio, and that the recognizer does not hear the reply.

## Calls I made (check these)

1. Model: full Kokoro v1.0 (350 MB), not the int8 version (132 MB). The laptop has the disk, RAM and CPU for it.
2. Default laptop voice: `af_heart`, Kokoro's best-rated voice (US English, female). For a male "Dexter", `am_michael`, or the British `bm_george` (like JARVIS), are close. Settings has ▶ for every voice.
3. Wake reply phrases: "Yes?", "Mm-hmm?" and "I'm listening.", one at random. Words that you say before the reply ends are lost.
4. Fallback: the phone voice speaks if no laptop audio arrives within 2.5 s.
5. Strong tap: 40 ms (today 14 ms). I tune the lengths on the phone.
6. Only Arcade ships.
7. Sounds are on by default. One Settings section replaces the old finish and approval sound switches and the widgets' own sound options.
8. The 350 MB download starts only from a button in Settings.

## Unverified

- The .NET API of sherpa-onnx 2.0.x for Kokoro, and the table of Kokoro voice ids. The builder reads them from the package and the model's documentation.
- How much the native libraries of sherpa-onnx add to the agent package for each platform.
- The delay of Web Audio in the J6 WebView, for the listen sound.
- Whether the J6 motor has amplitude control.
