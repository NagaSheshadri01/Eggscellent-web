import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import playwrightConfig from "../../playwright.config";
import { createMinimalValidJpegBuffer, createMinimalValidWebpBuffer } from "../e2e/helpers";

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

  it("runs Staging E2E strictly as the unauthenticated staging-smoke subset", () => {
    const e2eJob = workflow.slice(idx(workflow, "e2e-staging:"));
    expect(e2eJob).toMatch(/env:\s*\n(?:\s+.*\n)*?\s+E2E_MODE: staging-smoke\s*\n/);
    expect(e2eJob).toContain("E2E_BASE_URL: ${{ vars.STAGING_BASE_URL }}");
    expect(idx(e2eJob, "E2E_MODE: staging-smoke")).toBeLessThan(idx(e2eJob, "steps:"));
    expect(workflow).not.toContain("ENABLE_MOCK_OTP");
    expect(workflow).toContain("playwright-report/");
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
    expect(checklist.split("\n").length).toBeLessThanOrEqual(145);
    expect(checklist).not.toContain("npm --prefix cron-worker exec wrangler");
    expect(checklist).toContain("pooler.supabase.com");
    expect(checklist).toContain("cron-worker/wrangler.jsonc");
    expect(checklist).toContain("cd cron-worker");
  });

  it("documents staging-smoke vs local full Suite 5 execution modes", () => {
    expect(checklist).toContain("Playwright E2E Execution Modes (PRD-184)");
    expect(checklist).toContain("E2E_MODE=staging-smoke");
    expect(checklist).toContain("E2E_START_SERVER=1 npm run test:e2e");
    expect(checklist).toContain("test-results/.auth/");
    expect(checklist).toMatch(/Journey 11[^\n]*deletion/);
    expect(checklist).toContain("ONLY against disposable local/dev data");
    expect(checklist).toMatch(/`ENABLE_MOCK_OTP` stays unset/);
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

  it("wires role storageState globalSetup and staging-smoke grep gating", () => {
    const configText = readFileSync(resolve(root, "playwright.config.ts"), "utf8");
    expect(playwrightConfig.globalSetup).toBeTruthy();
    expect(configText).toContain("globalSetup: './tests/e2e/global-setup.ts'");
    expect(configText).toContain("process.env.E2E_MODE === 'staging-smoke'");
    expect(configText).toContain("grep: /@staging-smoke/");
    expect(configText).toContain("process.env.E2E_START_SERVER === '1'");
  });
});

describe("Suite 5 Playwright E2E static hygiene", () => {
  const e2eFiles = [
    "global-setup.ts",
    "helpers.ts",
    "storefront-commerce.spec.ts",
    "delivery-and-admin.spec.ts",
  ].map((name) => ({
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
      expect(text, name).not.toContain("/api/admin/users");
    }
  });

  it("logs in once per role in globalSetup and skips OTP for staging smoke", () => {
    const setup = e2eFiles.find((f) => f.name === "global-setup.ts")?.text ?? "";
    expect(setup).toContain("chromium.launch()");
    expect(setup).toContain("E2E_SKIP_AUTH_SETUP");
    expect(setup).toContain('{ cookies: [], origins: [] }');
    expect(setup).toContain("storageState({ path })");
    expect(setup).toContain("recursive: true");
    for (const spec of ["storefront-commerce.spec.ts", "delivery-and-admin.spec.ts"]) {
      const text = e2eFiles.find((f) => f.name === spec)?.text ?? "";
      expect(text, spec).not.toMatch(/loginCustomerViaDevOtp\(|loginStaffWithPin\(/);
      expect(text, spec).toContain("@staging-smoke");
    }
  });

  it("covers the PRD-184 critical markers", () => {
    for (const marker of [
      "emulateMedia({ media: 'print' })",
      "page.route(/openfreemap\\.org/i",
      "/api/checkout/one-time",
      "/api/admin/staff",
      "@staging-smoke",
      "E2E_AUTH_STATES",
      "attachConsoleErrorCollector",
      "assertTouchTargetsMin44px",
      "shift-sheet",
      "EG/",
      "toBeDisabled()",
      "exact: true",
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

describe("Suite 5 decodable binary fixtures", () => {
  const hasMarker = (buf: Buffer, marker: number) => buf.includes(Buffer.from([0xff, marker]));

  it("JPEG is a complete baseline JFIF stream", () => {
    const jpeg = createMinimalValidJpegBuffer();
    expect([...jpeg.subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff]);
    expect([...jpeg.subarray(-2)]).toEqual([0xff, 0xd9]);
    expect(jpeg.subarray(6, 11).toString("latin1")).toBe("JFIF\0");
    for (const marker of [0xdb, 0xc0, 0xc4, 0xda]) expect(hasMarker(jpeg, marker), marker.toString(16)).toBe(true);
    expect(jpeg.indexOf(Buffer.from([0xff, 0xc4]))).toBeLessThan(jpeg.indexOf(Buffer.from([0xff, 0xda])));
  });

  it("WebP is a small lossless VP8L RIFF container", () => {
    const webp = createMinimalValidWebpBuffer();
    expect(webp.subarray(0, 4).toString("ascii")).toBe("RIFF");
    expect(webp.subarray(8, 12).toString("ascii")).toBe("WEBP");
    expect(webp.subarray(12, 16).toString("ascii")).toBe("VP8L");
    expect(webp.readUInt32LE(4)).toBe(webp.length - 8);
    expect(webp[20]).toBe(0x2f);
    expect(webp.length).toBeLessThanOrEqual(150 * 1024);
  });
});
