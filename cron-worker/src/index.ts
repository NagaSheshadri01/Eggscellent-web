import { WorkerEntrypoint } from "cloudflare:workers";
import { createCronSupabaseClient, sanitizeError, type CronEnv, type CronJobKey, type CronRunResult } from "./jobs";
import { executeSingleJob, runScheduledTick } from "./scheduler";
import { checkDailyCapacityAndOtpAlerts, createCronAlertHandler, sendCronSentryEvent } from "./sentry";

export type { CronEnv, CronJobKey, CronRunResult } from "./jobs";

export class CronWorkerEntrypoint extends WorkerEntrypoint<CronEnv> {
  async runJob(jobKey: CronJobKey, options?: { targetDeliveryDate?: string }): Promise<CronRunResult> {
    const onAlert = createCronAlertHandler(this.env);
    try {
      return await executeSingleJob(this.env, jobKey, options, { onAlert });
    } catch (err) {
      await sendCronSentryEvent(this.env, {
        level: "error",
        message: `cron runJob crashed: ${sanitizeError(err)}`,
        tags: { job_key: jobKey },
      });
      return { ok: false, skipped: false, jobKey, executedAt: new Date().toISOString(), error: sanitizeError(err) };
    }
  }
}

export default {
  async scheduled(_controller: ScheduledController, env: CronEnv, ctx: ExecutionContext): Promise<void> {
    const onAlert = createCronAlertHandler(env);
    let summary;
    try {
      summary = await runScheduledTick(env, { onAlert });
    } catch (err) {
      ctx.waitUntil(
        sendCronSentryEvent(env, { level: "error", message: `cron scheduled tick crashed: ${sanitizeError(err)}` }),
      );
      throw err;
    }
    const ranDaily = summary.executedJobs.some((k) => k === "DB_HYGIENE_CLEANUP" || k === "POD_CLEANUP");
    if (ranDaily && env.MAINTENANCE_MODE !== "FULL") {
      try {
        await checkDailyCapacityAndOtpAlerts(createCronSupabaseClient(env), env, onAlert);
      } catch (err) {
        console.error("cron capacity check failed", sanitizeError(err));
      }
    }
  },
};
