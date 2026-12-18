export { defineWorkflow } from "./workflow.js";
export { defineSchedule } from "./schedule.js";
export { defineMutation } from "./mutation.js";
export { createDrizzle } from "../engine/index.js";
export { definePermissions } from "./permissions.js";
import { loadPermissions } from "./permissions.js";
import "./dbos.js";
import { createDbos, migrateDbos } from "./dbos.js";
import { findModuleFiles } from "./moduleDiscovery.js";
import type { WorkerConfig } from "./worker.js";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { once } from "node:events";
import { createAuth } from "../auth/index.js";
import { createEngine, exportSchema, startServer } from "../engine/index.js";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { loadTables, resolveAuthTables, type Tables } from "./tableRegistry.js";

type EngineOptions = Parameters<typeof createEngine>[0];
type Config = {
  auth: {
    appId: string;
    registrationMessage?: string;
    users: string;
    roles: string;
  };
  db: {
    dialect: "postgresql";
    schema: string[];
    out: string;
    dbCredentials: { url: string };
  };
  engine: Omit<EngineOptions, "permissions" | "connectionString"> & {
    resolvers?: string[];
    permissions?: string[] | EngineOptions["permissions"];
  };
  webDir?: string;
  worker?: WorkerConfig;
  server?: { port?: number };
};

function databaseAuth(
  { appId, registrationMessage }: Config["auth"],
  { users, roles }: ReturnType<typeof resolveAuthTables>,
  db: ReturnType<typeof drizzle>,
) {
  return createAuth({
    appId,
    registrationMessage:
      registrationMessage ?? "利用登録が必要です。管理者に連絡してください。",
    async findIdentity(issuer, subject) {
      const [user] = await db
        .select({ id: users.id })
        .from(users)
        .where(
          and(
            eq(users.issuer, issuer),
            eq(users.subject, subject),
            eq(users.active, true),
          ),
        );
      return user?.id;
    },
    async findUser(issuer, id) {
      const [user] = await db
        .select({ id: users.id, name: users.name, role: roles.code })
        .from(users)
        .innerJoin(roles, eq(users.roleId, roles.id))
        .where(
          and(
            eq(users.id, id),
            eq(users.active, true),
            eq(users.issuer, issuer),
          ),
        );
      return user;
    },
  });
}

async function loadEngine(
  { resolvers = [], plugins = [], permissions, ...options }: Config["engine"],
  tables: Tables,
  cwd: string,
) {
  const registered = new Set(plugins);
  for (const file of await findModuleFiles(resolvers, cwd)) {
    const mod = await import(file);
    const entries = Object.entries(mod).filter(
      ([key]) => key === "default" || key.endsWith("Plugin"),
    );
    if (!entries.length)
      throw Error("Expected a default or *Plugin export in " + file);
    for (const [key, plugin] of entries) {
      if (
        !plugin ||
        typeof plugin !== "object" ||
        !("name" in plugin) ||
        typeof plugin.name !== "string" ||
        !plugin.name
      )
        throw Error("Invalid resolver plugin " + key + " in " + file);
      registered.add(plugin as GraphileConfig.Plugin);
    }
  }
  return {
    ...options,
    permissions: Array.isArray(permissions)
      ? await loadPermissions(permissions, tables, options.schema, cwd)
      : permissions,
    plugins: [...registered],
  };
}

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
      if (command === "worker") {
        if (!config.worker) throw Error("Missing worker configuration");
        const { startWorker } = await import("./worker.js");
        return startWorker(
          config.worker,
          dirname(configPath),
          connectionString,
        );
      }
      const cwd = dirname(configPath);
      const tables = await loadTables(config.db.schema, cwd);
      const authTables = resolveAuthTables(
        tables,
        config.engine.schema,
        config.auth,
      );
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
