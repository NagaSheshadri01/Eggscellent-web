import { execSync } from "node:child_process";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { Pool, type PoolClient } from "pg";

export type TestRole = "anon" | "authenticated" | "service_role";

const DEFAULT_DB_URL = "postgresql://postgres:postgres@127.0.0.1:54322/postgres";

let cachedStatus: Record<string, string> | null = null;

/** Parses `npx supabase status -o env` once per process. */
function supabaseStatus(): Record<string, string> {
  if (cachedStatus) return cachedStatus;
  const parsed: Record<string, string> = {};
  try {
    const out = execSync("npx supabase status -o env", {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    for (const line of out.split(/\r?\n/)) {
      const m = /^([A-Z0-9_]+)="?(.*?)"?$/.exec(line.trim());
      if (m && m[1]) parsed[m[1]] = m[2] ?? "";
    }
  } catch {
    // Supabase CLI unavailable; callers fall back to env vars / defaults.
  }
  cachedStatus = parsed;
  return parsed;
}

function resolve(envName: string, statusKey: string): string | undefined {
  return process.env[envName] || supabaseStatus()[statusKey] || undefined;
}

export function getDatabaseUrl(): string {
  return (
    process.env.TEST_DATABASE_URL ||
    supabaseStatus().DB_URL ||
    DEFAULT_DB_URL
  );
}

function require_(value: string | undefined, name: string): string {
  if (!value) throw new Error(`Unable to resolve ${name} (set env var or run supabase start)`);
  return value;
}

export function getApiUrl(): string {
  return require_(resolve("API_URL", "API_URL"), "API_URL");
}
export function getAnonKey(): string {
  return require_(resolve("ANON_KEY", "ANON_KEY"), "ANON_KEY");
}
export function getServiceRoleKey(): string {
  return require_(resolve("SERVICE_ROLE_KEY", "SERVICE_ROLE_KEY"), "SERVICE_ROLE_KEY");
}

export function createPgPool(max = 4): Pool {
  return new Pool({ connectionString: getDatabaseUrl(), max, idleTimeoutMillis: 0 });
}

/** BEGIN; SET LOCAL ROLE service_role; fn(client); COMMIT (ROLLBACK on error). */
export async function withServiceRoleCommit<T>(
  pool: Pool,
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL ROLE service_role");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

const clientOptions = { auth: { persistSession: false, autoRefreshToken: false } } as const;

export function createServiceSupabaseClient(): SupabaseClient {
  return createClient(getApiUrl(), getServiceRoleKey(), clientOptions);
}

export function createAnonSupabaseClient(): SupabaseClient {
  return createClient(getApiUrl(), getAnonKey(), clientOptions);
}

/** BEGIN; SET LOCAL ROLE <role>; fn(client); always ROLLBACK. */
export async function withRoleTransaction<T>(
  pool: Pool,
  role: TestRole,
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(`SET LOCAL ROLE ${role}`);
    return await fn(client);
  } finally {
    try {
      await client.query("ROLLBACK");
    } finally {
      client.release();
    }
  }
}
