Last Completed: M2.3 (verified, pending commit)
Active Files: src/server/auth/otp.service.ts, src/app/api/auth/{otp/request,otp/verify,pin/verify,logout}/route.ts, tests/unit/auth-otp.test.ts, .context/{MILESTONES,CURRENT_STATE}.md
Next Step: M2.4 (per .context/MILESTONES.md; middleware.ts, /api/me, /api/catalog are deferred there)
Rejected Approaches: TypeScript 6.x (TS2882 on CSS imports); esbuild JSX in Vitest 5; [inbucket] in supabase/config.toml; APP_ENV/MAINTENANCE_MODE in wrangler vars
Blockers: None. TURNSTILE_SECRET_KEY is read by otp.service.ts but missing from .env.example (add it). Failed OTP sends are marked otp_hash='SEND_FAILED' + consumed_at (excluded from 3/15m quota, counted in 6/15m ceiling).
