import type { createWorkerDb } from "./workerDb.js";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { DBOS } from "@dbos-inc/dbos-sdk";

const steps = {
  step<T>(name: string, action: () => Promise<T>, { maxAttempts = 1 } = {}) {
    if (!Number.isSafeInteger(maxAttempts) || maxAttempts < 1)
      throw Error("maxAttempts must be a positive integer");
    return DBOS.runStep(action, {
      name,
      retriesAllowed: maxAttempts > 1,
      maxAttempts,
    });
  },
  info(message: string) {
    DBOS.logger.info(message);
  },
};

export function workflowContext(db: ReturnType<typeof createWorkerDb>) {
  return {
    ...steps,
    activeUserIds(name = "activeUserIds") {
      return steps.step(name, db.activeUserIds);
    },
    asUser<T>(
      id: string,
      read: (tx: NodePgDatabase) => Promise<T>,
      { name = "asUser", maxAttempts = 1 } = {},
    ) {
      return steps.step(name, () => db.asUser(id, read), { maxAttempts });
    },
  };
}

export type WorkflowContext = ReturnType<typeof workflowContext>;
export const register = Symbol("registerWorkflow");

export type Workflow<A extends unknown[], R> = ((...args: A) => Promise<R>) & {
  readonly queue: string;
  readonly workflowId?: (...args: A) => string;
  [register](ctx: WorkflowContext): (...args: A) => Promise<R>;
};

export function isWorkflow(
  value: unknown,
): value is Workflow<never[], unknown> {
  return typeof value === "function" && register in value;
}

export function defineWorkflow<A extends unknown[], R>({
  name,
  queue,
  workflowId,
  run,
}: {
  name: string;
  queue: string;
  workflowId?: NoInfer<(...args: A) => string>;
  run: (ctx: WorkflowContext, ...args: A) => Promise<R>;
}): Workflow<A, R> {
  if (!name?.trim() || !queue?.trim())
    throw Error("Workflow name and queue are required");
  let registered: ((...args: A) => Promise<R>) | undefined;
  const invoke = (...args: A) => {
    if (!registered) throw Error(name + " must run in a worker");
    return registered(...args);
  };
  Object.defineProperty(invoke, "name", { value: name });
  return Object.assign(invoke, {
    queue,
    workflowId,
    [register](ctx: WorkflowContext) {
      return (registered ??= DBOS.registerWorkflow(
        (...args: A) => run(ctx, ...args),
        { name },
      ));
    },
  });
}
