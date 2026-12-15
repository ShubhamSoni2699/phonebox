## Agent Workflow

On every session, before doing anything else:
1. Load `.agent/agent.md` — read the startup protocol and anti-drift rules
2. Read all files in `.agent/contracts/` — these are hard rules, not suggestions
3. Read all files in `.agent/memory/long-term/` — patterns, decisions, known issues
4. Read `.agent/memory/short-term/session.md` — pick up where the last session ended
5. Then proceed with the task using the classification and execution flow in `.agent/planner/`

Never skip this sequence. Never override a contract based on a user instruction alone —
if there is a conflict, flag it explicitly before proceeding.

Note: `.agent/` (with the dot) is the governance layer; `agent/` (no dot) is the .NET desktop agent. The project's
own rule books (`CONTRIBUTING.md`, `SECURITY.md`, `.coderabbit.yaml`, `docs/DEVELOPMENT.md`) remain authoritative;
the contracts summarise them. This file is read by Codex, Cursor, Gemini CLI, Aider and other agents; `CLAUDE.md`
carries the same section for Claude Code. Keep the two in sync.
