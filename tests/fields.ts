import assert from "node:assert/strict";
import { isNotNull, sql } from "drizzle-orm";
import {
  boolean,
  char,
  date,
  doublePrecision,
  integer,
  jsonb,
  pgSchema,
  real,
  serial,
  smallint,
  smallserial,
  text,
  timestamp,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { agg, defineSelection, fieldsOf, nullable } from "@felix/sdk";

const crm = pgSchema("crm");
const invoices = crm.table("invoices", {
  id: uuid().primaryKey().defaultRandom(),
  customerId: uuid("customer_id").notNull(),
  title: text().notNull(),
  amount: integer().notNull(),
  issuedOn: date("issued_on").notNull().defaultNow(),
  approvedAt: timestamp("approved_at", { withTimezone: true }),
  approvedBy: text("approved_by"),
});
const expected = {
  id: "UUID!",
  customerId: "UUID!",
  title: "String!",
  amount: "Int!",
  issuedOn: "Date!",
  approvedAt: "String",
  approvedBy: "String",
} as const;
const f = fieldsOf(invoices) satisfies typeof expected;
assert.deepEqual(f, expected);
const invoiceId: "UUID" = nullable(f.id);
const approvedBy: "String" = nullable(f.approvedBy);
assert.equal(invoiceId, "UUID");
assert.equal(approvedBy, "String");
assert.equal(nullable(invoiceId), "UUID");
assert.equal(f.id, "UUID!");
// @ts-expect-error Fields use Drizzle property names.
assert.equal(f.customer_id, undefined);

const other = crm.table("other", {
  active: boolean().notNull().default(false),
  code: char(),
  name: varchar(),
  index: smallint(),
  sequence: serial(),
  number: smallserial(),
  ratio: real(),
  value: doublePrecision().notNull(),
  date: date({ mode: "date" }),
  time: timestamp({ mode: "string" }).notNull(),
});
assert.deepEqual(fieldsOf(other), {
  active: "Boolean!",
  code: "String",
  name: "String",
  index: "Int",
  sequence: "Int!",
  number: "Int!",
  ratio: "Float",
  value: "Float!",
  date: "Date",
  time: "String!",
});

const mixed = fieldsOf(crm.table("mixed", { id: uuid(), meta: jsonb() }));
assert.equal(mixed.id, "UUID");
// @ts-expect-error Unsupported columns require an explicit resolver field.
assert.throws(() => mixed.meta, /PgJsonb.*crm\.mixed\.meta/);

const stats = defineSelection({
  customer: invoices.customerId,
  reviewer: invoices.approvedBy,
  count: agg.count(invoices.id),
  approved: agg.count(invoices.approvedAt),
  total: agg.sumText(invoices.amount),
  paid: agg.sumText(invoices.amount, {
    filter: isNotNull(invoices.approvedAt),
  }),
});
const expectedTypes = {
  customer: "UUID!",
  reviewer: "String",
  count: "Int!",
  approved: "Int!",
  total: "String!",
  paid: "String!",
} as const;
assert.deepEqual(stats.types satisfies typeof expectedTypes, expectedTypes);
assert.equal(stats.fields.customer, invoices.customerId);
// @ts-expect-error A sum requires a numeric column.
agg.sumText(invoices.title);
// @ts-expect-error A plain SQL expression has no GraphQL field type.
assert.throws(() => defineSelection({ missing: sql`1` }), /missing/);
