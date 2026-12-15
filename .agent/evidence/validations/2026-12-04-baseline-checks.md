## Validation: Baseline checks when `.agent/` was introduced
**Date:** 2026-12-04
**Agent:** Claude Opus 5.5 (Claude Code)
**Feature:** No product change. This records the state of the test suites on the commit where the governance layer
was added, so later sessions can tell a regression from a pre-existing failure.
**Test method:** Automated suites run locally on Linux (Fedora, kernel 7.3, 2 CPUs), branch `studio-ledger` @ `32515d9`,
clean tree apart from the new `.agent/`, `CLAUDE.md` and `AGENTS.md` (documentation only, no code touched).
**Result:** partial (everything that ran passed. The full Playwright suite and the Android build weren't completed.)

**Artifacts:**

```
$ python3 tools/check-release.py
PASS: 0.10.3; Android metadata; 178 widgets; 37 templates; README/demo counts
PASS: 24 interface variants; Android, Windows, and README language lists and native placeholders
(exit 0)

$ ~/.dotnet/dotnet --version
10.0.404
$ ~/.dotnet/dotnet test agent/PhoneBox.Agent.Tests --nologo
…/PulseDeckAudioTests.cs(1235,31): warning xUnit1031: Test methods should not use blocking task operations …
…/SpectrumLinuxTests.cs(274,26): warning xUnit1031: …
…/SpectrumLinuxTests.cs(275,27): warning xUnit1031: …
…/SpectrumLinuxTests.cs(277,26): warning xUnit1031: …
Passed!  - Failed:     0, Passed:  4425, Skipped:     0, Total:  4425, Duration: 3 m 1 s - PhoneBox.Agent.Tests.dll (net10.0)
(exit 0)

$ cd tools/ui-tests && npx playwright test projects.spec.js studio.spec.js studio-ledger.spec.js syntax-level.spec.js i18n-coverage.spec.js --reporter=line
  72 passed (3.0m)
(exit 0)
```

**Gaps:**
- **Full Playwright suite (133 spec files) not completed.** The first attempt (`timeout 590 npx playwright test`) was
  killed by that timeout at about 10 min with no summary. It left an orphaned `serve.py` on `:8781`, which was
  identified by its start time (09:19:07, same as the run, PPID 1) and stopped before the focused run. CI's `ui` job
  remains the reference for the full suite.
- **Android** (`./gradlew lintDebug assembleDebug testDebugUnitTest`), `tools/test-agent-stream.py` and
  `tools/test-bridge-checks.py` weren't run. Availability of the Android SDK on this machine wasn't checked.
- **Windows-only code** (`net10.0-windows` TFM) isn't built on Linux.
- **The agent Release build** wasn't run separately. `dotnet test` built the agent in Debug for `net10.0` with no agent
  warnings shown (the 4 warnings are all in the test project).
- No physical phone, installer or live project service was exercised.

**Sign-off condition:** a green full Playwright run (locally in the background, or CI on the next push), plus a green
Android Gradle run, both recorded as a new dated validation file.
