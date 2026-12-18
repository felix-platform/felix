import { getTableColumns, getTableUniqueName, is } from "drizzle-orm";
import { PgTable, getTableConfig, type AnyPgColumn } from "drizzle-orm/pg-core";
import { findModuleFiles } from "./moduleDiscovery.js";

export type Tables = ReadonlyMap<string, PgTable>;

export async function loadTables(
  patterns: string[],
  cwd: string,
): Promise<Tables> {
  const tables = new Map<string, PgTable>();
  for (const file of await findModuleFiles(patterns, cwd)) {
    for (const item of Object.values(await import(file))) {
      if (!is(item, PgTable)) continue;
      const key = getTableUniqueName(item);
      if (tables.has(key) && tables.get(key) !== item)
        throw Error("Duplicate Drizzle table: " + key);
      tables.set(key, item);
    }
  }
  return tables;
}

export type UserProfile = {
  table: string;
  identity: { iss: string; sub: string };
  active: string;
  role: { via: string; field: `${string}.${string}` };
};

function requireTable(tables: Tables, schema: string, name: string) {
  const table = tables.get(schema + "." + name);
  if (!table)
    throw Error("Auth table not found in db.schema: " + schema + "." + name);
  return table;
}

type ColumnValue = { string: string; boolean: boolean };

function column<K extends keyof ColumnValue>(
  table: PgTable,
  key: string,
  kind: K,
) {
  const columns = getTableColumns(table);
  const value = Object.hasOwn(columns, key) && columns[key];
  if (!value || !value.notNull || value.dataType !== kind) {
    throw Error(
      `Expected non-null ${kind} column: ${getTableUniqueName(table)}.${key}`,
    );
  }
  return value as AnyPgColumn<{ data: ColumnValue[K]; notNull: true }>;
}

export function resolveAuthTables(
  tables: Tables,
  schema: string,
  profile: UserProfile,
) {
  const { table, identity, active, role } = profile;
  const [roleTable, field, extra] = role.field.split(".");
  if (!roleTable || !field || extra !== undefined)
    throw Error("Expected auth.userProfile.role.field to be table.column");
  const users = requireTable(tables, schema, table);
  const roles = requireTable(tables, schema, roleTable);
  const via = getTableColumns(users)[role.via];
  if (!via?.notNull)
    throw Error(`Expected non-null foreign key: ${table}.${role.via}`);
  const keys = getTableConfig(users)
    .foreignKeys.map((key) => key.reference())
    .filter(
      (ref) =>
        ref.columns.length === 1 &&
        ref.columns[0].name === via.name &&
        ref.foreignTable === roles,
    );
  if (keys.length !== 1)
    throw Error(
      `Expected one foreign key from ${table}.${role.via} to ${roleTable}`,
    );
  const [target] = keys[0].foreignColumns;
  if (via.getSQLType() !== target.getSQLType())
    throw Error("Auth role reference and target must have matching SQL types");
  return {
    profile,
    users: {
      table: users,
      id: column(users, "id", "string"),
      name: column(users, "name", "string"),
      issuer: column(users, identity.iss, "string"),
      subject: column(users, identity.sub, "string"),
      active: column(users, active, "boolean"),
      roleId: via,
    },
    roles: {
      table: roles,
      id: target,
      code: column(roles, field, "string"),
    },
  };
}
