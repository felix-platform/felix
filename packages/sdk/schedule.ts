import { register, type Workflow } from "./workflow.js";
import { DBOS } from "@dbos-inc/dbos-sdk";

export function defineSchedule(options: {
  name: string;
  cron: string;
  timezone: string;
  workflow: Workflow<[Date], void>;
  replaces?: string[];
}) {
  return async function registerSchedule() {
    if (options.replaces?.includes(options.name))
      throw Error("A schedule cannot replace itself");
    await DBOS.applySchedules([
      {
        scheduleName: options.name,
        workflowFn: options.workflow[register](),
        schedule: options.cron,
        cronTimezone: options.timezone,
        context: null,
        queueName: options.workflow.queueName,
      },
    ]);
    if (options.replaces?.length) {
      for (const entry of await DBOS.listSchedules())
        if (options.replaces.includes(entry.scheduleName))
          await DBOS.deleteSchedule(entry.scheduleName);
    }
  };
}
