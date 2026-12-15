# Execution flow

Every task follows this loop. Steps can be short, but none is skipped. Write "n/a: <reason>" when a step doesn't apply.

```
1. LOAD     → agent.md, contracts/*, memory/long-term/*, memory/short-term/session.md, config/agent.json
2. CLASSIFY → planner/task-classifier.md (all matching rows apply; security rows add checks)
3. PLAN     → if the change is likely > 30 lines (config/agent.json plan_before_execute_threshold_lines),
              or touches a protected file, write the plan before any code
4. EXECUTE  → follow the skill file and the tools/new-*.md recipe step by step
5. EVALUATE → evaluations/code-quality.md, every line checked or marked n/a with a reason
6. EVIDENCE → if config/agent.json require_evidence_for matched: evidence/decisions/ and/or evidence/validations/
7. LEARN    → if a mistake was corrected or an approach changed: learning/lessons.md or improvements.md
8. MEMORY   → memory/short-term/session.md (new entry on top) before closing; long-term files if triggered
```

## Step details specific to PhoneBox

**1. LOAD:** also run `git status --short` and `git branch --show-current`. This fork often has several feature
branches (`studio-ledger`, `projects-studio`), so confirm you're on the one the user means. If `session.md` says a
test was red when the last session stopped, start there.

**2. CLASSIFY:** write down the matched rows in one line, e.g. "widget + project source + privacy (new host)".

**3. PLAN:** a plan names:
- the listener(s) that can reach any new route (local / USB / Wi-Fi), with the `Lan.AllowedOverLan` decision;
- what reaches the phone (`ToPublic()` or a route's JSON) and what stays on the computer;
- the files touched, split into new files and upstream files edited (keep upstream edits small, ADR-0010);
- the tests to add (tier, file, and the regression it locks in);
- the commands that will prove it, from `contracts/testing.md` §4.

For a security-critical row, show the plan to the user before coding.

**4. EXECUTE:** keep each step runnable. After the C# changes, run the focused
`~/.dotnet/dotnet test agent/PhoneBox.Agent.Tests --filter "FullyQualifiedName~<Area>"` before moving on to the panel.

**5. EVALUATE:** the full suite for the layers touched (definition of done in `config/workflow.md` §4). Report real
numbers (e.g. "4,431 passed, 0 skipped"). If a suite couldn't run (no Android SDK, no device), say so.

**6. EVIDENCE:** one file per decision or validation, named `YYYY-MM-DD-<kebab-topic>.md`. If one already exists for
today and topic, add `-2`. Never edit an old one.

**7. LEARN:** if a contract here turned out wrong, fix the contract in the same change, and give the lesson a
**Follow-up:** line naming the file.

**8. MEMORY:** if the session ends mid-task, use `config/workflow.md` §5. Update `known-issues.md` when an issue is
found or resolved.
