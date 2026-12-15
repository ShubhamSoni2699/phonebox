# Improvements

> Append-only. Add an entry when a meaningfully better approach is found, even if the old one wasn't wrong. Newest
> at the bottom. Format:
>
> ```
> ## YYYY-MM-DD — <short title>
> **Agent:** <which agent>
> **Old approach:** …
> **New approach:** … and why (speed, clarity, safety, maintainability)
> **Evidence:** link to the task, commit or file where this was shown
> **Pattern updated:** yes/no (if yes, the patterns.md entry)
> ```

No entries yet. The `.agent/` layer was created on 2026-12-04, and no approach has been replaced since.

## 2026-12-04 — P9 names the second way upstream calls the agent
**Agent:** Claude Opus 5.5 (Claude Code)
**Old approach:** P9 said to call the agent through `api()` "always, from any widget".
**New approach:** reads go through `api()`; a control POST whose refusal the widget shows calls
`fetch(API + path, { method: 'POST', cache: 'no-store', headers: PANEL_HEADERS })` itself, as upstream's `pc.js` does
for the Home Assistant toggle, Docker and apps, because `api()` throws the body's `error` away and the user would only
see "HTTP 403". Both reach the agent the same way: `/agent/api` with the panel's headers, intercepted by `AgentLink`.
**Evidence:** commit `474f580` (`proj-ha.js` volume slider), `3b09b7b` (play key); grep of `fetch(\`${API}` in `www/`.
**Pattern updated:** yes, P9 in `memory/long-term/patterns.md`
