import { register, workflowContext } from "../dist/sdk/workflow.js";
import { drizzle } from "drizzle-orm/node-postgres";
import assert from "node:assert/strict";
import { mock } from "node:test";
import { DBOS } from "@dbos-inc/dbos-sdk";
import { defineMutation, defineWorkflow } from "@felix/sdk";

const registration = mock.method(DBOS, "registerWorkflow");
const generate = defineWorkflow({
  name: "generate",
  queue: "documents",
  async run(_ctx, id: string, copies: number) {
    return { id, copies };
  },
  workflowId: (id) => "document-" + id,
});

assert.equal(registration.mock.callCount(), 0);
assert.equal(generate.name, "generate");
assert.equal(generate.queue, "documents");
assert.equal(generate.workflowId?.("a", 1), "document-a");
assert.throws(() => generate("a", 1), /worker/);
mock.restoreAll();

defineMutation({
  name: "print",
  table: "documents",
  input: { id: "UUID!" },
  returns: "Boolean!",
  async resolve({ id }, ctx) {
    await ctx.enqueue(generate, id, 1);
    // @ts-expect-error Missing copy count
    await ctx.enqueue(generate, id);
    // @ts-expect-error Copy count must be numeric
    await ctx.enqueue(generate, id, "1");
    return true;
  },
});

assert.throws(
  () =>
    defineWorkflow({
      // @ts-expect-error The old workflowName/queueName format is unsupported.
      workflowName: "legacy",
      queueName: "legacy",
      async run() {},
    }),
  /name and queue/,
);

const report = defineWorkflow({
  name: "report",
  queue: generate.queue,
  async run(ctx, id: string) {
    return ctx.asUser(id, async (tx) => {
      assert.equal(typeof tx.select, "function");
      return 42;
    });
  },
});
mock.method(DBOS, "registerWorkflow", (fn: unknown) => fn);
mock.method(DBOS, "runStep", (fn: () => Promise<unknown>) => fn());
const ctx = workflowContext({
  async activeUserIds() {
    return ["u1"];
  },
  async asUser(id, read) {
    assert.equal(id, "u1");
    return read(drizzle.mock());
  },
  async close() {},
});
report[register](ctx);
const [id] = await ctx.activeUserIds();
const result: number = await report(id);
assert.equal(result, 42);
mock.restoreAll();
