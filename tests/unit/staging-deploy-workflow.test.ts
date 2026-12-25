import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import playwrightConfig from "../../playwright.config";

const root = resolve(__dirname, "../..");
const workflow = readFileSync(resolve(root, ".github/workflows/deploy-staging.yml"), "utf8");
const checklist = readFileSync(resolve(root, "docs/STAGING_CHECKLIST.md"), "utf8");

function idx(text: string, needle: string): number {
  const i = text.indexOf(needle);
  expect(i, `missing: ${needle}`).toBeGreaterThanOrEqual(0);
  return i;
}

describe("deploy-staging workflow contract", () => {
  it("is least-privilege, staging-scoped and manually dispatchable", () => {
    expect(workflow).toMatch(/^permissions:\s*\n\s+contents: read/m);
    expect(workflow).toContain("environment: staging");
    expect(workflow).toContain("workflow_dispatch:");
    expect(workflow).toContain("run_e2e:");
    expect(workflow).toContain("group: deploy-staging");
    expect(workflow).toContain("cancel-in-progress: false");
  });

  it("orders push -> lockdown -> permission gate -> deploy-workers", () => {
    const push = idx(workflow, "supabase db push");
    const lockdown = idx(workflow, "supabase/migrations/lockdown.sql");
    const gate = idx(workflow, "tests/db/suite1-lockdown.test.ts");
    const deploy = idx(workflow, "deploy-workers:");
    expect(push).toBeLessThan(lockdown);
    expect(lockdown).toBeLessThan(gate);
    expect(gate).toBeLessThan(deploy);
    expect(workflow).toContain("needs: [db-migrate-and-lockdown]");
  });

  it("deploys the cron worker before the web worker", () => {
    expect(idx(workflow, "wrangler deploy")).toBeLessThan(idx(workflow, "opennextjs-cloudflare deploy"));
  });

  it("deploys the cron worker from its own directory after the root security gate", () => {
    expect(workflow).not.toContain("npm --prefix cron-worker exec wrangler");
    expect(workflow).toMatch(/working-directory: cron-worker\s*\n\s+run: npx wrangler deploy/);
    expect(idx(workflow, "npm run test:security")).toBeLessThan(idx(workflow, "npx wrangler deploy"));
    expect(idx(workflow, "npm run typecheck")).toBeLessThan(idx(workflow, "npx wrangler deploy"));
    expect(workflow).toMatch(/^defaults:\s*\n\s+run:\s*\n\s+shell: bash/m);
  });

  it("requires the IPv4 Session Pooler on port 5432 for the staging DB URL", () => {
    const check = idx(workflow, "pooler\\.supabase\\.com:5432");
    expect(check).toBeLessThan(idx(workflow, "supabase db push"));
    expect(workflow).toContain("SUPABASE_STAGING_DB_URL");
  });

  it("never references forbidden secrets", () => {
    expect(workflow).not.toContain("AGE_PRIVATE_KEY");
    expect(workflow).not.toContain("NEXT_PUBLIC_SUPABASE_");
  });
});

describe("staging checklist", () => {
  it("documents the required operational items", () => {
    for (const term of [
      "keep_vars",
      "lockdown.sql",
      "bootstrap-super-admin.ts",
      "wrangler rollback",
      "PIN_ENCRYPTION_KEY_V1",
    ]) {
      expect(checklist).toContain(term);
    }
    expect(checklist.split("\n").length).toBeLessThanOrEqual(120);
    expect(checklist).not.toContain("npm --prefix cron-worker exec wrangler");
    expect(checklist).toContain("pooler.supabase.com");
    expect(checklist).toContain("cron-worker/wrangler.jsonc");
  });
});

describe("playwright config", () => {
  it("configures desktop and 375px mobile projects", () => {
    expect(playwrightConfig.testDir).toMatch(/tests\/e2e$/);
    const projects = playwrightConfig.projects ?? [];
    const desktop = projects.find((p) => p.name === "desktop-chromium");
    const mobile = projects.find((p) => p.name === "mobile-375");
    expect(desktop?.use?.viewport).toEqual({ width: 1280, height: 800 });
    expect(mobile?.use?.viewport).toEqual({ width: 375, height: 812 });
  });
});

describe("Suite 5 Playwright E2E static hygiene", () => {
  const e2eFiles = ["helpers.ts", "storefront-commerce.spec.ts", "delivery-and-admin.spec.ts"].map((name) => ({
    name,
    text: readFileSync(resolve(root, "tests/e2e", name), "utf8"),
  }));
  const all = e2eFiles.map((f) => f.text).join("\n");

  it("contains no skips, onlys or type-safety bypasses", () => {
    for (const { name, text } of e2eFiles) {
      expect(text, name).not.toMatch(/\.(skip|only)\s*\(/);
      expect(text, name).not.toMatch(/\bas any\b/);
      expect(text, name).not.toContain("@ts-ignore");
      expect(text, name).not.toContain("@ts-expect-error");
    }
  });

  it("covers the PRD-184 critical markers", () => {
    for (const marker of [
      "emulateMedia({ media: 'print' })",
      "page.route('**/*openfreemap*'",
      'capture="environment"',
      "createMinimalValidJpegBuffer",
      "STAFF_PIN_REVEALED",
      "14",
      "Pending morning add-ons",
      "One-Time item price",
      "Subscription Delivery Fee",
    ]) {
      expect(all, marker).toContain(marker);
    }
    for (const job of [
      "MORNING_CUTOFF",
      "PG_EXPIRY",
      "POD_CLEANUP",
      "WHATSAPP_OUTBOX",
      "SHIFT_SHEET_EXPORT",
      "DB_HYGIENE_CLEANUP",
      "CAMPAIGN_DISPATCHER",
    ]) {
      expect(all, job).toContain(job);
    }
  });
});
