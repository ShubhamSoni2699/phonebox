# Skill: fix a bug

1. **Reproduce before touching code.** Pick the cheapest faithful reproduction:
   - Agent logic: a failing xUnit test (`~/.dotnet/dotnet test agent/PhoneBox.Agent.Tests --filter "FullyQualifiedName~<Area>"`).
   - Panel/settings: `python3 tools/demo-server.py`, then <http://127.0.0.1:8790/panel/> at 780×360 (or 360×780 for
     upright), or a Playwright spec. Use `?sample=empty` / `?sample=refused` for project widgets.
   - Live agent: an isolated instance, `dotnet run --project agent/PhoneBox.Agent -f net10.0 -- --config <tmp>/config.json --port 18765`,
     with `deviceSerial` set and auto-update off. Never use the user's real config.
   - Phone-only (USB/Wi-Fi switching, WebView version): ask the user for the agent log (`AppPaths.LogPath`), the
     `/api/info` output and the WebView version. Don't guess.
   If it doesn't reproduce, say so and record what was tried. Don't "fix" by inspection alone.

2. **Isolate** the exact file, function and line. Useful first stops: `RequestGate`/`Lan` for 401/403, `ConfigStore.Normalize`
   for settings that "reset", `ProjectsHub`/`ProjectClient` for `unreadable`/`refused` project cards, `api()` and
   `AgentLink` for timeouts, `syntax-level.spec.js` for a blank panel on old phones (one bad token stops the module).

3. **Check `memory/long-term/known-issues.md`.** Is this a logged issue, or a symptom of one (e.g. ISSUE-006 fixture
   drift, ISSUE-010 time zone)?

4. **Check for contract drift.** Often the bug is a broken rule: an `innerHTML`, a missing widget gate, a key in an
   error message, a new syntax token, a missing `Normalize` clamp, a write without the version check.

5. **Fix with the smallest blast radius.** Edit the surgical spot. If it's in an upstream file, keep the diff minimal
   and note that it's a candidate for upstream. Don't refactor in the same change.

6. **Write a regression test that fails without the fix** (CONTRIBUTING). Run it red on the old code, then green on
   the new code, and say so in the report. Examples of the shape: `PushInputTests.cs` (audit F1/F2),
   `ScreenCancellationTests.cs`, `api-timeout.spec.js`.

7. **Run `evaluations/code-quality.md`**, plus the full suites for the touched layers.

8. **Update `known-issues.md`**: add `**Resolved:** YYYY-MM-DD by <agent> — <what>` under the entry, or add a new
   entry if the fix uncovered more debt.

9. **Write a `learning/lessons.md` entry**: what caused it, what the fix was, and which rule or test now prevents it.

10. **Update `memory/short-term/session.md`.**

Report: the reproduction, the root cause in one sentence, the fix, the red→green proof, and what wasn't verified.
