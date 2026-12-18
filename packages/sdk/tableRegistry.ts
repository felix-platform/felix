import { getTableColumns, getTableUniqueName, is } from "drizzle-orm";
import { PgTable, type AnyPgColumn } from "drizzle-orm/pg-core";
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

type ColumnKind = "string" | "boolean";
function requireTable<const Fields extends Record<string, ColumnKind>>(
  tables: Tables,
  name: string,
  fields: Fields,
) {
  const table = tables.get(name);
  if (!table) throw Error("Auth table not found in db.schema: " + name);
  const columns = getTableColumns(table);
  for (const [key, kind] of Object.entries(fields)) {
    const column = columns[key];
    if (!column?.notNull || column.dataType !== kind)
      throw Error(`Expected non-null ${kind} column: ${name}.${key}`);
  }
  return table as PgTable & {
    [K in keyof Fields]: AnyPgColumn<{
      data: Fields[K] extends "boolean" ? boolean : string;
      notNull: true;
    }>;
  };
}

export function resolveAuthTables(
  tables: Tables,
  schema: string,
  auth: { users: string; roles: string },
) {
  const users = requireTable(tables, `${schema}.${auth.users}`, {
    id: "string",
    issuer: "string",
    subject: "string",
    name: "string",
    roleId: "string",
    active: "boolean",
  });
  const roles = requireTable(tables, `${schema}.${auth.roles}`, {
    id: "string",
    code: "string",
  });
  if (users.roleId.getSQLType() !== roles.id.getSQLType())
    throw Error("Auth roleId and role id must have matching SQL types");
  return { users, roles };
}
