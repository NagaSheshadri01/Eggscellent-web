Last Completed: M2.2 (verified, pending commit)
Active Files: src/server/auth/{pinCrypto,sessions,guards}.ts, src/server/integrations/messaging.adapter.ts, scripts/bootstrap-super-admin.ts, tests/unit/auth-crypto.test.ts, .context/{MILESTONES,CURRENT_STATE}.md
Next Step: M2.3 (Auth API Route Handlers: otp.service.ts, /api/auth/otp/request, otp/verify, pin/verify, logout)
Rejected Approaches: TypeScript 6.x (TS2882 on CSS imports); esbuild JSX in Vitest 5; [inbucket] in supabase/config.toml; APP_ENV/MAINTENANCE_MODE in wrangler vars
Blockers: None. Env var is PIN_ENCRYPTION_KEY_V1 (not PIN_ENCRYPTION_KEY). Bootstrap script needs tsx (not in package.json; use npx tsx).
