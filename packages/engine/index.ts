import { postgraphile } from "postgraphile";
import { createExposedTablesPlugin } from "./exposedTablesPlugin.js";
import { PostGraphileAmberPreset } from "postgraphile/presets/amber";
import { makePgService } from "postgraphile/adaptors/pg";
import {
  createViewerPlugin,
  type ViewerPermissions,
} from "./viewerPermissionsPlugin.js";
export { startServer } from "./httpServer.js";

type EngineOptions = {
  schema: string;
  dbRole: string;
  expose: readonly string[];
  permissions?: ViewerPermissions;
  plugins?: GraphileConfig.Plugin[];
  connectionString?: string;
  exportSchemaSDLPath?: string;
};
export function createEngine(
  {
    schema,
    dbRole,
    expose,
    permissions,
    plugins = [],
    connectionString = process.env.DATABASE_URL,
    exportSchemaSDLPath,
  }: EngineOptions,
  services: Partial<Grafast.Context> = {},
) {
  if (!connectionString || !schema || !dbRole)
    throw Error("Database URL, schema and role are required");
  const exposed = new Set(expose);
  const visibility = createExposedTablesPlugin(schema, exposed);
  const viewer = permissions && createViewerPlugin(permissions, exposed);
  return postgraphile({
    extends: [PostGraphileAmberPreset],
    schema: { exportSchemaSDLPath },
    plugins: [visibility, ...plugins, ...(viewer ? [viewer] : [])],
    grafserv: { graphiql: false, graphiqlOnGraphQLGET: false },
    pgServices: [makePgService({ connectionString, schemas: [schema] })],
    grafast: {
      context({ honov4 }) {
        const user: unknown = honov4?.ctx.var.user;
        if (
          !user ||
          typeof user !== "object" ||
          !("id" in user) ||
          typeof user.id !== "string" ||
          !user.id ||
          !("role" in user) ||
          typeof user.role !== "string" ||
          !user.role
        )
          throw Error("Authentication required");
        return {
          ...services,
          pgSettings: {
            role: dbRole,
            "app.owner": user.id,
            "app.user_role": user.role,
          },
        };
      },
    },
  });
}
