import { WorkerEntrypoint } from "cloudflare:workers";
import type { CronEnv, CronJobKey, CronRunResult } from "./jobs";
import { executeSingleJob, runScheduledTick } from "./scheduler";

export type { CronEnv, CronJobKey, CronRunResult } from "./jobs";

export class CronWorkerEntrypoint extends WorkerEntrypoint<CronEnv> {
  async runJob(jobKey: CronJobKey, options?: { targetDeliveryDate?: string }): Promise<CronRunResult> {
    return executeSingleJob(this.env, jobKey, options);
  }
}

export default {
  async scheduled(_controller: ScheduledController, env: CronEnv, _ctx: ExecutionContext): Promise<void> {
    await runScheduledTick(env);
  },
};
