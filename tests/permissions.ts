import assert from "node:assert/strict";
import { getTableUniqueName } from "drizzle-orm";
import {
  getTableConfig,
  integer,
  PgDialect,
  pgPolicy,
  pgTable,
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
const privateTable = other.table(
  "items",
  { id: integer() },
  access("items").policies,
);
assert.equal(await load(plain, privateTable), undefined);
const rule = access("items");
const items = crm.table("items", { id: integer() }, () => [
  pgPolicy("native"),
  ...rule.policies(),
]);
assert.deepEqual(
  getTableConfig(items).policies.map((p) => p.name),
  ["native", "visible", "remove"],
);
assert.ok(await load(plain, items, privateTable));
assert.ok(await load(items));
const wrong = crm.table("wrong", { id: integer() }, rule.policies);
await assert.rejects(load(wrong), /Permissions for items attached to wrong/);
const duplicate = crm.table("items", { id: integer() }, () => [
  ...rule.policies(),
  ...access("items").policies(),
]);
await assert.rejects(load(duplicate), /Duplicate permissions for items/);

const customers = other.table('Customer."Group"', {
  id: integer('Client."Id"'),
});
const fallback = pgTable("fallback", { id: integer("owner_id") });
const invoiceAccess = definePermissions({
  table: "invoices",
  rules(ctx) {
    assert.deepEqual(Object.keys(ctx).sort(), ["sql", "user"]);
    const { sql } = ctx;
    return {
      scope: {
        name: "customer_access",
        using: sql`exists (select 1 from ${customers} join ${fallback} on ${fallback.id} = ${customers.id} where ${customers.id} = ${invoices.customerId})`,
      },
    };
  },
});
const invoices = crm.table(
  "invoices",
  { customerId: integer("customer_id") },
  invoiceAccess.policies,
);
const [scope] = getTableConfig(invoices).policies;
assert.ok(scope.using);
assert.equal(scope.withCheck, scope.using);
const query = new PgDialect().sqlToQuery(scope.using);
assert.equal(
  query.sql,
  'exists (select 1 from "other"."Customer.""Group""" join "fallback" on "fallback"."owner_id" = "other"."Customer.""Group"""."Client.""Id""" where "other"."Customer.""Group"""."Client.""Id""" = "crm"."invoices"."customer_id")',
);
assert.deepEqual(query.params, []);

definePermissions({
  table: "invoices",
  rules: ({ sql }) => ({
    scope: {
      name: "invalid",
      // @ts-expect-error Plain strings cannot be interpolated as SQL identifiers.
      using: sql`exists (select 1 from ${"customers"})`,
    },
  }),
});
