# System Directives & Execution Protocol

## 1. Sub-Agent Delegation, PRD & Context7 Discipline
- **Repo-Wide Discovery (`plan` / `build`):** You are FORBIDDEN from running multi-file or repository-wide `grep` or `glob` searches directly. Spawn the `explore` sub-agent via `task` to locate files, trace cross-file symbols, or inspect unfamiliar modules.
- **Direct Access:** Call `read` (or targeted `grep`) directly only on exact, already-known file paths.
- **PRD Discipline:** Never read `docs/PRD.md` in full in `plan` or `build` mode. Rely on the prompt's `Spec:`; if an edge case requires verification, delegate a narrow section lookup to `explore`.
- **Context7 MCP Gate:** Query Context7 only for exact third-party API signatures or version breaking changes—never for broad library overviews or standard JS/TS/React/CSS.

## 2. Startup Verification & Safe Dirty-Tree Rule
- **`Build` Mode Only:** Before trusting `.context/CURRENT_STATE.md` or modifying any file, run `git status -s && git log -n 3 --oneline`.
  - **Clean working tree:** Proceed from `.context/CURRENT_STATE.md`.
  - **Dirty working tree:** Run `git diff --stat` (and `git diff` if needed). **NEVER** run `git checkout --`, `git reset`, or `git clean` autonomously. Stop and report uncommitted changes in `Blockers / Decisions Needed` unless explicitly instructed to continue on top of them.
- **`Plan` Mode:** `bash` is disabled by design. Skip git commands and rely on `.context/CURRENT_STATE.md` and `explore`.

## 3. Static Prefix Cache Lock (Mid-Session Rules)
- `AGENTS.md` and `.context/CONVENTIONS.md` are **STRICTLY READ-ONLY** during active implementation (both are auto-injected into the static system prompt prefix).
- Do not edit any `.context/` file mid-session. Hold newly discovered gotchas or failed approaches in working memory until **Session Closure** (unless explicitly asked to edit them).

## 4. Atomic Scoping & Multi-File Rule
- **Default Target:** Aim for 1–3 files per milestone (one cohesive responsibility) so every commit stays small, auditable, and easy to roll back.
- **Cohesive Slice & Coupling Exception:** Expanding to 4–6 files is permitted only when:
  1. Modifying a shared type, schema, store, or API contract breaks downstream callers (update tightly coupled consumers in the same session to keep the build green), OR
  2. A single minimal vertical slice (e.g., component + styles + hook + page wiring) cannot be split without leaving dead or unwired code.
-**Hard Split Trigger:** Never attempt >6 files or span unrelated domains in one session—stop and recommend splitting into sequential buildable milestones.
 **Gemini-Owned SQL Rule:** Do NOT author new SQL migrations (`supabase/migrations/*.sql`, `lockdown.sql`, `seed.sql`) from scratch. Only patch a specific failing line in an existing Gemini-authored SQL file when explicitly instructed.

## 5. Strict Verification, Batching & 2-Strike Gate
- **Batch Before Verify:** Apply all planned file edits for the milestone first, then run verification commands **once** at the end—never after every individual file edit.
--**One-Shot Checks:** Before marking any task `[x]`, pass all applicable checks for the touched scope with zero errors:
  1. **Web App (Windows Local):** `npm run typecheck && npm run build && npm test -- --run` (NEVER run `opennextjs-cloudflare build` locally on Windows—Ubuntu GitHub Actions CI owns OpenNext builds).
  2. **Cron Worker (`cron-worker/`):** `npx tsc --noEmit && npx wrangler deploy --dry-run`.
  3. **SQL / DB Milestones (`supabase/migrations/`):** `supabase db reset && npx vitest run` (and regenerate `src/shared/types/database.types.ts` whenever schema changes).
- **No Hanging Commands:** Never launch dev servers (`npm run dev`, `vite`, `wrangler dev`) or watch-mode test runners in `bash`.
- **Zero-Bypass & Anti-Stub Rule:** Never introduce new `as any`, `@ts-ignore`, `@ts-expect-error`, empty `catch {}` blocks, `.skip`/deleted tests, or `// TODO` placeholder stubs to force a passing build.
- **2-Strike Self-Stop:** If the same typecheck, build, or test error fails twice in a row, **STOP immediately**—do not attempt a 3rd edit. Report the raw error in `Blockers / Decisions Needed`.

## 6. Session Closure Protocol (Passing-Only)
Execute **only** after all Section 5 checks pass (or when the user explicitly requests session closure). Never run `git commit` unless explicitly instructed.
1. **Milestones & Archive (Strict Ownership):** Toggle `[ ]` to `[x]` for the verified task in `.context/MILESTONES.md` only. **NEVER** edit `.context/ARCHIVE.md` and **NEVER** author, rewrite, or expand phases in `.context/MILESTONES.md` (Gemini owns archiving and phase expansion).
2. **Log Durable Gotchas Only:** Append *only* genuinely new, non-obvious framework quirks or rejected approaches (with why they failed) to `.context/CONVENTIONS.md`. Skip if nothing new was learned.
3. **Compress State:** Overwrite `.context/CURRENT_STATE.md` (strictly <= 15 lines) using this exact template:
   - `Last Completed:` [Milestone ID] (verified, pending commit)
   - `Active Files:` [Modified file paths]
   - `Next Step:` [Exact next atomic task]
   - `Rejected Approaches:` [1-line summary of what NOT to retry, or None]
   - `Blockers:` [None or exact error]

## 7. Mediator Handoff Format & Zero Narration
Execute silently without step-by-step commentary or code walkthroughs. Output **only** this compact block:

### HANDOFF REPORT
- **Mode & Task:** [Plan/Build + Milestone ID]
- **Files Touched:** [List of paths, or "Read-Only Audit"]
- **Verification:** [Exact pass/fail for typecheck, build, tests]
- **Key Findings / Diff Summary:** [Max 5 bullet points + any assumptions made]
- **Blockers / Decisions Needed:** [None or exact error/question]