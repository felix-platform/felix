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

export function defineWorkflow<Args extends unknown[], Result>(options: {
  workflowName: string;
  queueName?: string;
  run: (ctx: typeof context, ...args: Args) => Promise<Result>;
}) {
  const workflow = DBOS.registerWorkflow(
    (...args: Args) => options.run(context, ...args),
    { name: options.workflowName },
  );
  return Object.assign(workflow, { queueName: options.queueName });
}
