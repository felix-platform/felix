export { defineQuery } from "./query.js";
export { nullable } from "./fields.js";
export { defineWorkflow } from "./workflow.js";
export { defineSchedule } from "./schedule.js";
export { defineMutation } from "./mutation.js";
export { definePermissions } from "./permissions.js";
import { loadEngine, type EngineConfig } from "./loadEngine.js";
import { DBOSClient } from "@dbos-inc/dbos-sdk";
import { migrateDbos } from "./dbos.js";
import type { WorkerConfig } from "./worker.js";
import { dirname, resolve } from "node:path";
import { once } from "node:events";
import { oauth2Client, validateFrontend, type Frontend } from "./deploy.js";
import { databaseAuth, type AuthConfig } from "./databaseAuth.js";
import { createEngine, startServer } from "../engine/index.js";
import { drizzle } from "drizzle-orm/node-postgres";
import { loadTables, resolveAuthTables } from "./tableRegistry.js";

type Config = {
  name: string;
  auth: AuthConfig;
  db: {
    dialect: "postgresql";
    schema: string[];
    out: string;
    dbCredentials: { url: string };
  };
  graphql: EngineConfig;
  webDir?: string;
  frontend?: Frontend;
  worker?: Omit<WorkerConfig, "name">;
  server?: { port?: number };
};

export function defineConfig(config: Config) {
  const { name, graphql, auth } = config;
  if (typeof name !== "string" || !/^[a-z][a-z0-9_-]*$/.test(name))
    throw Error("Invalid application name");
  if (auth?.provider !== "oidc" && auth?.provider !== "felix")
    throw Error("Unsupported auth.provider: expected oidc or felix");
  if (
    auth.hooks?.beforeLogin !== undefined &&
    typeof auth.hooks.beforeLogin !== "function"
  )
    throw Error("auth.hooks.beforeLogin must be a function");
  if (auth.provider === "felix" && auth.hooks?.beforeLogin)
    throw Error("beforeLogin requires the server-side oidc provider");
  if (config.frontend && auth.provider !== "felix")
    throw Error('frontend requires auth.provider "felix"');
  if (config.frontend) validateFrontend(config.frontend);
  const profile = auth.userProfile;
  if (
    typeof profile?.usernameField !== "string" ||
    !profile.usernameField.trim() ||
    ["id", "name", profile.active, profile.role?.via].includes(
      profile.usernameField,
    )
  )
    throw Error(
      "auth.userProfile.usernameField requires a distinct email column",
    );
  if (
    !profile.table ||
    !profile.active ||
    !profile.role?.via ||
    typeof profile.role.field !== "string"
  )
    throw Error(
      "auth.userProfile requires table, active, role.via and role.field",
    );
  if (!graphql?.schema || !/^[a-z_][a-z0-9_]{0,62}$/.test(graphql.dbRole ?? ""))
    throw Error("graphql.schema and a valid graphql.dbRole are required");
  if (
    !Array.isArray(graphql.expose) ||
    graphql.expose.some((name) => typeof name !== "string" || !name.trim()) ||
    new Set(graphql.expose).size !== graphql.expose.length
  )
    throw Error("graphql.expose must be an array of unique table names");
  const connectionString = config.db.dbCredentials.url;
  function requireDatabase() {
    if (!connectionString) throw Error("db.dbCredentials.url is required");
  }
  if (auth.provider !== "felix") requireDatabase();
  const webDir = config.webDir ?? "../web";
  return {
    ...config.db,
    webDir,
    frontend: config.frontend,
    async publicClient(deploy = false) {
      if (auth.provider !== "felix")
        throw Error('Set auth.provider to "felix" to use a public client');
      return oauth2Client(name, auth, deploy);
    },
    async migrateDbos() {
      requireDatabase();
      if (!config.worker) return;
      await migrateDbos(connectionString, graphql.dbRole);
    },
    async authTables(cwd: string) {
      requireDatabase();
      const tables = await loadTables(config.db.schema, cwd);
      return resolveAuthTables(tables, graphql.schema, profile);
    },
    async run(
      command: "start" | "worker" | "export-schema",
      configPath: string,
    ) {
      requireDatabase();
      const cwd = dirname(configPath);
      const tables = await loadTables(config.db.schema, cwd);
      const authTables = resolveAuthTables(tables, graphql.schema, profile);
      if (command === "worker") {
        if (!config.worker) throw Error("Missing worker configuration");
        const { startWorker } = await import("./worker.js");
        return startWorker(
          { ...config.worker, name: name + "-worker" },
          cwd,
          connectionString,
          authTables,
          graphql.dbRole,
        );
      }
      const engineOptions = {
        ...(await loadEngine(graphql, tables, cwd)),
        connectionString,
      };
      if (command === "export-schema") {
        const engine = createEngine({
          ...engineOptions,
          exportSchemaSDLPath: resolve(cwd, webDir, "schema.graphql"),
        });
        try {
          await engine.getSchema();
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
        const authentication = databaseAuth(name, auth, authTables, db);
        const dbos = await DBOSClient.create({
          systemDatabaseUrl: connectionString,
        });
        resources.push(() => dbos.destroy());
        const engine = createEngine(engineOptions, { dbos });
        resources.push(async () => engine.release());
        await engine.getSchema();
        const server = await startServer({
          auth: authentication,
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
