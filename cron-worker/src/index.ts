import { WorkerEntrypoint } from "cloudflare:workers";

export type MaintenanceMode = "OFF" | "STOREFRONT" | "FULL";

export interface CronEnv {
  APP_ENV: string;
  MAINTENANCE_MODE: MaintenanceMode;
}

export type CronJobKey = string;

export type CronRunResult =
  | { ok: false; skipped: true; reason: "MAINTENANCE_MODE_FULL" }
  | { ok: true; skipped: false; jobKey: CronJobKey; executedAt: string };

export class CronWorkerEntrypoint extends WorkerEntrypoint<CronEnv> {
  async runJob(
    jobKey: CronJobKey,
    options?: { targetDeliveryDate?: string },
  ): Promise<CronRunResult> {
    void options;
    if (this.env.MAINTENANCE_MODE === "FULL") {
      return { ok: false, skipped: true, reason: "MAINTENANCE_MODE_FULL" };
    }
    return {
      ok: true,
      skipped: false,
      jobKey,
      executedAt: new Date().toISOString(),
    };
  }
}

export default {
  async scheduled(
    _controller: ScheduledController,
    env: CronEnv,
    _ctx: ExecutionContext,
  ): Promise<void> {
    if (env.MAINTENANCE_MODE === "FULL") {
      return;
    }
  },
};
