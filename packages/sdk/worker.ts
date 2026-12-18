import { register } from "./workflow.js";
import { DBOS } from "@dbos-inc/dbos-sdk";
import { findModuleFiles } from "./moduleDiscovery.js";
export type WorkerConfig = {
  name: string;
  workflows: string[];
  schedules?: string[];
};

export async function startWorker(
  config: WorkerConfig,
  cwd: string,
  connectionString: string,
) {
  const queues = new Set<string>();
  const cleanup = new Set<() => Promise<void>>();
  const schedules: Array<() => Promise<void>> = [];
  if (!config.workflows.length) throw Error("Worker workflows are required");
  DBOS.setConfig({ name: config.name, systemDatabaseUrl: connectionString });
  async function shutdown() {
    try {
      await DBOS.shutdown();
    } finally {
      await Promise.all([...cleanup].map((close) => close()));
    }
  }
  try {
    for (const file of await findModuleFiles(config.workflows, cwd)) {
      const module = await import(file);
      const { queueName, onWorkerShutdown } = module;
      for (const exported of Object.values(module)) {
        if (
          typeof exported !== "function" ||
          !(register in exported) ||
          typeof exported[register] !== "function"
        )
          continue;
        exported[register]();
        if ("queueName" in exported && typeof exported.queueName === "string")
          queues.add(exported.queueName);
      }
      if (queueName) queues.add(queueName);
      if (onWorkerShutdown) cleanup.add(onWorkerShutdown);
    }
    for (const file of await findModuleFiles(config.schedules ?? [], cwd)) {
      const { default: schedule, registerSchedules = schedule } = await import(
        file
      );
      if (typeof registerSchedules !== "function")
        throw Error("Missing defineSchedule in " + file);
      schedules.push(registerSchedules);
    }
    await DBOS.launch();
    for (const name of queues) await DBOS.registerQueue(name);
    for (const register of schedules) await register();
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
