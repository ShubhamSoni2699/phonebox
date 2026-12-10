# PhoneBox voice assistant with a wake word: design

Draft of 2026-12-06, written for the owner's review. Nothing is built from it until the owner approves it.
The implementation plan is `docs/superpowers/plans/2026-12-06-voice-assistant.md`.

## Intent

The owner wants to talk to PhoneBox without touching the desk phone. They say a wake word, then a request. PhoneBox
acts on the laptop, the home server and the owner's tools, and answers aloud. A privacy switch stops all listening.

The owner's words (2026-12-06):

> can we add wake word detection in this for ai voice assitant

> Create a detailed implementation plan , i want A both option with tab and direct as well , it should have privacy
> toggle so no listening when privacy toggle on , it has all capabilities check if cli agent can do this or i have to
> use api, it can have access to my tools , laptop and home-server what we can use in this also provide better
> applications

"tab" is read as "tap": the earlier question offered "the wake word opens Voice command and you still tap to run"
(option A) and "a spoken task starts with no tap". The owner wants both.

## Decided by the owner

- A wake word starts the voice assistant.
- Two modes: **Review** (a tap runs the request) and **Direct** (no tap).
- A **privacy switch**. When it is on, nothing listens.
- The assistant can use the laptop, the home server and the owner's tools.
- Check if the AI command-line tools can do the work, or if the API is necessary.
- Suggest the components to use and better uses for the assistant.

## What exists today (verified in the code on 2026-12-06)

| Part | Where | What it does |
|---|---|---|
| Voice command sheet | `android/app/src/main/assets/www/panel-home.js:473` | Two modes. **Laptop action**: phrase rules (`recognizeAction`, `panel-home.js:395`) for volume, next/previous track, play/pause and "open <shortcut>". **New AI task**: Claude Code, Codex or Antigravity in a terminal on the laptop (`agent/PhoneBox.Agent/PanelHome.cs:36`, Linux only, Ptyxis or xterm). Every command waits for a tap (`panel-home.js:544`). |
| Session voice prompt | `panel-home.js:579` | A spoken follow-up prompt for one AI session, sent after review. |
| Gate | `PanelHome.cs:130` | Voice routes answer 403 unless the grouped Home widget has its `voiceControl` option on. |
| Speech to text | `android/app/src/main/java/net/oxog/phonebox/deskpanel/Dictation.kt:40` | The phone's speech recognizer, one session, at most 60 s (`Dictation.kt:132`). "On the phone only" needs Android 12. |
| Microphone rule | `MainActivity.kt:807` | The microphone closes when the panel pauses (screen off, another app in front). |
| Intercom recorder | `PanelHome.kt:66` | A WebView that records with `getUserMedia`; it asks for the microphone through `onPermissionRequest`. |
| Approval cards | `agent/PhoneBox.Agent/ClaudeHook.cs`, `ApprovalStore.cs:65` (`AskAsync`) | AI permission prompts become cards on the phone; high-risk requests need a second tap (`ClaudeHook.cs:170`). |
| Home Assistant | `HomeAssistant.cs:90`, `:362` | The phone may switch only entities that a widget lists with switching allowed. |
| Events to the phone | `PushStore.cs:154` (`Emit`) → `/api/stream` (`Program.cs:987`) → `AgentStream.kt` → `window.onAgentStream` → `main.js:1807` | Live events from the laptop to the panel. |
| Local LLM router | `LlamaSwapMonitor.cs` | PhoneBox already watches a llama-swap server (OpenAI-compatible) on the laptop. |
| Phone mic | `PhoneMic.cs`, `Program.cs:609` | The laptop can use the phone's microphone through scrcpy. This path does not go through the app. |

The desk phone shows the panel at 610 x 320 CSS px (720 x 1480 screen). Its Android version is not known: the phone
was not connected on 2026-12-06. The app supports Android 5.0 and later (`minSdk = 21`).

## Findings

### Can the AI command-line tools be the assistant's brain?

Measured on the laptop on 2026-12-06, one request "Reply with only the word OK", from an empty folder:

| Tool | Command | Time | Login |
|---|---|---|---|
| Claude Code 2.1.337 | `claude -p --strict-mcp-config --mcp-config '{"mcpServers":{}}' --tools "" --disable-slash-commands --no-session-persistence --output-format json --model claude-haiku-5-5` | **4.0 s** (model 1.6 s, start-up about 2.4 s) | the owner's Claude login, no API key |
| Codex CLI 0.174.0 | `codex exec --ephemeral --skip-git-repo-check -s read-only` | 18.0 s (31,900 tokens) | the owner's ChatGPT login |
| Antigravity 1.5.24 | `agy -p --output-format json` | 40.7 s (24,473 input tokens) | the owner's Google login |

Claude Code 2.1.337 has every control the assistant needs (from `claude --help`):

- `--input-format stream-json` with `--output-format stream-json`: one process stays open and takes many requests.
  This removes the 2.4 s start-up from each request. `--include-partial-messages` gives the reply text as it arrives.
- `--tools ""`: no built-in tools (no shell, no file edits). `--allowedTools` lists the tools that run without a prompt.
- `--strict-mcp-config` with `--mcp-config`: only the MCP servers that PhoneBox lists.
- `--permission-prompt-tool`: an MCP tool answers each permission prompt. PhoneBox uses it to ask the owner.
- `--no-session-persistence`, `--append-system-prompt`, `--model`, `--effort`, `--json-schema`, `--max-budget-usd`.
- `--bare` starts fastest, but it reads only `ANTHROPIC_API_KEY` or an `apiKeyHelper`, not the Claude login.

**Answer: the API is not necessary.** Claude Code in headless mode can be the brain, with the owner's Claude login.
Codex and Antigravity are too slow for spoken replies; they stay for long work in a terminal, as today. The Claude
API is an option for a later phase: no start-up cost and full control, but each request is billed per token
(Claude API reference, cached 2026-11-03: Claude Opus 5.5 $4 / $20 per million input / output tokens, Claude Haiku
5.5 $0.10 / $0.50; check the live pricing page before relying on these numbers).

### Wake-word engines (checked on the web on 2026-12-06)

| Engine | Licence | Custom phrase | Size | Android | Verdict |
|---|---|---|---|---|---|
| **sherpa-onnx keyword spotting** | code Apache-2.0; model weights: not verified | any phrase as text, no training (tokens made with `sherpa-onnx-cli text2token`) | English model `sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01`, int8: encoder 4.6 MB, decoder 272 KB, joiner 160 KB; native libraries: size not verified | Android builds exist; Android 5.0 support not verified | **pick** |
| openWakeWord (`openwakeword-android-kt`) | code Apache-2.0; the official pretrained phrases are CC BY-NC-SA 4.0 (personal use only) | training per phrase | small models plus ONNX Runtime | Android 6.0+ | fallback |
| microWakeWord | framework Apache-2.0; model weights not verified | training per phrase | very small (TFLite) | the Home Assistant app uses it (experimental since 2026.3) | no Android library to reuse |
| Porcupine | proprietary | web console | small | yes | rejected: Home Assistant forum posts report that free-tier keys stopped working after 30 June 2026 |
| Speech recognizer in a loop | — | — | — | — | rejected: room audio goes to Google, 60 s limit, a beep on each start |
| Android system hotword (DSP) | — | — | — | open to other apps only from Android 18 (Open Home Foundation) | not available now |

## Goals, non-goals, anti-goals

Goals:

1. The owner starts a request with a wake word, without a touch, while the panel is on screen.
2. The wake word is detected on the phone. No audio leaves the phone before the wake word.
3. Review and Direct modes, chosen in the settings.
4. A privacy switch that blocks every microphone use of PhoneBox. The phone enforces it; the laptop also stops Phone
   mic while it is on.
5. One list of tools with risk tiers, used by every brain.
6. Short spoken replies.
7. It works with the owner's Claude login. No API key is necessary.

Non-goals this round:

- Listening while the screen is off or another app is in front (Phase 7, the owner decides).
- Knowing who speaks.
- The iOS companion.
- Wake phrases that the owner types (presets only).
- Codex or Antigravity as the brain.
- Replies in languages other than English.

Anti-goals (a failure even if everything else works):

- Audio leaves the phone before the wake word.
- The microphone opens while privacy is on, behind another app, or with a dark screen.
- A misheard request runs a high-impact action (lock, cover, siren, process kill, Docker, shutdown) without a tap.
- The brain gets a shell, file access or all of the owner's MCP servers by default.
- A transcript, a reply, a token or a key in a log, on disk or in the repo.
- A silent failure. Every failure gives a spoken or visible message.

## Approaches

### The brain

| Approach | Trade-off | Decision |
|---|---|---|
| **A. Claude Code headless, one warm process** | No extra cost; the owner's login; MCP and permission controls built in. About 1.6 s to the first word with a warm process (start-up of 2.4 s paid once); a Node process stays in memory. | **Default** |
| B. Claude API through the official C# SDK (`Anthropic` NuGet) in the agent | Fastest and fully controlled; streaming, prompt caching. Billed per token; needs `ant auth login` or an API key. | Optional, Phase 6 |
| C. Codex or Antigravity headless | 18 s and 41 s for one word. | Rejected for conversation |
| D. Claude Managed Agents | Anthropic hosts the loop; a hosted session adds start-up time and session runtime billing; every tool is on the owner's LAN anyway. | Rejected |
| E. Local model through llama-swap | Private and free; tool use is weaker. | Phase 7 |

### Where the wake word runs

| Approach | Decision |
|---|---|
| **On the phone** (the panel is on the desk, near the owner) | **Pick** |
| On the laptop microphone | Rejected: the laptop may sleep, and the answer is shown on the phone anyway. |
| Phone audio streamed to the home server (Home Assistant wake word) | Rejected: audio leaves the phone before the wake word. |

## Design

### 1. Microphone gate and privacy switch (phone)

- `MicGate` is the only owner of the privacy state. The state is kept in the `panel-ui` SharedPreferences, key
  `micPrivacy`, default off. Every microphone path asks `MicGate.canOpen()` first: `Dictation.start`, the wake-word
  listener, and the Intercom recorder's `onPermissionRequest`.
- When privacy turns on: the wake-word listener stops and releases the microphone within 200 ms; a running dictation is
  cancelled; the Intercom recorder closes. A Record button then shows "The microphone is off (privacy). Turn privacy
  off to use it."
- Three controls:
  1. A button next to the Voice command button on the grouped Home top bar (icon `mic-off` when privacy is on,
     `aria-pressed`). A tap toggles privacy.
  2. A Quick Settings tile "Mic privacy" (Android 7.0+). Active means privacy is on.
  3. A "Turn on privacy" button in the laptop settings. The laptop can turn privacy **on** only. Only a tap on the phone
     turns it off. The laptop sends a `mic-privacy` event `{value: "on", request: "<id>"}`; the phone keeps the last
     request id it applied and ignores the same id again, so a replayed event (a new stream connection, a panel reload)
     cannot turn privacy on again after the owner turned it off.
- The phone reports its state to the agent on each change and on each new stream connection
  (`POST /api/panel-home/mic-privacy?id=<uuid>&value=on|off`). While the last report is "on", the agent refuses to
  start Phone mic and stops a running Phone mic capture.

### 2. Wake word (phone)

- Engine (changed on 2026-12-06, after the handset tests; see "Wake engine for Dexter" under Spike results):
  - `dexter` and `hey-dexter`: Vosk (`vosk-android` 0.3.75, model `vosk-model-small-en-us-0.15`, about 40 MB in the
    APK) with a word grammar: the phrase, similar words ("doctor", "texture", "text her", "dexterous", "dextrose",
    "extra") and `[unk]`. A detection needs the whole utterance, after its trailing pause, to be the phrase, with each
    word's confidence at or above the threshold. The owner says the phrase, pauses, and waits for the beep. A phrase
    that runs into the command in one breath ("Dexter, next track") is not a detection.
  - `hey-jarvis`: sherpa-onnx keyword spotting with the English model above, one thread.
  - Both read 16 kHz mono 16-bit audio from `AudioRecord` (source `VOICE_RECOGNITION`) in 100 ms chunks.
- Phrase presets, with tokens made at build time: `dexter` ("Dexter", default; the owner's choice of 2026-12-06),
  `hey-dexter` ("Hey Dexter"), `hey-jarvis` ("Hey Jarvis").
- One short word causes more false triggers than a longer phrase. If `dexter` fails the false-trigger target of the
  spike at every sensitivity, `hey-dexter` becomes the default. `hey-jarvis` stays as a preset because the openWakeWord
  fallback has a ready model only for it; "Dexter" would need a trained openWakeWord model. If sherpa-onnx cannot run
  on the phone (the phone part of the spike is no-go), the openWakeWord fallback makes `hey-jarvis` the default until a
  "Dexter" model exists.
- Sensitivity, Vosk (`dexter`, `hey-dexter`): word confidence `low` = 0.90, `normal` = 0.75, `high` = 0.55.
  Sensitivity, sherpa-onnx (`hey-jarvis`): `low` = threshold 0.35, boosting score 1.0; `normal` = 0.25, 1.5; `high` =
  0.15, 2.0. The spike (Phase 0) may change these values.
- The listener runs only when all of these are true: the assistant and the wake word are on in the settings; privacy is
  off; the microphone permission is granted; the model is loaded; the laptop is online; the panel is resumed (screen
  on, panel in front); no dictation, Intercom recording or spoken reply is running; no turn holds the wake word.
- On a detection: the listener releases the microphone; the phone plays a short beep and vibrates; the panel opens the
  Voice command sheet in **Ask PhoneBox** mode and starts the speech recognizer. The detection holds the wake word. The
  panel releases the hold when the turn ends; the phone re-arms 1.5 s later. If the panel never releases the hold, the
  phone re-arms after 90 s.
- If the microphone is busy (another app records), the listener retries every 30 s and the indicator says so.
- Indicator on the Voice command button: armed (a green ring), off, privacy, offline, busy, microphone busy, no
  permission ("Tap the microphone to allow it"), not supported.
- If the wake engine cannot run on the phone's Android version, the Voice command button says "Wake word not supported on
  this phone". (Only the phone knows this; the laptop settings page does not show it.)
- Today the app opens the microphone in two places only: `Dictation.kt` (the speech recognizer) and the Intercom
  recorder's WebView (`PanelHome.kt:66`). The main panel WebView has no `onPermissionRequest`, so it gets no microphone.

### 3. Speech to text after the wake word

No change: `Dictation.kt`, with the existing "on the phone only" choice (Android 12+). A wake phrase and a request in one
breath can lose the first words of the request; the beep tells the owner when to speak.

### 4. The turn: phone to laptop and back

1. The panel has the final transcript.
2. Review mode: the sheet shows the text and an **Ask** button. Direct mode: the panel sends the text at once.
   An empty transcript sends nothing: the sheet says "I did not hear a request."
3. The panel sends `POST /api/panel-home/assistant?id=<turn uuid>&mode=review|direct&conv=<conversation uuid>` with the
   body `{"text": "...", "lang": "en-GB"}` (text at most 2000 characters, the `Dictation.kt` limit; body at most
   16 KB, the limit of the existing `/api/panel-home/voice`). The answer is `202 {"turn": "<id>"}` at once.
4. The agent sends `assistant` events on `/api/stream`. Each event has `{"turn", "type", ...}`:
   `say` `{text, final}`, `action` `{tool, text, ok}`, `confirm` `{id, text, timeoutMs}`, `approval` `{id, text}`,
   `done`, `error` `{code, text}`. The panel ignores events of other turns. One event has no turn: `notice` `{text}`,
   a message that comes after its turn ended (the spoken summary of `ai_task_background`); the panel shows and speaks
   it outside a turn.
5. The panel shows the reply text as it arrives and speaks it with Android `TextToSpeech` when the reply is final
   (setting "Speak replies", default on).
6. Confirmation: `POST /api/panel-home/assistant-confirm?id=<confirm uuid>&value=yes|no`.
7. Cancel: the sheet's Cancel button, or the words "cancel" / "stop" as the whole transcript:
   `POST /api/panel-home/assistant-cancel?id=<turn uuid>`.
8. Follow-ups: the panel keeps the conversation id for 120 s after a turn ends ("turn it off again" works). The brain
   keeps the context for the same time, in memory only.

### 5. Assistant service (laptop agent)

- Routes (`AssistantApi`): the three routes above, `GET /api/panel-home/assistant` (status for the sheet),
  `POST /api/panel-home/mic-privacy`, and for the settings page only (local-only, like every `/api/settings` route):
  `POST /api/settings/mic-privacy-on` and `GET /api/settings/assistant` (brain status and privacy state). The
  assistant routes use the same gate as `/api/panel-home/voice` (grouped Home widget with `voiceControl`) and also need
  `assistant.enabled`. The privacy report route needs only the normal phone authentication: privacy applies to the
  whole phone.
- `AssistantService` runs one turn at a time. A new turn cancels the running one. Order: phrase rules first (the rules
  of `recognizeAction`, moved to the agent as `AssistantRules`); else the brain. A turn ends after 45 s at most with
  "That took too long."
- `AssistantMcpEndpoint` serves the tool list to Claude Code as a local MCP server: `POST /mcp/phonebox` on the agent's
  local HTTP port, loopback only, with a random bearer token made at agent start. It answers `initialize`,
  `notifications/initialized`, `tools/list`, `tools/call` and `ping` (JSON-RPC 2.0, plain JSON replies). The LAN and USB
  ports do not serve it.
- `ClaudeCodeBrain` keeps one warm Claude Code process:

  ```
  claude -p --input-format stream-json --output-format stream-json --include-partial-messages --verbose
    --strict-mcp-config --mcp-config ~/.local/share/phonebox/assistant/mcp.json
    --tools "" --allowedTools "mcp__phonebox__*"
    --permission-prompt-tool mcp__phonebox__approve --permission-mode default
    --no-session-persistence --disable-slash-commands
    --settings '{"disableAllHooks":true}'
    --append-system-prompt <voice rules>
    [--model <assistant.cliModel>] [--effort <assistant.effort>]
  ```

  Working folder: `~/.local/share/phonebox/assistant/work` (empty, so no project `CLAUDE.md` loads; `mcp.json` sits one
  folder up). After `followUpSeconds` (default 120 s) without a turn, the process is closed and a fresh one starts, so a
  new conversation starts clean. `ClaudeHook` ignores hook calls whose `cwd` is that folder, in case hooks still run.
  The MCP token lives in its own singleton (`McpToken`), so the endpoint, the service and the brain do not depend on
  each other in a loop.
- Voice rules (exact text, appended to Claude Code's system prompt):

  > You are PhoneBox, the voice assistant on the owner's desk phone. Your replies are spoken aloud: use one or two
  > short sentences in plain words, with no lists, markdown, code or links. Use the phonebox tools to act and to look
  > things up. Never say that an action ran unless a tool result says so. If a tool is denied, say so in one sentence
  > and stop. If the request is unclear, ask one short question. For coding or other long work, call start_ai_task and
  > say that it started.

### 6. Tools and risk tiers

One registry (`AssistantTools`). Each tool has a name, a description, a JSON input schema, a default tier, a short
description of one call ("Turn off Desk lamp") and a handler that calls the agent's existing services (not HTTP).

Tiers: `auto` < `confirm` < `tap`, and `off` (hidden from the brain). The owner can change a tool's tier in the settings.
Some inputs raise the tier to a floor that the settings cannot lower.

| Mode | `auto` | `confirm` | `tap` |
|---|---|---|---|
| Review | runs | runs (the tap on Ask approved the request) | approval card on the phone; runs after Allow (second tap) |
| Direct | runs | the phone asks aloud; runs after "yes" or a tap on Yes; 20 s without an answer or anything not clearly yes = no | the same approval card; the phone says "Tap Allow on the phone to <description>." |

Tools in v1 (Phase 3):

| Tool | Does | Default tier |
|---|---|---|
| `get_status` | laptop CPU, memory, battery, uptime | auto |
| `now_playing` | what plays on the laptop | auto |
| `media_control` | play, pause, next, previous on the laptop | auto |
| `set_volume` | laptop volume 0–100 | auto |
| `run_shortcut` | one of the owner's configured shortcuts, by name | confirm |
| `list_ai_sessions` | Claude Code, Codex and Antigravity sessions and their state | auto |
| `start_ai_task` | a new Claude Code, Codex or Antigravity task in a terminal on the laptop | confirm |
| `calendar_today` | today's events | auto |
| `ha_states` | state of the entities in the owner's Home Assistant widgets | auto |
| `ha_switch` | switches an entity that a widget allows; floor `tap` for `lock`, `cover`, `siren` | confirm |
| `service_status` | health of the home-server apps | auto |

Phase 5 adds: `send_ai_followup` (confirm), `speaker_volume` and `speaker_skip` (auto), `announce` on the home speaker
(confirm, only if Home Assistant has a TTS engine; not verified), `ai_task_background` (confirm: a headless Claude Code
run in a project folder that reports a spoken summary), `docker_action` and `kill_process` (tap), `type_on_laptop`
(confirm), and opt-in MCP servers from the owner's Claude Code configuration (their tools go through `approve`, default
`tap`).

Never exposed: answering AI permission cards by voice, deleting files, messages to other people, payments.

### 7. Settings (`assistant` in the agent configuration)

| Key | Default | Notes |
|---|---|---|
| `enabled` | `false` | master switch |
| `wakeWord` | `false` | |
| `phrase` | `"dexter"` | `dexter`, `hey-dexter`, `hey-jarvis` |
| `sensitivity` | `"normal"` | `low`, `normal`, `high` |
| `mode` | `"review"` | `review`, `direct` |
| `brain` | `"claude-code"` | `claude-code`, `rules` (phrase rules only), later `claude-api` |
| `cliModel` | `""` | empty = Claude Code's own default |
| `effort` | `"low"` | `low`, `medium`, `high` |
| `speakReplies` | `true` | |
| `followUpSeconds` | `120` | 30–600 |
| `tiers` | `{}` | tool name → `auto`, `confirm`, `tap`, `off` |
| `mcpServers` | `[]` | Phase 5 |

The phone gets `enabled`, `wakeWord`, `phrase`, `sensitivity`, `mode`, `speakReplies` and `followUpSeconds` through
`/api/config`.
The privacy state is the phone's own; it is not in the agent configuration.

The laptop settings page gets a "Voice assistant" card with these keys, a tier list, a brain status line ("Claude Code
2.1.337 ready" or the problem) and the "Turn on privacy" button. All its text has translations (`i18n-coverage.spec.js`).

### 8. Privacy and security

- Wake-word audio stays on the phone and is never stored.
- After the wake word, the speech recognizer hears the request, as today (Google's servers unless "on the phone only").
- The transcript goes from the phone to the agent (USB or Wi-Fi), then to Claude Code and Anthropic, the same as a typed
  prompt. Tool results are part of that conversation.
- Conversation context lives in memory for 120 s at most. Logs keep turn ids, tool names, tiers, outcomes and durations,
  never the transcript or the reply.
- The MCP endpoint answers loopback requests with the token only. The token and `mcp.json` (mode 0600) stay on the
  laptop.
- Direct mode: anyone near the phone can speak a request. Tiers, spoken confirmation, the approval card for `tap`, the
  action list in the sheet and the privacy switch limit what that can do.
- `PRIVACY.md` gets rows for the wake word, the assistant, spoken replies (the phone's TTS engine may use the network for
  some voices) and the privacy switch.

### 9. Errors the owner sees or hears

| Condition | Message |
|---|---|
| Privacy on, Record tapped | "The microphone is off (privacy). Turn privacy off to use it." |
| Microphone busy | indicator "Microphone busy"; the wake word retries every 30 s |
| Laptop offline | indicator "Laptop offline"; the wake word does not listen |
| Claude Code missing or not logged in | settings status line and the sheet: "Claude Code is not ready on the laptop: <problem>." The problem text has no final period. Phrase rules still work. |
| Turn longer than 45 s | "That took too long." |
| Stream lost during a turn | "Lost the laptop connection." within 10 s |
| A tool is denied | the brain says so in one sentence |
| No speech | "I did not hear a request." |

## Phases

Each phase ends with working, tested software.

0. **Spike (thrown away)**: sherpa-onnx on the owner's phone (Android version, CPU, detections, false triggers, APK
   size); Claude Code stream-json, `--permission-prompt-tool` and `disableAllHooks` checks with recorded fixtures.
   Targets: detection at 1 m in at least 9 of 10 tries; at most 1 false trigger in 8 hours of desk audio; average CPU at
   most 15 % of one core; warm Claude Code first text within 2.5 s for a one-tool request.
1. **Privacy switch** (phone and agent).
2. **Wake word in Review mode** (settings, phone listener, panel).
3. **Assistant core** with Claude Code, the v1 tools, spoken replies (Review mode).
4. **Direct mode** with spoken confirmation and approval cards.
5. **More tools**: home server, AI work, the owner's MCP servers.
6. **Claude API brain** (optional).
7. **Later**: listening with the screen off (a foreground service of type `microphone`), a privacy schedule, typed wake
   phrases, replies on the home speaker, a local model through llama-swap, Whisper on the home server, the Android 18
   DSP wake word.

## Better uses

| Use | Example | Tools |
|---|---|---|
| Desk focus | "Dexter, start focus mode" | `run_shortcut` (a shortcut that mutes Discord and starts a playlist), `ha_switch` (desk lamp) |
| Hands-free coding help | "Ask Claude to run the PhoneBox tests and tell me the result" | `ai_task_background` |
| AI session check | "What is Claude waiting for?" | `list_ai_sessions` (approving stays a tap) |
| Home control | "Turn off the living room lights", "Who is home?" | `ha_states`, `ha_switch` |
| Home-server health | "Is the home server OK?", "Restart Immich" | `service_status`, `docker_action` (tap) |
| Capture a task | "Add a task to the Plan board: fix the clock seconds" | the owner's `plan` MCP server (Phase 5) |
| Morning brief | "Good morning" | `calendar_today`, `service_status`, `list_ai_sessions` |
| Intercom | "Tell the kitchen that dinner is ready" | `announce` (Phase 5) |
| Music | "What song is this?", "Next track", "Volume 30" | `now_playing`, `media_control`, `set_volume` |
| Laptop typing | "Type on the laptop: meeting moved to three" | `type_on_laptop` (Phase 5) |

## Other apps worth knowing

- **Home Assistant Companion app**: on-device microWakeWord ("Okay Nabu", "Hey Jarvis", "Hey Mycroft"), experimental
  since 2026.3; it needs Home Assistant as the phone's default assistant and serves only Home Assistant Assist. On the
  same phone it would compete with PhoneBox for the microphone, so use one or the other.
- **Ava**: an open-source Android voice satellite for Home Assistant (ESPHome protocol) with local microWakeWord.
- **Home Assistant Voice Preview Edition**: dedicated far-field microphones for rooms away from the desk.
- **Android 18**: the Open Home Foundation reports that other apps will get the low-power DSP wake-word path. Revisit
  then for listening with the screen off.

## Calls made in this design (the owner can change them)

1. Wake-word engine: Vosk with a word grammar for "Dexter" and "Hey Dexter" (sherpa-onnx detected "Dexter" 1 time in
   10 on the phone); sherpa-onnx for "Hey Jarvis"; openWakeWord is the fallback.
2. Default phrase "Dexter" (the owner's choice); three presets only in this round.
3. The privacy switch blocks **every** PhoneBox microphone use (wake word, Record buttons, Dictation widget, Intercom
   recorder, Phone mic), not only the wake word.
4. The wake word listens only while the panel is on screen and the laptop is online.
5. Brain: Claude Code headless with one warm process; the Claude API waits for Phase 6.
6. In Review mode, the tap on Ask approves the `confirm` tools of that turn.
7. Follow-up window 120 s; turn limit 45 s; spoken-confirmation limit 20 s.
8. Spoken replies use Android `TextToSpeech`, on by default.

## Open questions for the owner

1. Must the wake word also work when the screen is off or another app is in front? (Default: no, Phase 7.)
2. Is "Hey Jarvis" a good default phrase? **Answered on 2026-12-06: the default is "Dexter".**
3. Must the privacy switch also block the Record buttons and Phone mic? (Default: yes.)
4. Add the Claude API brain now, at a cost per request, or later? (Default: later.) **Answered on 2026-12-06: later.**
5. Which of your own MCP servers (for example `plan`) may the assistant use? (Default: none until Phase 5.)

On 2026-12-06 the owner chose "Dexter" and Subagent-driven execution. Later the same day the owner answered question 4:
later, so Phase 6 (Task 17) is not built. Questions 1, 3 and 5 have no answer, so their defaults apply.

## Spike results

The laptop part of the Task 0 spike ran on 2026-12-06 with Claude Code 2.1.337 and the model `claude-haiku-5-5`.
Every run used `--settings '{"disableAllHooks":true}'`, `--strict-mcp-config` and a stub MCP server with the tools
`echo`, `other`, `slow` and `approve`.

Pending (needs the phone and the owner): API level, ABIs, sherpa-onnx go or no-go, lowest API level, detection, false
triggers, CPU, sensitivity values, and whether the keywords form below works. For the Vosk engine of "Dexter" and "Hey
Dexter": CPU (target 15 % or less), false triggers (target 1 or less in 8 h) and detections (target 9 in 10).

### Wake engine for Dexter (2026-12-06)

On the Galaxy J6, sherpa-onnx keyword spotting detected "Dexter" 1 time in 10 at Normal and 1 time in 10 at High. No
decoder setting that was tried passed the 9 in 10 target. Commit e5ae3ea7 moved "Dexter" and "Hey Dexter" to Vosk with
a word grammar (Design, section 2). The owner signs off on this change at the branch review. The Vosk engine is not yet
measured against the Task 0B targets.

### sherpa-onnx AAR and model in the app (Task 6)

The Android build downloads both files (Gradle tasks `fetchSherpaOnnx` and `fetchKwsModel`, which `preBuild` depends
on) into `android/app/libs/` (git-ignored), checks the SHA-256 and fails on a mismatch. A verified copy is not
downloaded again. Neither file is in the repository.

- AAR: sherpa-onnx 2.0.3 (official release `v2.0.3` of k2-fsa/sherpa-onnx, 2026-11-22, the newest stable on 2026-12-06),
  `https://github.com/k2-fsa/sherpa-onnx/releases/download/v2.0.3/sherpa-onnx-2.0.3.aar`, 52 411 426 bytes, SHA-256
  `4c766e2e74c9d33d595338c21fe3b305c73ba45d47e96a235675c33142a2ec50` (the same as the digest GitHub shows for the
  asset). Its manifest asks for `minSdkVersion` 21, so no `tools:overrideLibrary` is needed. It has native libraries
  for `arm64-v8a`, `armeabi-v7a`, `x86` and `x86_64`; the APK keeps `arm64-v8a` and `armeabi-v7a`, and only
  `libsherpa-onnx-jni.so` and `libonnxruntime.so` (the JNI library needs no other).
- Model files in the APK under `assets/kws/` (the `.onnx` files stored uncompressed), from the archive below:
  `encoder-epoch-12-avg-2-chunk-16-left-64.int8.onnx`, `decoder-epoch-12-avg-2-chunk-16-left-64.onnx` (float32),
  `joiner-epoch-12-avg-2-chunk-16-left-64.int8.onnx`, `tokens.txt`, and `README.md`, which states the licence of the
  model: Apache License 2.0. The archive has no other licence file.
- The Task 6 debug APK measured 31,076,656 bytes with the model and the native libraries.
- Keywords form: a keywords file in `cacheDir` with the one line of `WakePhrases.keywordLine`, and the spotter made from
  files (`KeywordSpotter(config = …)` without an `AssetManager`), with the model copied once from the APK to
  `noBackupFilesDir/kws/`. The Kotlin API has `createStream(keywords)`, but it adds those phrases to the phrases of
  the keywords file of the config, which must exist (with an `AssetManager`, as an asset); so it cannot give one
  phrase that changes at run time. Task 0B checks this form on the phone.

### Wake-word token lines

Model archive (official release, tag `kws-models`):
`https://github.com/k2-fsa/sherpa-onnx/releases/download/kws-models/sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01.tar.bz2`
with SHA-256 `f170013b4716e41b62b9bfd809687c207cef798ef9bc6534d524e17af9b6561a`. The archive holds `tokens.txt`,
`bpe.model` and the int8 and float32 files `encoder-`, `decoder-` and `joiner-epoch-12-avg-2-chunk-16-left-64`.

The command was `sherpa-onnx-cli text2token --tokens tokens.txt --tokens-type bpe --bpe-model bpe.model in.txt out.txt`
(sherpa-onnx 2.0.3 from PyPI, in a venv, with the extra packages `click`, `pypinyin` and `sentencepiece`). The token
lines are exact:

```
▁DE X TER @DEXTER
▁HE Y ▁DE X TER @HEY_DEXTER
▁HE Y ▁JA R VI S @HEY_JARVIS
```

The keywords form that the app uses is in the section above. Not yet checked: whether it works on the phone.

### Claude Code facts

Run from an empty folder with the arguments of section 5. The fixtures are in
`agent/PhoneBox.Agent.Tests/AssistantFixtures.cs`.

- (a) A turn that calls `echo` writes 24 stdout lines, in this order: `system/init`, `system/status`; then for the
  tool message `stream_event` (`message_start`, `content_block_start` with `tool_use`, three `input_json_delta`), the
  `assistant` line with the whole `tool_use` block, `content_block_stop`, the `user` line with the `tool_result`,
  `message_delta` (`stop_reason` `tool_use`), `message_stop`; then `rate_limit_event`, `system/status`; then for the
  reply `message_start`, `content_block_start` (`text`), three `text_delta`, the `assistant` line with the text,
  `content_block_stop`, `message_delta` (`end_turn`), `message_stop`; last the `result` line (`subtype` `success`,
  `is_error` false, `result` holds the reply text). The brain must ignore line types it does not know:
  `rate_limit_event`, `system/status` and, when logged out, `system/ui_invalidate` also appear. The init line lists the
  tools as `mcp__phonebox__echo`; the permission prompt tool `approve` is not in that list.
- (b) With `--permission-mode default`, a tool that `--allowedTools` lists runs with no call to the permission prompt
  tool, and an unlisted tool makes Claude Code call `approve` with `{"tool_name","input","tool_use_id"}` first. Both
  `mcp__phonebox__*` and `mcp__phonebox` allow all `phonebox` tools. **The init line of the owner's setup shows
  `"permissionMode":"auto"`, and in that mode an unlisted tool ran with no `approve` call.** The brain must therefore
  add `--permission-mode default` to the arguments of section 5. The source of `auto` (a user setting) is not verified.
- (c) With `disableAllHooks` set, no hook ran. A settings file in the spike folder had a `PermissionRequest` hook and a
  `Stop` hook that only write marker files, plus `"disableAllHooks":true`. A turn with a real permission prompt and
  its end wrote no marker file. There was no control run without `disableAllHooks`: it would run the owner's global
  hooks.
- (d) Time from the stdin write to the first `text_delta` in a warm process: 1.33 s (turn 2) and 0.88 s (turn 3). The
  first turn, with the process start, took 1.66 s. The target of 2.5 s holds. One-word replies only.
- (e) A stdin interrupt stops a running turn, and a kill is not needed. The line is
  `{"type":"control_request","request_id":"req_int_1","request":{"subtype":"interrupt"}}`. During a 30 s tool call
  Claude Code answered with `control_response` (`subtype` `success`) and, 22 ms to 36 ms later, a `result` line with
  `subtype` `error_during_execution`, `is_error` true and `terminal_reason` `aborted_tools`. The process stayed alive
  and the next turn ended with `success`.
- (f) A turn starts with one stdin line: `{"type":"user","message":{"role":"user","content":"<text>"}}`. The process
  ends when stdin closes. Claude Code sends the MCP `protocolVersion` `2025-11-25` in `initialize`. Before
  `initialize` it also sends the request `server/discover` (`id` `server-discover-probe-1`); the endpoint must answer
  it with a JSON-RPC error or an empty result, not close the connection. After `initialize` come
  `notifications/initialized` and `tools/list`. Each `tools/call` has `_meta` with `claudecode/toolUseId`.

Logged out (`HOME` set to an empty folder): the process writes `system/init`, `system/status`, one `assistant` line
with the text `Not logged in · Please run /login` and `error` `authentication_failed`, and then the `result` line with
`is_error` true, `terminal_reason` `api_error`, `api_error` `no_credential` and `result` `Not logged in · Please run
/login`. The process exits with code 1 after the turn. Send no further turn to it: restart it when the owner logs in.

## Sources

- sherpa-onnx keyword spotting: https://k2-fsa.github.io/sherpa/onnx/kws/index.html and pretrained models:
  https://k2-fsa.github.io/sherpa/onnx/kws/pretrained_models/index.html
- openWakeWord for Android (Kotlin): https://github.com/Re-MENTIA/openwakeword-android-kt
- openWakeWord pretrained model licence: https://huggingface.co/davidscripka/openwakeword
- Porcupine free tier report: https://community.home-assistant.io/t/fyi-picovoice-confirmed-free-tier-accesskeys-will-stop-working-after-june-30-2026/1012744
- Home Assistant on Android, on-device wake word: https://www.home-assistant.io/voice_control/android/
- Android wake-word interoperability: https://openhomefoundation.org/blog/a-big-win-for-android-interoperability/
- microWakeWord models: https://github.com/esphome/micro-wake-word-models
- Ava: https://github.com/dcdc9952/Ava
