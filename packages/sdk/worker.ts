import { register, isWorkflow, workflowContext } from "./workflow.js";
import { DBOS } from "@dbos-inc/dbos-sdk";
import { findModuleFiles } from "./moduleDiscovery.js";
import type { AuthTables } from "./databaseAuth.js";
import { createWorkerDb } from "./workerDb.js";
export type WorkerConfig = {
  name: string;
  workflows: string[];
  schedules?: string[];
};

export async function startWorker(
  config: WorkerConfig,
  cwd: string,
  connectionString: string,
  tables: AuthTables,
  role: string,
) {
  const queues = new Set<string>();

  const schedules: Array<() => Promise<void>> = [];
  if (!config.workflows.length) throw Error("Worker workflows are required");
  DBOS.setConfig({ name: config.name, systemDatabaseUrl: connectionString });
  const db = createWorkerDb(connectionString, tables, role);
  const ctx = workflowContext(db);
  function add(value: unknown) {
    if (!isWorkflow(value)) return;
    value[register](ctx);
    queues.add(value.queue);
  }
  async function shutdown() {
    try {
      await DBOS.shutdown();
    } finally {
      await db.close();
    }
  }
  try {
    for (const file of await findModuleFiles(config.workflows, cwd)) {
      for (const value of Object.values(await import(file))) add(value);
    }
    for (const file of await findModuleFiles(config.schedules ?? [], cwd)) {
      const { default: schedule } = await import(file);
      if (
        !isWorkflow(schedule?.workflow) ||
        typeof schedule.apply !== "function"
      )
        throw Error("Missing default defineSchedule in " + file);
      add(schedule.workflow);
      schedules.push(() => schedule.apply(ctx));
    }
    await DBOS.launch();
    for (const name of queues) await DBOS.registerQueue(name);
    for (const apply of schedules) await apply();
  } catch (error) {
    await shutdown();
    throw error;
  }
  function stop() {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
    void shutdown().catch((error) => {
      console.error(error);
      process.exitCode = 1;
    });
  }
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  DBOS.logger.info(config.name + " ready");
}
