## Decision: Add a `.agent/` governance layer and root instruction files
**Date:** 2026-12-04
**Agent:** Claude Opus 5.5 (Claude Code)
**Trigger:** The user pasted the "`.agent/` Governance Workflow — Universal AI Agent Prompt" and asked for it to be
implemented in this repository.
**Options considered:**
  1. **`.agent/` folder (markdown + JSON) loaded via `CLAUDE.md` and `AGENTS.md`.** Pros: one tool-neutral source.
     Claude Code reads `CLAUDE.md`. Codex, Cursor and others read `AGENTS.md`. Version-controlled with the code.
     Cons: contracts can drift from `CONTRIBUTING.md`/`.coderabbit.yaml`. `.agent/` is one character away from the
     product folder `agent/`.
  2. **Per-tool files only** (`.cursor/rules`, `.aider.conf.yml`, Claude hooks). Pros: native to each tool.
     Cons: N copies of the same rules, guaranteed drift, and `.claude/` is gitignored here.
  3. **Extend `CONTRIBUTING.md` instead.** Pros: no new folder. Cons: an upstream file (merge conflicts, ISSUE-002),
     written for human contributors, with no memory or evidence trail.
**Decision made:** Option 1. The root files `CLAUDE.md` and `AGENTS.md` each carry the same short "Agent Workflow"
section, pointing to `.agent/`.
**Rationale:** Matches the requested structure, works across the agents the owner uses, and keeps fork-only files out of
upstream files (ADR-0010). The `agent/` vs `.agent/` clash is handled explicitly in `agent.md` §0.
**Risks accepted:** Contract drift from the rule books (mitigated: rule books win, and a drift gets a lessons entry).
New root files may conflict if upstream ever adds its own `CLAUDE.md`/`AGENTS.md`.
**Reversibility:** easy. Delete `.agent/`, `CLAUDE.md` and `AGENTS.md`. No code or build depends on them.
**Linked contracts updated:** all files under `.agent/contracts/` created. ADR-0011 added to
`memory/long-term/architecture-decisions.md`.
