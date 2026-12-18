import { is, sql, type SQL, getTableColumns } from "drizzle-orm";
import {
  getTableConfig,
  pgPolicy,
  PgColumn,
  type PgPolicy,
} from "drizzle-orm/pg-core";
import type {
  PermissionSql,
  ViewerPermissions,
} from "../engine/viewerPermissionsPlugin.js";
import type { Tables } from "./tableRegistry.js";
import { findModuleFiles } from "./moduleDiscovery.js";

type Context<T> = {
  sql: PermissionSql<T>;
  record: Record<string, T>;
  user: { id: T; role: T };
};
type Rules<T> = {
  scope: { name: string; using: T };
  insert?: { name: string; withCheck: T };
  update?: {
    name: string;
    using: T;
    withCheck: T;
    actions?: Record<string, { allow: T; withCheck: T }>;
  };
  delete?: { name: string; using: T };
};
type Definition = { table: string; rules: <T>(ctx: Context<T>) => Rules<T> };
type Columns = Record<string, PgColumn>;

function evaluate<T>(
  definition: Definition,
  columns: Columns,
  fragment: Context<T>["sql"],
  column: (col: PgColumn) => T,
) {
  const rules = definition.rules<T>({
    sql: fragment,
    record: new Proxy<Record<string, T>>(
      {},
      {
        get(_, key: string) {
          if (!Object.hasOwn(columns, key))
            throw Error(
              "Unknown permission column " + definition.table + "." + key,
            );
          return column(columns[key]);
        },
      },
    ),
    user: {
      id: fragment`current_setting('app.owner', true)`,
      role: fragment`current_setting('app.user_role', true)`,
    },
  });
  const viewer: Record<string, T> = {};
  const { update } = rules;
  if (update) viewer.viewerCanUpdate = update.using;
  if (rules.delete) viewer.viewerCanDelete = rules.delete.using;
  if (update) {
    let check = update.withCheck;
    for (const [name, action] of Object.entries(update.actions ?? {})) {
      if (!/^[A-Z][_a-zA-Z0-9]*$/.test(name) || "viewerCan" + name in viewer)
        throw Error("Invalid permission action " + name);
      viewer["viewerCan" + name] =
        fragment`(${update.using}) and (${action.allow})`;
      check = fragment`(${check}) or ((${action.allow}) and (${action.withCheck}))`;
    }
    return { ...rules, update: { ...update, withCheck: check }, viewer };
  }
  return { ...rules, viewer };
}

type Permissions = ReturnType<typeof definePermissions>;
const permissionByScope = new WeakMap<PgPolicy, Permissions>();

export function definePermissions(definition: Definition) {
  const permissions = {
    table: definition.table,
    policies(columns: Columns) {
      const rules = evaluate<SQL>(definition, columns, sql, (c) => sql`${c}`);
      const { scope, insert, update } = rules;
      const scopePolicy = pgPolicy(scope.name, {
        for: "all",
        using: scope.using,
        withCheck: scope.using,
      });
      permissionByScope.set(scopePolicy, permissions);
      const policies = [scopePolicy];
      if (insert)
        policies.push(
          pgPolicy(insert.name, {
            as: "restrictive",
            for: "insert",
            withCheck: insert.withCheck,
          }),
        );
      if (update)
        policies.push(
          pgPolicy(update.name, {
            as: "restrictive",
            for: "update",
            using: update.using,
            withCheck: update.withCheck,
          }),
        );
      if (rules.delete)
        policies.push(
          pgPolicy(rules.delete.name, {
            as: "restrictive",
            for: "delete",
            using: rules.delete.using,
          }),
        );
      return policies;
    },
    viewer(columns: Columns): ViewerPermissions {
      const rowColumns = new Set(Object.values(columns));
      return (fragment, column) => {
        const bindRow: typeof fragment = (strings, ...values) => {
          const parts = values.map((value) =>
            is(value, PgColumn) && rowColumns.has(value)
              ? column(value)
              : value,
          );
          return fragment(strings, ...parts);
        };
        const { viewer } = evaluate(definition, columns, bindRow, column);
        return { [definition.table]: viewer };
      };
    },
  };
  return permissions;
}

export async function loadPermissions(
  patterns: string[],
  tables: Tables,
  schema: string,
  cwd: string,
): Promise<ViewerPermissions | undefined> {
  const definitions = new Map<string, Permissions>();
  function register(permissions: Permissions) {
    const existing = definitions.get(permissions.table);
    if (existing && existing !== permissions)
      throw Error("Duplicate permissions for " + permissions.table);
    definitions.set(permissions.table, permissions);
  }

  for (const table of tables.values()) {
    const config = getTableConfig(table);
    if ((config.schema ?? "public") !== schema) continue;
    for (const policy of config.policies) {
      const permissions = permissionByScope.get(policy);
      if (!permissions) continue;
      if (permissions.table !== config.name)
        throw Error(
          `Permissions for ${permissions.table} attached to ${config.name}`,
        );
      register(permissions);
    }
  }
  for (const file of await findModuleFiles(patterns, cwd)) {
    const { permissions } = (await import(file)) as {
      permissions?: Permissions;
    };
    if (!permissions) throw Error("Missing permissions export in " + file);
    register(permissions);
  }
  if (!definitions.size) return;
  const providers = Array.from(definitions.values(), (permissions) => {
    const table = tables.get(schema + "." + permissions.table);
    if (!table) throw Error("Unknown permission table " + permissions.table);
    return permissions.viewer(getTableColumns(table));
  });
  return (fragment, column) => {
    const result: ReturnType<ViewerPermissions> = {};
    for (const provide of providers)
      Object.assign(result, provide(fragment, column));
    return result;
  };
}
