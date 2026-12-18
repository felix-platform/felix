import { DBOS } from "@dbos-inc/dbos-sdk";

const context = {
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

export const register = Symbol("registerWorkflow");

export type Workflow<A extends unknown[], R> = ((...args: A) => Promise<R>) & {
  readonly workflowName: string;
  readonly queueName: string;
  readonly workflowId?: (...args: A) => string;
  [register](): (...args: A) => Promise<R>;
};

export function defineWorkflow<A extends unknown[], R>(
  options: (
    | { name: string; queue: string }
    | { workflowName: string; queueName: string }
  ) & {
    workflowId?: NoInfer<(...args: A) => string>;
    run: (ctx: typeof context, ...args: A) => Promise<R>;
  },
): Workflow<A, R> {
  const workflowName = "name" in options ? options.name : options.workflowName;
  const queueName = "name" in options ? options.queue : options.queueName;
  let registered: ((...args: A) => Promise<R>) | undefined;
  return Object.assign(
    (...args: A) => {
      if (!registered) throw Error(workflowName + " must run in a worker");
      return registered(...args);
    },
    {
      workflowName,
      queueName,
      workflowId: options.workflowId,
      [register]() {
        return (registered ??= DBOS.registerWorkflow(
          (...args: A) => options.run(context, ...args),
          { name: workflowName },
        ));
      },
    },
  );
}
