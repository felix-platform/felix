import assert from "node:assert/strict";
import { getTableUniqueName } from "drizzle-orm";
import {
  getTableConfig,
  integer,
  pgPolicy,
  pgSchema,
  type PgTable,
} from "drizzle-orm/pg-core";
import { definePermissions } from "@felix/sdk";
import { loadPermissions } from "../dist/sdk/permissions.js";

const crm = pgSchema("crm");
const other = pgSchema("other");
function access(table: string) {
  return definePermissions({
    table,
    rules: ({ sql }) => ({
      scope: { name: "visible", using: sql`true` },
      delete: { name: "remove", using: sql`true` },
    }),
  });
}
function load(...tables: PgTable[]) {
  return loadPermissions(
    [],
    new Map(tables.map((t) => [getTableUniqueName(t), t])),
    "crm",
    import.meta.dirname,
  );
}
const plain = crm.table("plain", { id: integer() }, () => [
  pgPolicy("regular"),
]);
const privateTable = other.table("items", { id: integer() }, (t) =>
  access("items").policies(t),
);
assert.equal(await load(plain, privateTable), undefined);
const rule = access("items");
const items = crm.table("items", { id: integer() }, (t) => [
  pgPolicy("native"),
  ...rule.policies(t),
]);
assert.deepEqual(
  getTableConfig(items).policies.map((p) => p.name),
  ["native", "visible", "remove"],
);
assert.ok(await load(plain, items, privateTable));
assert.ok(await load(items));
const wrong = crm.table("wrong", { id: integer() }, (t) => rule.policies(t));
await assert.rejects(load(wrong), /Permissions for items attached to wrong/);
const duplicate = crm.table("items", { id: integer() }, (t) => [
  ...rule.policies(t),
  ...access("items").policies(t),
]);
await assert.rejects(load(duplicate), /Duplicate permissions for items/);
