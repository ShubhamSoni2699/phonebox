# Security contract

> PhoneBox runs on someone's computer all day, can start programs, and talks to a phone over the network. Reviews
> focus on **what a change lets the phone (or anyone else) do** and **what leaves the machine** (CONTRIBUTING.md).
> Derived from `RequestGate.cs`, `Lan.cs`, `UsbLink.cs`, `Program.cs`, `Config.cs`, `AppPaths.cs`, `Projects/*`,
> `SECURITY.md`, `.coderabbit.yaml` on 2026-12-04.

## 1. Authentication: decided by the port a request arrives on

There are no user accounts. `RequestGate.InvokeAsync` (middleware after `UseRouting`) decides per listener:

| Listener | Bind | Transport | Who is trusted | Checks |
|---|---|---|---|---|
| Local | `127.0.0.1:8765` (`--port` to change) | HTTP | Any process on this computer, and the settings page | `Host` must be `127.0.0.1`/`localhost` (blocks DNS rebinding). `Origin` empty or same-origin. `BrowserGuard.IsForeign` refuses cross-site `Sec-Fetch-*`. `/api/bridge/*` refused. `X-Frame-Options: DENY` except `/panel` (`SAMEORIGIN`) |
| USB tunnel | `127.0.0.1:<free port>` (`UsbLink.FreeLoopbackPort`), reached via `adb reverse` | HTTPS, certificate pinned by the app (fingerprint handed over adb) | The PhoneBox app holding its **USB key** (read over adb from the app's content provider) | No `Origin`. `Lan.Matches` against every known key (constant time). Path in `UsbLink.Allowed` = `Lan.AllowedOverLan` + GET `/api/pair`, `/api/proxy` |
| Wi-Fi / Tailscale (optional, off by default) | `0.0.0.0:8766` (`lan.port`) | HTTPS, self-signed cert pinned at pairing | Phone key `lan.token` (Bearer). Separate `lan.webhookToken` for webhooks only (header or `?token=`) | `Lan.AuthorizeRequest`: path in `AllowedOverLan`. If both keys are equal, neither counts as a phone key. `POST /api/pair/claim` needs no key but a one-time code (`PairingCodes`, body ≤ 1024 bytes) |

Extra identity headers from the app (`X-PhoneBox-App`, `-Device`, `-Model`, `-Platform`, `-WebView`) are **not
authentication**. They feed presence (`ApprovalStore.PhoneLastSeen`) and `PhoneRegistry` only after the gate passed.
`SECURITY.md`: never put a proxy in front of `127.0.0.1:8765`. A proxy that adds `X-PhoneBox-App` could answer
Claude Code permission prompts.

Outbound authentication to third parties uses keys from `config.json`: Bearer, `x-api-key` for It's a Plan, OAuth
for Spotify (callback on the local port, `state` checked), Home Assistant long-lived token, OBS password, Plex
token, Discord client secret, Steam Web API key, MQTT credentials. The Claude OAuth token is read from Claude's
own files and is **read-only**: never refresh it.

## 2. Secrets: where they live and how they're read

- **`config.json`** (`AppPaths.ConfigPath`: `%APPDATA%`/XDG config dir/macOS equivalent, or `--config <path>`):
  Wi-Fi token, webhook token, HA token, project keys, MQTT password, Steam key, Plex token, Discord secret, OBS
  password. Written owner-only: `AppPaths.RestrictConfig`, `WriteAllTextPrivate`, `CopyPrivate` for `.bak`, tmp +
  `File.Move`. Spotify login and notifier files sit next to the config, also private.
- **Never in the repo.** `.gitignore` covers `*.jks`, `*.keystore`, `*.p12`, `.config/`, `.local/`,
  `config.json.bak`, `.temp_files/`, `.claude/`. Test fixtures use made-up keys (`Key = "fixture"`).
- **Release signing**: `PHONEBOX_STORE_FILE`, `PHONEBOX_STORE_PASSWORD`, `PHONEBOX_KEY_ALIAS`, `PHONEBOX_KEY_PASSWORD`
  from `~/.gradle/gradle.properties` or the environment (falls back to the debug key). macOS/Windows signing secrets
  live in GitHub Actions secrets, used only in `release.yml`/`sign-test.yml`, never in `pull_request` workflows.
- **What the phone may get**: `AgentConfig.ToPublic()` only (no shortcut `cmd/args/cwd`, no command-widget scripts,
  no camera URLs, no HA token, no MQTT topics, no project keys).
- **What the settings page gets** (`GET /api/settings`): everything except `ProjectsConfig.Redact` (`keySet` + last
  four characters), `MqttConfig.Redact` (`passwordSet`), and the Steam key unless the request is the same-origin
  desktop fetch. Saving keeps a missing write-only key (`KeepKeys`, `KeepPassword`, `PreserveSteamApiKey`). An
  empty string removes it.

## 3. Input validation: where it happens

| Input | Where validated | How |
|---|---|---|
| Whole settings JSON | `ConfigStore.Save` → `Normalize` | Deserialise with `ReadOpts`. Clamp numbers (`Math.Clamp`), whitelist enums (`is "auto" or "sunday" ? … : "monday"`), cap list sizes (`.Take(512)`), strip control chars from tokens, `HhMm()` regex, lat/lon ranges, camera URLs must be `rtsp(s)://` |
| Settings PUT extras | `Program.LanPortCollidesWithLocal`, `LanKeysShared` | Wi-Fi port ≠ local port. Phone key ≠ webhook key |
| Save races | `X-Config-Version` (file mtime ticks), `IconCommit` lock | 409 `ConfigStore.Conflict` instead of overwriting |
| Webhook bodies | `PushStore.ReadBody` | ≤ 65,536 **bytes** even when chunked (audit F2). TTL only from a JSON number (audit F1) |
| Phone query data | Kestrel `MaxRequestLineSize = 16 KB` | Dictation ≤ 1000 chars. Note text version-checked (`NoteEdit.Apply`) |
| Shortcut values | `ShortcutValues.Check`, `ValueRateGate` | Range from settings. 429 above the per-second rate |
| Pairing | `PairingCodes` | One-time code, expiry, attempt counter, claim body ≤ 1024 |
| Icon uploads | `ShortcutIconUploads.ReadBounded`, `Save(contentType)` | Size and type bound, version-checked |
| Project base URLs | `ProjectClient` ctor | Absolute URL, no userinfo/query/fragment, HTTPS or HTTP **to loopback only**. Path segments refuse `""`, `.`, `..`, `\`, `%`. Route list. No redirects. 20 s timeout. 4 MB cap |
| Panel DOM | `h()` / `textContent` | No `innerHTML` with agent/option/network data. Custom HTML widgets sandboxed, bridge calls need `window.__phoneboxKey` |
| Android native bridge | `MainActivity` bridge key | Calls carry a key only the panel's own frames receive |

No validation library is used (no FluentValidation or DataAnnotations). Validation is hand-written next to the model.
Keep it that way.

## 4. OWASP Top 10 (2021) as it applies here

| Item | How it shows up in PhoneBox | Control that must stay intact |
|---|---|---|
| A01 Broken access control | A new route under an allow-listed prefix becomes reachable over Wi-Fi/USB. A control route without a widget gate | `Lan.AllowedOverLan` review, per-widget options checked with `Widgets(enabledPagesOnly: true)`, off by default |
| A02 Cryptographic failures | Phone talking to an impostor agent. Keys readable by other OS users | Pinned self-signed TLS on USB and Wi-Fi. Owner-only key files. Constant-time key compare (`Lan.Matches`) |
| A03 Injection | Command injection via shortcuts/commands. XSS in panel/settings. Header injection via tokens | `ArgumentList` only, no shell, no request text. `textContent`/`h()`. Control chars stripped from tokens |
| A04 Insecure design | Phone sending commands or URLs | Phone sends ids. Commands stay in `config.json` |
| A05 Security misconfiguration | Reverse proxy in front of the local port. Same key for phone and webhooks | `SECURITY.md` guidance. `LanKeysShared` refusal. Wi-Fi off by default |
| A07 Identification/auth failures | Pairing-code brute force. Stale keys on long streams | Code expiry + attempts. `RequestGate.PhoneAllowed` re-checked by long-lived streams |
| A08 Software/data integrity | Tampered agent/APK updates. Unpinned CI actions | `UpdateService` checksums (`UpdateChecksumTests`), Actions pinned to SHAs, release artifacts checksummed and attested |
| A09 Logging failures | Secrets or user text in logs | No keys, request URLs with text, or config bodies in logs. `HintOrGeneric` for phone-facing errors |
| A10 SSRF | Agent fetching user-configured URLs (feeds, HA, projects, cameras, `/api/proxy`) | URLs come from settings, never from the phone. `ProjectClient` limits. `WidgetFeedProxy` is strict and USB/local only |
| CSRF / DNS rebinding (not in the list, critical here) | A web page in the user's browser hitting `127.0.0.1:8765` | Host check, Origin check, `Sec-Fetch-*` (`BrowserGuard`) |

## 5. Privacy rules (security-adjacent, enforced in review)

- No telemetry, accounts or servers of PhoneBox's own.
- Every new outbound host gets a `PRIVACY.md` row: host, what is sent, when, how to turn it off. Sending user data
  (audio, text, location, files) is opt-in and says so where it's switched on.
- "Local" means this computer or the LAN. Don't label something local when it can reach the internet.
- Project pages: amounts masked by default on Track-IT and Export Invoice (eye reveals for 10 min). Sources are read
  only while on screen.

## 6. Known or suspected gaps (logged honestly; details in `memory/long-term/known-issues.md`)

- **SEC-GAP-1 (accepted by design, medium):** the local port trusts every local process, including other OS users'
  processes on a shared machine. `GET /api/settings` returns the Wi-Fi token, webhook token, HA token and other
  non-redacted secrets to any local caller (Fetch-Metadata headers can be forged by non-browser clients), and
  local callers can run shortcuts. `SECURITY.md` states the assumption. Don't widen it, for example by binding
  the local port to anything but loopback. → ISSUE-004
- **SEC-GAP-2 (fragile, high if touched):** `Lan.AllowedOverLan` is one long boolean using `StartsWithSegments` for
  many prefixes (`/api/widget`, `/api/projects`, `/api/obs`, `/api/discord`, `/api/apps`, `/api/procs`, `/api/run`,
  …). Any new route under those prefixes is reachable over Wi-Fi and USB without an edit to `Lan.cs`. The reserved
  `POST /api/projects/{id}/actions/{name}` would be exposed automatically. → ISSUE-003
- **SEC-GAP-3 (accepted, medium):** the AI dev platform source holds the platform's **full dashboard token** (owner
  decision, 2026-12-01). Mitigated only by `ProjectClient`'s GET-only route list. → ADR-0009
- **SEC-GAP-4 (gap, low–medium):** Dependabot watches GitHub Actions, `tools/ui-tests` npm and the **test**
  project's NuGet only. The agent project's packages (`QRCoder`, `MQTTnet`, `NAudio`) and the Android Gradle
  dependencies (`androidx.webkit`, test libs) aren't watched. → ISSUE-008
- **SEC-GAP-5 (doc drift, low):** `.coderabbit.yaml` tells the reviewer `minSdk is 24`, but `build.gradle.kts` has
  `minSdk = 21`, so automated review won't flag API 22–24 calls. Android lint `NewApi` (fatal) still catches them.
  → ISSUE-001
