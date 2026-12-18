import { is } from "drizzle-orm";
import { getTableConfig, type PgColumn, PgTable } from "drizzle-orm/pg-core";
import { extendSchema } from "postgraphile/utils";
import { TYPES, type PgClassSingleStep } from "postgraphile/@dataplan/pg";
import { sql, type SQL } from "postgraphile/pg-sql2";

type Expression = (alias: SQL) => SQL;

export type PermissionSql<T> = (
  strings: TemplateStringsArray,
  ...values: (T | PgTable | PgColumn)[]
) => T;

export type ViewerPermissions = (
  fragment: PermissionSql<Expression>,
  column: (column: PgColumn) => Expression,
) => Record<string, Record<string, Expression>>;

function reference(value: PgTable | PgColumn) {
  const isTable = is(value, PgTable);
  const { schema, name } = getTableConfig(isTable ? value : value.table);
  const parts = schema ? [schema, name] : [name];
  if (!isTable) parts.push(value.name);
  return sql.identifier(...parts);
}

export function createViewerPlugin(
  viewerPermissions: ViewerPermissions,
  exposed: ReadonlySet<string>,
) {
  const permissions = viewerPermissions(
    (strings, ...values) => {
      const expressions = values.map((value) => {
        if (typeof value === "function") return value;
        const identifier = reference(value);
        return () => identifier;
      });
      return (alias) => sql(strings, ...expressions.map((expr) => expr(alias)));
    },
    (column) => (alias) => sql`${alias}.${sql.identifier(column.name)}`,
  );

  function plan(expression: Expression) {
    return ($record: PgClassSingleStep) => {
      const row = $record.toSelectSingle();
      const { alias } = row.getClassStep();
      return row.select(expression(alias), TYPES.boolean, true);
    };
  }

  const entries = Object.entries(permissions).filter(
    ([name, rules]) => exposed.has(name) && Object.keys(rules).length,
  );
  if (!entries.length) return;
  return extendSchema(({ pgResources, inflection }) => {
    const typeDefs: string[] = [];
    const objects: Record<
      string,
      { plans: Record<string, ReturnType<typeof plan>> }
    > = {};
    for (const [table, rules] of entries) {
      const fields = Object.entries(rules).filter(([key]) =>
        /^viewerCan[A-Z][_a-zA-Z0-9]*$/.test(key),
      );
      if (!fields.length) continue;
      const resource = pgResources[table];
      if (!resource) throw Error("Unknown GraphQL resource " + table);
      const type = inflection.tableType(resource.codec);
      const declarations = fields.map(([key]) => `${key}: Boolean!`);
      typeDefs.push(`extend type ${type} { ${declarations.join("\n")} }`);
      objects[type] = {
        plans: Object.fromEntries(
          fields.map(([key, expression]) => [key, plan(expression)]),
        ),
      };
    }

    return {
      typeDefs: typeDefs.join("\n"),
      objects,
    };
  });
}
