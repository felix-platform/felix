import assert from "node:assert/strict";
import { getTableColumns, isNotNull, sql } from "drizzle-orm";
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
import { agg, defineQuery, nullable } from "@felix/sdk";
import { resolverTypes } from "../dist/sdk/resolver.js";
import type { FieldType } from "../dist/sdk/fields.js";

function resultDefinition(types: Record<string, string>) {
  const fields = Object.entries(types).map(([key, type]) => key + ": " + type);
  return "type TestResult { " + fields.join("\n") + " }";
}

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
const columns = getTableColumns(invoices);
expected satisfies {
  [K in keyof typeof columns]: FieldType<(typeof columns)[K]>;
};
assert.equal(
  resolverTypes("test", columns).resultDefinition,
  resultDefinition(expected),
);
const invoiceId: "UUID" = nullable(invoices.id);
const approvedBy: "String" = nullable(invoices.approvedBy);
assert.equal(invoiceId, "UUID");
assert.equal(approvedBy, "String");
assert.equal(nullable(invoiceId), "UUID");
assert.equal(nullable("UUID!"), "UUID");
assert.equal(invoices.id.notNull, true);
assert.equal(resolverTypes("test", invoices.id).resultType, "UUID!");

defineQuery({
  name: "invoiceFields",
  table: "invoices",
  input: {
    rowId: invoices.id,
    amount: invoices.amount,
    issuedOn: invoices.issuedOn,
    approvedAt: invoices.approvedAt,
    customer: nullable(invoices.customerId),
  },
  returns: {
    success: "Boolean!",
    invoiceId: nullable(invoices.id),
    approvedAt: invoices.approvedAt,
  },
  async resolve(input) {
    input satisfies {
      rowId: string;
      amount: number;
      issuedOn: string;
      approvedAt?: string | null;
      customer?: string | null;
    };
    // @ts-expect-error Nullable input columns can be omitted.
    input.approvedAt satisfies string;
    // @ts-expect-error A numeric column is not a string.
    input.amount satisfies string;
    return {
      success: input.amount > 0,
      invoiceId: input.customer ? input.rowId : null,
      approvedAt: input.approvedAt ?? null,
    };
  },
});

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
assert.equal(
  resolverTypes("test", getTableColumns(other)).resultDefinition,
  resultDefinition({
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
  }),
);

const mixed = crm.table("mixed", { id: uuid(), meta: jsonb() });
assert.equal(nullable(mixed.id), "UUID");
// @ts-expect-error Unsupported columns require an explicit resolver field.
assert.throws(() => nullable(mixed.meta), /PgJsonb.*crm\.mixed\.meta/);
assert.throws(
  () =>
    defineQuery({
      name: "invalidField",
      table: "mixed",
      // @ts-expect-error JSONB cannot be used as a GraphQL scalar.
      input: { meta: mixed.meta },
      returns: mixed.id,
      async resolve() {
        return null;
      },
    }),
  /PgJsonb.*crm\.mixed\.meta/,
);

const stats = {
  customer: invoices.customerId,
  reviewer: invoices.approvedBy,
  count: agg.count(invoices.id),
  approved: agg.count(invoices.approvedAt),
  total: agg.sumText(invoices.amount),
  paid: agg.sumText(invoices.amount, {
    filter: isNotNull(invoices.approvedAt),
  }),
};
const expectedTypes = {
  customer: "UUID!",
  reviewer: "String",
  count: "Int!",
  approved: "Int!",
  total: "String!",
  paid: "String!",
} as const;
assert.deepEqual(resolverTypes("test", [stats]), {
  inputType: "TestInput",
  resultType: "[TestResult!]!",
  resultDefinition: resultDefinition(expectedTypes),
});
assert.equal(resolverTypes("test", stats.count).resultType, "Int!");
assert.equal(resolverTypes("test", [stats.total]).resultType, "[String!]!");
// @ts-expect-error A sum requires a numeric column.
agg.sumText(invoices.title);
assert.throws(
  // @ts-expect-error A plain SQL expression has no GraphQL field type.
  () => resolverTypes("test", { missing: sql`1` }),
  /aggregate.*missing/,
);
assert.throws(
  // @ts-expect-error A bare SQL expression is not a scalar result.
  () => resolverTypes("test", sql<number>`1`),
  /aggregate/,
);
assert.throws(
  () =>
    defineQuery({
      name: "invalidInput",
      table: "invoices",
      // @ts-expect-error Aggregate expressions are output-only.
      input: { count: stats.count },
      returns: "Int!",
      async resolve() {
        return 0;
      },
    }),
  /column or GraphQL scalar.*count/,
);
