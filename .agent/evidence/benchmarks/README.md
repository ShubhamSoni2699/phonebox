# Benchmarks

Write `YYYY-MM-DD-<test>.md` when a measurement informs a decision: request latency (`GET /api/latency` on a local
agent), panel render time on an old WebView, project call volume against a rate limit, agent memory over a day, test
suite duration before/after a change. Use the format in the governance prompt (what was measured, methodology, a
results table with before/after/delta, conclusion, action taken), with the date and the agent's name.

No benchmark has been taken yet. Timing figures from the 2026-12-04 baseline run (agent test suite 3 m 01 s) are
recorded in `evidence/validations/2026-12-04-baseline-checks.md`. They were observed, not measured for a decision.

Known measurement points worth reusing:
- `RequestTimings` (`GET /api/latency`, local only): per-route request durations. Non-GET requests over `RequestTimings.SlowMs` are logged.
- Design-record budget: Track-IT stays near 600 of 5,000 API calls a day (spec, Risks). A benchmark should confirm it
  if the refresh intervals change.
