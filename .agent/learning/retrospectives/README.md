# Retrospectives

Write one `YYYY-MM-DD-<topic>.md` at the end of a significant feature, release, or upstream merge, not after every
session. Use this structure:

```
## Retrospective: <feature or sprint name>
**Date range:** YYYY-MM-DD to YYYY-MM-DD
**Agent(s):** <which agents participated>

### What went well
### What went poorly
### Decisions made mid-flight that deviated from contracts
### Contract or pattern updates triggered by this work
### Open items carried forward   (link known-issues.md entries)
```

## Due

- **Projects + Studio (2026-12-01 → 2026-12-03)**, commits `ad4442a` … `32515d9`. This is the fork's first milestone,
  and it was finished before `.agent/` existed. Nobody has written a retrospective yet. It should come from whoever
  (agent or owner) did the work and can say what went well or poorly. Don't reconstruct it from commit titles alone.
  Git shows one follow-up fix (`dfbd440` "Projects: fix dashboard layout and data handling" after `a7f2402`
  "complete project dashboards and settings"), which is worth explaining there.
- **First upstream merge** (ISSUE-002), when it happens.
