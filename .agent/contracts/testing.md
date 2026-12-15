# Testing contract

> Baseline measured 2026-12-04 on `studio-ledger` @ 32515d9 (Linux, .NET SDK 10.0.404). See
> `evidence/validations/2026-12-04-baseline-checks.md`.

## 1. Test tiers that exist

| Tier | Runner / framework | Location | Size today | What it covers |
|---|---|---|---|---|
| Agent unit + in-process integration | xUnit 2.9.3, Microsoft.NET.Test.Sdk 18.12, `dotnet test` | `agent/PhoneBox.Agent.Tests/` (one `<Subject>Tests.cs` per area, `Projects/` subfolder) | 236 files, **4,425 tests, 0 skipped**, ~3 min | Config load/save/normalize/migrations, gate + allow-lists on real ports, endpoints, monitors' parsers, project readers against fixtures, MQTT with an in-process broker, update checksums, installers' helpers |
| Project fixtures | JSON made up by `Projects/Fixtures/make-fixtures.py` | `agent/PhoneBox.Agent.Tests/Projects/Fixtures/<source>/*.json` | 6 sources + `common/error-401.json`, `error-429.json` | Contract shape of each project API (copied to output by the test csproj) |
| Panel + settings UI | Playwright 1.65.1 (Chromium), viewport 780×360 | `tools/ui-tests/*.spec.js` against the web demo built by `tools/pages/build.py` into `.ui-site/`, served on `:8781` | 133 spec files | Real `www/` and `settings.html` code with made-up data from `tools/pages/demo.js`: widgets, i18n coverage, syntax level, layouts, settings saves |
| Android JVM unit | JUnit 4.13.2 (`testDebugUnitTest`) | `android/app/src/test/java/.../deskpanel/` | 4 files (`ConnectionAddressTest`, `PanelReadTimeoutTest`, `UsbProbeTest`, `WakeTest`) | Transport and wake helpers |
| Android instrumented | AndroidJUnitRunner | `android/app/src/androidTest/` | 1 file (`TlsConnectionReuseTest`) | TLS reuse, needs a device. **Not run in CI** |
| Real-Kotlin checks | Python drivers compiling production `.kt` with the Gradle-cached compiler | `tools/test-agent-stream.py`, `tools/test-bridge-checks.py`, `tools/kotlin-tests/*.kt` | 5 Kotlin check files | `AgentStream` lifecycle, `BridgeClip`, bridge stream, notification filter, phone media |
| Static / release metadata | Python | `tools/check-release.py`, `tools/test-winget-manifests.py` | n/a | Version agreement, README widget/template counts, locale lists |
| Installer / packaging | PowerShell + Python | `tools/test-*.ps1`, `tools/test-unix-*.py`, `tools/check-macos-dmg.sh`, `tools/smoke-agent.py` | n/a | Install/upgrade/uninstall, single-file publish, signing, smoke start |
| iOS | `ios.yml` workflow | `ios/PhoneBox` | n/a | Builds the XcodeGen project on macOS CI |

There's no coverage collector (no coverlet, no `--collect`), so coverage is counted in tests per area, not percent.

## 2. What must always have a test

- **Any change to access control**: `RequestGate`, `Lan.AllowedOverLan` / `AuthorizeRequest`, `UsbLink.Allowed`,
  `BrowserGuard`. Test the real gate on a real free port (pattern: `BridgeGateTests.cs`, which builds a real
  `RequestGate` on local/USB/Wi-Fi ports. Allow-list and auth cases are in `PairingTests.cs`, `BridgeApiTests.cs`,
  `MqttActionTests.cs`) for allowed and refused cases, including a hostile `Origin`/`Host`/`Sec-Fetch-Site`.
- **Any new setting**: default value, normalisation of bad values (clamp/whitelist), JSON round trip, and absence from
  `ToPublic()` if it's secret (`ConfigTests.cs`, `ConfigLegacyOptionsTests.cs`, `IntegrationVisibilityTests.cs`).
- **Any new phone-reachable route**: refused when its widget/option is off, works when on (pattern:
  `CommandVisibilityTests.cs`, `DockerActionTests.cs`, `MqttActionTests.cs`).
- **Any new project source / reader**: fixture-backed read, empty fixture, 401/429 handling, route list refusal before
  connecting (`CadenceTests.AToolOutsideTheReadListIsRefusedBeforeConnecting`), and `ProjectsConfig` redaction.
- **Any parser of external output** (`/proc`, `pactl`, `osascript`, `nvidia-smi`, `adb`, Steam VDF, ICS, MQTT payloads):
  feed captured text, assert the snapshot.
- **Any new widget**: a Playwright spec that renders it from `demo.js` data, an empty state without the native bridge,
  and, for project widgets, `sample`/`empty`/`refused` × landscape/upright (`projects.spec.js`).
- **Every bug fix**: a regression test that fails without the fix, where practical (CONTRIBUTING).
- **Tests written after the code**: break each guard in turn (a condition, a check, an early stop) and see a test
  fail before calling the tests done. A break that changes nothing visible is fine; a missed one needs a test
  (lesson 2026-12-04, `tools/test-apply-home-setup.py`).
- **Panel JS changes**: `syntax-level.spec.js` must stay green. **Locale changes**: `i18n*.spec.js` + `check-release.py`.

## 3. What must never be mocked

- **The request gate and allow-lists.** Put the real `RequestGate` in front of real endpoints on real loopback ports
  (`TestPorts.Listen()` / `TestPorts.Reserve()`). A mocked `HttpContext` proves nothing about Kestrel's
  `LocalPort`/`IsHttps`.
- **`ConfigStore` persistence.** Use a real temp file (`Path.Combine(Path.GetTempPath(), $"phonebox-cfg-{Guid.NewGuid():N}.json")`),
  never an in-memory fake, because versioning is the file's mtime and writes are owner-only.
- **`ProjectClient`'s own checks** (route list, scheme, redirects, size cap, ETag). Stub only the
  `HttpMessageHandler` underneath (`StubHandler` in `Projects/ProjectClientTests.cs`) and feed real fixtures.
- **MQTT**: use the in-process `MQTTnet.Server` broker (`MqttTestBroker.cs`), never a mocked client. Nothing may
  connect to a broker outside the test process.
- **Process launching**: assert on the real `ProcessStartInfo` (`ArgumentList`, `UseShellExecute == false`). See
  `EndpointTests.RestartPreservesTheConfigPathAndPortAsSeparateArguments`.
- **The panel's widget modules** in UI tests: mock agent data only through `tools/pages/demo.js` (or
  `localStorage` `cfg` / `pb-demo-config`, and `window.Android` for bridge calls), never by stubbing the widget.
- **Real Kotlin** for transport checks: `tools/test-agent-stream.py` and `test-bridge-checks.py` compile the
  production files.

What *should* be faked: time (`TimeProvider` → `ManualTime` in `Projects/ProjectsHubTests.cs`; `page.clock` in
Playwright), the network beyond the handler, the user's real settings and install folder (tests must not depend on
the machine: ports, clocks, real settings).

## 4. Commands

On this machine the .NET SDK is at `~/.dotnet/dotnet` (not on `PATH`). Use the full path or `export PATH="$HOME/.dotnet:$PATH"`.

```sh
# full CI-equivalent set (CONTRIBUTING)
~/.dotnet/dotnet test agent/PhoneBox.Agent.Tests --nologo             # ~3 min, 4,425 tests
cd tools/ui-tests && npm ci && npx playwright install chromium && npx playwright test
python3 tools/check-release.py
cd android && ./gradlew lintDebug assembleDebug testDebugUnitTest     # when the Android app changes
python3 tools/test-agent-stream.py && python3 tools/test-bridge-checks.py   # after a Gradle build

# partial
~/.dotnet/dotnet test agent/PhoneBox.Agent.Tests --filter "FullyQualifiedName~Projects"     # project sources
~/.dotnet/dotnet test agent/PhoneBox.Agent.Tests --filter "FullyQualifiedName~CadenceTests"
cd tools/ui-tests && npx playwright test projects.spec.js studio.spec.js studio-ledger.spec.js
cd tools/ui-tests && npx playwright test syntax-level.spec.js i18n-coverage.spec.js
~/.dotnet/dotnet build agent/PhoneBox.Agent -c Release --nologo      # warnings check (both TFMs on Windows)
git diff --check
```

Manual preview: `python3 tools/demo-server.py` → <http://127.0.0.1:8790/panel/> (size the window 780 × 360) and
`/settings/`. Isolated agent: `--config <tmp>/config.json --port 18765`, with `deviceSerial` set and auto-update off.

## 5. Current state and known gaps

- Baseline 2026-12-04: **.NET 4,425 passed / 0 failed / 0 skipped (3 m 1 s)**. The test project builds with
  **4 `xUnit1031` warnings** (blocking task ops): `PulseDeckAudioTests.cs:1235`, `SpectrumLinuxTests.cs:274,275,277`.
  → ISSUE-007. Playwright: the focused set (`projects`, `studio`, `studio-ledger`, `syntax-level`, `i18n-coverage`)
  gave **72 passed in 3.0 min**. The **full** Playwright suite didn't finish within 10 min on this 2-CPU machine (one
  worker), so run it in the background with no short timeout, or rely on CI's `ui` job. If a run is killed, an
  orphaned `serve.py` keeps `:8781`, and the next run fails with "Address already in use". Stop that process first.
  Android Gradle wasn't run on 2026-12-04.
- Android: `MainActivity.kt` (1,230 lines) and `AgentLink.kt` (1,251 lines) have no JVM unit tests of their own. They
  are covered indirectly by `tools/kotlin-tests` and the instrumented test, which CI doesn't run. → ISSUE-005
- Project readers are tested only against hand-made fixtures. A live API change shows up as `unreadable` in the
  panel, not as a failing test. → ISSUE-006
- Physical-phone behaviour (USB unplug, Wi-Fi failover, WebView < 105, battery/thermal) isn't automated. It stays a
  manual release check (`docs/RELEASING.md`).
- Windows-only code (`Tray.cs`, `AudioControl.cs`, `MediaMonitor.cs`, WinRT) runs only on the Windows CI legs. A
  Linux `dotnet test` doesn't exercise it.
