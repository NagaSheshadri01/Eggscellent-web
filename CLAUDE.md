@AGENTS.md
@.context/CONVENTIONS.md

## Claude Code CLI Mapping
- **Discovery Subagent:** Treat `explore` / `task` delegation in `AGENTS.md` as Claude Code's built-in read-only `Explore` subagent.
- **Read-Only Audits & Diagnosis:** Follow `Plan` mode restrictions whenever the user switches to Plan mode (`Shift+Tab`) or asks for a read-only audit—do not edit files or run mutating commands.
- **Session Hygiene:** Never store architectural rules or milestone progress in Claude auto-memory (`MEMORY.md`); `.context/CONVENTIONS.md`, `.context/MILESTONES.md`, and `.context/CURRENT_STATE.md` are the sole project state files.