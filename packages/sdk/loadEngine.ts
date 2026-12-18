import type { createEngine } from "../engine/index.js";
import { loadPermissions } from "./permissions.js";
import { findModuleFiles } from "./moduleDiscovery.js";
import type { Tables } from "./tableRegistry.js";
type EngineOptions = Parameters<typeof createEngine>[0];
export type EngineConfig = Omit<
  EngineOptions,
  "permissions" | "connectionString" | "exportSchemaSDLPath"
> & {
  resolvers?: string[];
  permissions?: string[] | EngineOptions["permissions"];
};
export async function loadEngine(
  { resolvers = [], plugins = [], permissions = [], ...options }: EngineConfig,
  tables: Tables,
  cwd: string,
) {
  for (const name of options.expose) {
    if (!tables.has(options.schema + "." + name))
      throw Error("Unknown table in graphql.expose: " + name);
  }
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
