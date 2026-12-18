export function createExposedTablesPlugin(
  schema: string,
  exposed: ReadonlySet<string>,
): GraphileConfig.Plugin {
  return {
    name: "FelixExposedTables",
    gather: {
      hooks: {
        pgIntrospection_introspection(_, { introspection }) {
          const missing = new Set(exposed);
          for (const table of introspection.classes) {
            if (table.getNamespace()?.nspname !== schema) continue;
            if (
              exposed.has(table.relname) &&
              ["r", "p", "f"].includes(table.relkind)
            )
              missing.delete(table.relname);
            else table.getTags().behavior = "-*";
          }
          if (missing.size)
            throw Error(
              "Missing PostgreSQL tables in graphql.expose: " +
                [...missing].join(", "),
            );
        },
      },
    },
  };
}
