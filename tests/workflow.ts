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
assert.equal(generate.workflowName, "generate");
assert.equal(generate.queueName, "documents");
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
