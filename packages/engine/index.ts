import { postgraphile } from "postgraphile";
import { PostGraphileAmberPreset } from "postgraphile/presets/amber";
import { makePgService } from "postgraphile/adaptors/pg";
import {
  createViewerPlugin,
  type ViewerPermissions,
} from "./viewerPermissionsPlugin.js";
export { startServer } from "./httpServer.js";
export { transactionDb } from "./transactionDb.js";
export { exportSchema } from "./schemaExporter.js";

type EngineOptions = {
  schema: string;
  role: string;
  permissions?: ViewerPermissions;
  plugins?: GraphileConfig.Plugin[];
  connectionString?: string;
};
export function createEngine(
  {
    schema,
    role,
    permissions,
    plugins = [],
    connectionString = process.env.DATABASE_URL,
  }: EngineOptions,
  services: Partial<Grafast.Context> = {},
) {
  if (!connectionString || !schema || !role)
    throw Error("Database URL, schema and role are required");
  const viewer = permissions && createViewerPlugin(permissions);
  return postgraphile({
    extends: [PostGraphileAmberPreset],
    plugins: viewer ? [...plugins, viewer] : plugins,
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
            role,
            "app.owner": user.id,
            "app.user_role": user.role,
          },
        };
      },
    },
  });
}
