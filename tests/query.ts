import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  avg,
  count,
  eq,
  getTableColumns,
  gte,
  max,
  min,
  sql,
  sum,
} from "drizzle-orm";
import { NodePgDatabase } from "drizzle-orm/node-postgres";
import { integer, pgSchema, text } from "drizzle-orm/pg-core";
import { printSchema } from "graphql";
import { Hono } from "hono";
import { Client } from "pg";
import {
  defineMutation,
  definePermissions,
  defineQuery,
  nullable,
} from "@felix/sdk";
import { createEngine, startServer } from "../dist/engine/index.js";

const connectionString = process.env.FELIX_TEST_DATABASE_URL;
if (!connectionString)
  throw Error("Set FELIX_TEST_DATABASE_URL to a disposable test database");
const schema = "test_" + randomBytes(8).toString("hex");
const exportSchemaSDLPath = join(tmpdir(), schema + ".graphql");
const role = schema + "_user";
const invoices = pgSchema(schema).table("invoices", {
  id: integer().primaryKey(),
  owner: text().notNull(),
  amount: integer().notNull(),
});
const reviewers = pgSchema(schema).table("Approval.Users", {
  owner: text("Reviewer.Id").primaryKey(),
});
const invoiceAccess = definePermissions({
  table: "invoices",
  rules({ sql, record, user }) {
    const own = sql`${record.owner} = ${user.id}`;
    const reviewer = sql`exists (select 1 from ${reviewers} where ${reviewers.owner} = ${invoices.owner})`;
    return {
      scope: { name: "own", using: own },
      update: {
        name: "edit",
        using: own,
        withCheck: own,
        actions: { Approve: { allow: reviewer, withCheck: own } },
      },
    };
  },
});
const totals = {
  count: count(),
  total: sql<string>`coalesce(${sum(invoices.amount)}, 0)::text`,
  filtered: sql<string>`coalesce(${sum(invoices.amount)} filter (where ${eq(invoices.amount, 20)}), 0)::text`,
  average: avg(invoices.amount),
  highest: max(invoices.amount),
  lowest: min(invoices.amount),
  rawTotal: sum(invoices.amount),
  hasRows: sql<boolean>`count(*) > 0`,
  decoded: sql`count(*)`.mapWith((v) => Number(v) * 2),
};
const totalFields = {
  count: "Int!",
  total: "String!",
  filtered: "String!",
  average: "String",
  highest: "Int",
  lowest: "Int",
  rawTotal: "String",
  hasRows: "Boolean!",
  decoded: "Int!",
} as const;

defineQuery({
  name: "invalidResult",
  table: "invoices",
  returns: { count: "Int!" },
  // @ts-expect-error GraphQL Int requires a number.
  async resolve() {
    return { count: "1" };
  },
});

const stats = defineQuery({
  name: "invoiceStats",
  table: "invoices",
  input: { min: invoices.amount, label: "String" },
  returns: {
    ...totalFields,
    label: "String",
    user: "String!",
    role: "String!",
  },
  async resolve({ min, label }, ctx) {
    assert.equal("enqueue" in ctx, false);
    assert.ok(ctx.db instanceof NodePgDatabase);
    const [row] = await ctx.db
      .select(totals)
      .from(invoices)
      .where(gte(invoices.amount, min));
    assert.equal(typeof row.count, "number");
    assert.equal(typeof row.total, "string");
    return {
      ...row,
      label: label ?? null,
      user: ctx.user.id,
      role: ctx.user.role,
    };
  },
});

const byOwner = { owner: invoices.owner, ...totals };
const grouped = defineQuery({
  name: "totalsByOwner",
  table: "invoices",
  returns: [{ owner: invoices.owner, ...totalFields }],
  async resolve(_, { db }) {
    return db.select(byOwner).from(invoices).groupBy(invoices.owner);
  },
});

const countAbove = defineMutation({
  name: "countAbove",
  table: "invoices",
  input: { min: invoices.amount },
  returns: "Int!",
  async resolve({ min }, { db }) {
    const [row] = await db
      .select({ count: totals.count })
      .from(invoices)
      .where(gte(invoices.amount, min));
    return row.count;
  },
});

defineMutation({
  name: "invalidSum",
  table: "invoices",
  input: { id: invoices.id },
  returns: ["String!"],
  // @ts-expect-error The declared GraphQL list requires strings.
  async resolve() {
    return [1];
  },
  // @ts-expect-error Fallback must also match the aggregate result.
  onForbidden: () => [0],
});

const entries = defineQuery({
  name: "invoiceEntries",
  table: "invoices",
  input: { min: nullable(invoices.amount) },
  returns: [{ amount: invoices.amount }],
  async resolve({ min }, { db }) {
    return db
      .select({ amount: invoices.amount })
      .from(invoices)
      .where(min == null ? undefined : gte(invoices.amount, min))
      .orderBy(invoices.id);
  },
});

const amounts = defineQuery({
  name: "invoiceAmounts",
  table: "invoices",
  returns: [invoices.amount],
  async resolve(_, { db }) {
    const rows = await db
      .select({ amount: invoices.amount })
      .from(invoices)
      .orderBy(invoices.id);
    return rows.map((row) => row.amount);
  },
});

const owner = defineQuery({
  name: "currentOwner",
  table: "invoices",
  returns: invoices.owner,
  async resolve(_, { user }) {
    return user.id;
  },
});

const readOnly = defineQuery({
  name: "isReadOnly",
  table: "invoices",
  returns: "Boolean!",
  async resolve(_, { db }) {
    try {
      // @ts-expect-error Force a write to verify PostgreSQL also rejects it.
      await db.update(invoices).set({ amount: 999 }).where(eq(invoices.id, 1));
      return false;
    } catch (error) {
      const cause = error instanceof Error ? error.cause : error;
      return (cause as { code?: string })?.code === "25006";
    }
  },
});

const change = defineMutation({
  name: "changeAmount",
  table: "invoices",
  input: { amount: "Int!" },
  returns: "Boolean!",
  async resolve({ amount }, { db }) {
    assert.ok(db instanceof NodePgDatabase);
    const rows = await db
      .update(invoices)
      .set({ amount })
      .where(eq(invoices.id, 1))
      .returning();
    return rows.length === 1;
  },
});

const revise = defineMutation({
  name: "reviseInvoice",
  table: "invoices",
  input: {
    id: invoices.id,
    amount: invoices.amount,
    owner: nullable(invoices.owner),
  },
  returns: { changed: "Boolean!", amount: nullable(invoices.amount) },
  onForbidden: () => ({ changed: false, amount: null }),
  async resolve({ id, amount, owner }, { db }) {
    const [row] = await db
      .update(invoices)
      .set({ amount })
      .where(eq(invoices.id, id))
      .returning({ amount: invoices.amount });
    if (owner != null)
      await db.update(invoices).set({ owner }).where(eq(invoices.id, id));
    return { changed: !!row, amount: row?.amount ?? null };
  },
});

const batch = defineMutation({
  name: "reviseAmounts",
  table: "invoices",
  input: { min: "Int!", amount: "Int!" },
  returns: [{ id: invoices.id, amount: invoices.amount }],
  onForbidden: () => [],
  async resolve({ min, amount }, { db }) {
    const rows = await db
      .update(invoices)
      .set({ amount })
      .where(gte(invoices.amount, min))
      .returning({ id: invoices.id, amount: invoices.amount });
    return rows.sort((a, b) => a.id - b.id);
  },
});

const labels = defineMutation({
  name: "returnLabels",
  table: "invoices",
  input: { label: invoices.owner },
  returns: ["String"],
  async resolve({ label }) {
    return [label, null];
  },
});

defineMutation({
  name: "invalidBatch",
  table: "invoices",
  input: { id: invoices.id },
  returns: [{ id: invoices.id }],
  // @ts-expect-error Each list item must have a numeric id.
  async resolve() {
    return [{ id: "wrong" }];
  },
  // @ts-expect-error The fallback must match the same list type.
  onForbidden: () => false,
});

const client = new Client({ connectionString });
await client.connect();
try {
  await client.query(`
    CREATE ROLE ${role} NOLOGIN NOBYPASSRLS;
    CREATE SCHEMA ${schema};
    CREATE TABLE ${schema}.invoices (id integer PRIMARY KEY, owner text NOT NULL, amount integer NOT NULL);
    INSERT INTO ${schema}.invoices VALUES (1,'a',10),(2,'a',20),(3,'b',100),
      (4,'c',2147483647),(5,'c',2147483647);
    CREATE TABLE ${schema}."Approval.Users" ("Reviewer.Id" text PRIMARY KEY);
    INSERT INTO ${schema}."Approval.Users" VALUES ('a');
    GRANT SELECT ON ${schema}."Approval.Users" TO ${role};
    GRANT USAGE ON SCHEMA ${schema} TO ${role};
    GRANT SELECT,UPDATE ON ${schema}.invoices TO ${role};
    ALTER TABLE ${schema}.invoices ENABLE ROW LEVEL SECURITY;
    CREATE POLICY own ON ${schema}.invoices USING (owner = current_setting('app.owner',true));
  `);
  const engine = createEngine({
    schema,
    dbRole: role,
    expose: ["invoices"],
    permissions: invoiceAccess.viewer(getTableColumns(invoices)),
    connectionString,
    exportSchemaSDLPath,
    plugins: [
      stats,
      grouped,
      countAbove,
      entries,
      amounts,
      owner,
      readOnly,
      change,
      revise,
      batch,
      labels,
    ],
  });
  try {
    const graphQLSchema = await engine.getSchema();
    assert.equal(
      (await readFile(exportSchemaSDLPath, "utf8")).trimEnd(),
      printSchema(graphQLSchema),
    );
    const origin = "http://localhost:5173";
    const server = await startServer({
      port: 0,
      engine,
      auth: {
        origin,
        routes: new Hono(),
        async middleware(c, next) {
          const id = c.req.header("x-test-user");
          if (!id) return c.body(null, 401);
          c.set("user", { id, role: "MEMBER" });
          await next();
        },
      },
    });
    try {
      if (!server.listening) await once(server, "listening");
      const address = server.address();
      assert(address && typeof address !== "string");
      const url = "http://127.0.0.1:" + address.port + "/graphql";
      async function request(id: string, query: string, variables = {}) {
        return fetch(url, {
          method: "POST",
          headers: {
            origin,
            "Content-Type": "application/json",
            "x-test-user": id,
          },
          body: JSON.stringify({ query, variables }),
        });
      }
      const canApprove = "{ allInvoices { nodes { viewerCanApprove } } }";
      for (const [user, expected] of [
        ["a", [true, true]],
        ["b", [false]],
      ] as const) {
        const result = await request(user, canApprove);
        assert.deepEqual(await result.json(), {
          data: {
            allInvoices: {
              nodes: expected.map((viewerCanApprove) => ({ viewerCanApprove })),
            },
          },
        });
      }
      const query = `query Stats($input: InvoiceStatsInput!) {
        invoiceStats(input:$input) { count total filtered label user role }
        upper: invoiceStats(input:{min:15,label:"high"}) { total filtered label }
        invoiceEntries { amount }
        isReadOnly
      }`;
      const [a, b] = await Promise.all([
        request("a", query, { input: { min: 0 } }),
        request("b", query, { input: { min: 101, label: null } }),
      ]);
      assert.deepEqual(await a.json(), {
        data: {
          invoiceStats: {
            count: 2,
            total: "30",
            filtered: "20",
            label: null,
            user: "a",
            role: "MEMBER",
          },
          upper: { total: "20", filtered: "20", label: "high" },
          invoiceEntries: [{ amount: 10 }, { amount: 20 }],
          isReadOnly: true,
        },
      });
      assert.deepEqual(await b.json(), {
        data: {
          invoiceStats: {
            count: 0,
            total: "0",
            filtered: "0",
            label: null,
            user: "b",
            role: "MEMBER",
          },
          upper: { total: "100", filtered: "0", label: "high" },
          invoiceEntries: [{ amount: 100 }],
          isReadOnly: true,
        },
      });
      assert.equal((await request("", query)).status, 401);
      const large = await request(
        "c",
        "{ invoiceStats(input:{min:0}) { count total } }",
      );
      assert.deepEqual(await large.json(), {
        data: { invoiceStats: { count: 2, total: "4294967294" } },
      });
      const groupedResult = await request(
        "a",
        "{ totalsByOwner { owner count total filtered } }",
      );
      assert.deepEqual(await groupedResult.json(), {
        data: {
          totalsByOwner: [
            { owner: "a", count: 2, total: "30", filtered: "20" },
          ],
        },
      });
      const sqlResults = await request(
        "a",
        `{
        populated: invoiceStats(input: {min:0}) { average highest lowest rawTotal hasRows decoded }
        empty: invoiceStats(input: {min:100}) { average highest lowest rawTotal hasRows decoded }
      }`,
      );
      const { data: sqlData, errors: sqlErrors } = await sqlResults.json();
      assert.equal(sqlErrors, undefined);
      assert.match(sqlData.populated.average, /^15(?:\.0+)?$/);
      assert.deepEqual(sqlData.populated, {
        average: sqlData.populated.average,
        highest: 20,
        lowest: 10,
        rawTotal: "30",
        hasRows: true,
        decoded: 4,
      });
      assert.deepEqual(sqlData.empty, {
        average: null,
        highest: null,
        lowest: null,
        rawTotal: null,
        hasRows: false,
        decoded: 0,
      });
      const scalarCount = await request(
        "a",
        "mutation { countAbove(input: {min: 15}) }",
      );
      assert.deepEqual(await scalarCount.json(), { data: { countAbove: 1 } });
      const optional = await request(
        "a",
        `query Entries($filter: InvoiceEntriesInput) {
          omitted: invoiceEntries { amount }
          empty: invoiceEntries(input: {}) { amount }
          explicitNull: invoiceEntries(input: null) { amount }
          variable: invoiceEntries(input: $filter) { amount }
          filtered: invoiceEntries(input: { min: 15 }) { amount }
        }`,
      );
      const all = [{ amount: 10 }, { amount: 20 }];
      assert.deepEqual(await optional.json(), {
        data: {
          omitted: all,
          empty: all,
          explicitNull: all,
          variable: all,
          filtered: [{ amount: 20 }],
        },
      });
      const scalars = await request("a", "{ currentOwner invoiceAmounts }");
      assert.deepEqual(await scalars.json(), {
        data: { currentOwner: "a", invoiceAmounts: [10, 20] },
      });
      const missing = await request("a", "{ invoiceStats { count } }");
      assert.ok((await missing.json()).errors?.length);
      const invalid = await request("a", query, { input: {} });
      assert.ok((await invalid.json()).errors?.length);
      const update = await request(
        "a",
        "mutation { changeAmount(input:{amount:25}) }",
      );
      assert.deepEqual(await update.json(), { data: { changeAmount: true } });
      const after = await request("a", "{ invoiceEntries {amount} }");
      assert.deepEqual(await after.json(), {
        data: { invoiceEntries: [{ amount: 25 }, { amount: 20 }] },
      });
      const revised = await request(
        "a",
        `mutation {
          revised: reviseInvoice(input: {id: 1, amount: 35}) { __typename changed amount }
          denied: reviseInvoice(input: {id: 1, amount: 90, owner: "b"}) { changed amount }
          returnLabels(input: {label: "first"})
        }`,
      );
      assert.deepEqual(await revised.json(), {
        data: {
          revised: {
            __typename: "ReviseInvoiceResult",
            changed: true,
            amount: 35,
          },
          denied: { changed: false, amount: null },
          returnLabels: ["first", null],
        },
      });
      const rolledBack = await request("a", "{ invoiceEntries { amount } }");
      assert.deepEqual(await rolledBack.json(), {
        data: { invoiceEntries: [{ amount: 35 }, { amount: 20 }] },
      });
      const updated = await request(
        "a",
        `mutation {
          rows: reviseAmounts(input: { min: 20, amount: 15 }) { id amount }
          empty: reviseAmounts(input: { min: 20, amount: 99 }) { id }
        }`,
      );
      assert.deepEqual(await updated.json(), {
        data: {
          rows: [
            { id: 1, amount: 15 },
            { id: 2, amount: 15 },
          ],
          empty: [],
        },
      });
      const untouched = await request("b", "{ invoiceEntries { amount } }");
      assert.deepEqual(await untouched.json(), {
        data: { invoiceEntries: [{ amount: 100 }] },
      });
    } finally {
      server.close();
    }
  } finally {
    await engine.release();
    await rm(exportSchemaSDLPath, { force: true });
  }
} finally {
  try {
    await client.query(
      `DROP SCHEMA IF EXISTS ${schema} CASCADE; DROP ROLE IF EXISTS ${role}`,
    );
  } finally {
    await client.end();
  }
}
