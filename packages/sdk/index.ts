export { defineQuery } from "./query.js";
export { fieldsOf, nullable } from "./fields.js";
export { agg, defineSelection } from "./selection.js";
export { defineWorkflow } from "./workflow.js";
export { defineSchedule } from "./schedule.js";
export { defineMutation } from "./mutation.js";
export { createDrizzle } from "../engine/index.js";
export { definePermissions } from "./permissions.js";
import { loadEngine, type EngineConfig } from "./loadEngine.js";
import { createDbos, migrateDbos } from "./dbos.js";
import type { WorkerConfig } from "./worker.js";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { once } from "node:events";
import { databaseAuth, type AuthConfig } from "./databaseAuth.js";
import { createEngine, exportSchema, startServer } from "../engine/index.js";
import { drizzle } from "drizzle-orm/node-postgres";
import { loadTables, resolveAuthTables } from "./tableRegistry.js";

type Config = {
  auth: AuthConfig;
  db: {
    dialect: "postgresql";
    schema: string[];
    out: string;
    dbCredentials: { url: string };
  };
  engine: EngineConfig;
  webDir?: string;
  worker?: WorkerConfig;
  server?: { port?: number };
};

export function defineConfig(config: Config) {
  const connectionString = config.db.dbCredentials.url;
  if (!connectionString) throw Error("db.dbCredentials.url is required");
  const webDir = config.webDir ?? "../web";
  return {
    ...config.db,
    webDir,
    async migrateDbos() {
      if (!config.worker) return;
      await migrateDbos(connectionString, config.engine.role);
    },
    async authTables(cwd: string) {
      const tables = await loadTables(config.db.schema, cwd);
      return resolveAuthTables(tables, config.engine.schema, config.auth);
    },
    async run(
      command: "start" | "worker" | "export-schema",
      configPath: string,
    ) {
      const cwd = dirname(configPath);
      const tables = await loadTables(config.db.schema, cwd);
      const authTables = resolveAuthTables(
        tables,
        config.engine.schema,
        config.auth,
      );
      if (command === "worker") {
        if (!config.worker) throw Error("Missing worker configuration");
        const { startWorker } = await import("./worker.js");
        return startWorker(
          config.worker,
          cwd,
          connectionString,
          authTables,
          config.engine.role,
        );
      }
      const engineOptions = {
        ...(await loadEngine(config.engine, tables, cwd)),
        connectionString,
      };
      if (command === "export-schema") {
        const engine = createEngine(engineOptions);
        try {
          const output = pathToFileURL(resolve(cwd, webDir, "schema.graphql"));
          await exportSchema(engine, output);
        } finally {
          await engine.release();
        }
        return;
      }
      const db = drizzle(connectionString);
      const resources: Array<() => Promise<unknown>> = [() => db.$client.end()];
      async function release() {
        await Promise.all(resources.map((close) => close()));
      }
      try {
        const auth = databaseAuth(config.auth, authTables, db);
        const dbos = await createDbos(connectionString);
        resources.push(dbos.close);
        const engine = createEngine(engineOptions, { dbos: dbos.client });
        resources.push(async () => engine.release());
        const server = await startServer({
          auth,
          engine,
          port:
            process.env.PORT === undefined
              ? config.server?.port
              : Number(process.env.PORT),
        });
        if (!server.listening) await once(server, "listening");
        const stop = () => server.close();
        process.once("SIGINT", stop);
        process.once("SIGTERM", stop);
        server.once("close", () => {
          process.off("SIGINT", stop);
          process.off("SIGTERM", stop);
          void release().catch((error) => {
            console.error(error);
            process.exitCode = 1;
          });
        });
        return server;
      } catch (error) {
        await release();
        throw error;
      }
    },
  };
}
