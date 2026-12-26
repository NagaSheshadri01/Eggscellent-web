Last Completed: M5.12 — Phase 5 Read-Only Audit & P1 Remediation (M5.1–M5.12 verified, 31 RPCs; test:security 1165/1165, full suite 2275/2275 across 50 files, `playwright test --list` 36 tests / staging-smoke 10 tests) (verified, pending commit)
Active Files: .github/workflows/deploy-staging.yml, docs/STAGING_CHECKLIST.md, tests/unit/staging-deploy-workflow.test.ts, .context/CONVENTIONS.md, .context/MILESTONES.md, .context/CURRENT_STATE.md
Next Step: Playbook G Phase 5 Archival & Phase 6 Live Cutover expansion
Rejected Approaches: Never enable ENABLE_MOCK_OTP or bypass Turnstile on Staging for E2E; never `npm --prefix cron-worker exec wrangler`; never `.upsert()` for bulk address serviceability
Blockers: None (root `npm audit` reports 4 moderate, 0 high)
