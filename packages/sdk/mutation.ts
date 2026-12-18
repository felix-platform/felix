import type { Workflow } from "./workflow.js";
import { context } from "postgraphile/grafast";
import { extendSchema } from "postgraphile/utils";
import { sideEffectWithPgClient } from "postgraphile/@dataplan/pg";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import {
  currentUser,
  resolverTypes,
  fieldDefinitions,
  type Output,
  type Input,
  type Args,
  type Result,
} from "./resolver.js";

type MutationContext = {
  db: Omit<NodePgDatabase, "transaction">;
  user: ReturnType<typeof currentUser>;
  enqueue<A extends unknown[]>(
    workflow: Workflow<A, unknown>,
    ...args: NoInfer<A>
  ): Promise<void>;
};

function isForbidden(error: unknown) {
  const cause = error instanceof Error ? (error.cause ?? error) : error;
  return (
    typeof cause === "object" &&
    cause !== null &&
    "code" in cause &&
    cause.code === "42501"
  );
}

export function defineMutation<const I extends Input, const R extends Output>({
  name,
  table,
  input,
  returns,
  resolve,
  onForbidden,
}: {
  name: string;
  table: string;
  input: I;
  returns: R;
  resolve: (
    input: Args<I>,
    ctx: MutationContext,
  ) => Promise<Result<NoInfer<R>>>;
  onForbidden?: () => Result<NoInfer<R>>;
}): GraphileConfig.Plugin {
  const { inputType, resultType, resultDefinition } = resolverTypes(
    name,
    returns,
  );
  const fields = fieldDefinitions(input);
  return extendSchema(({ pgResources }) => {
    const resource = pgResources[table];
    if (!resource) throw Error("Unknown GraphQL resource " + table);
    return {
      typeDefs: `
        input ${inputType} { ${fields.sdl} }
        ${resultDefinition}
        extend type Mutation { ${name}(input: ${inputType}!): ${resultType} }
      `,
      objects: {
        Mutation: {
          plans: {
            [name](_, args) {
              return sideEffectWithPgClient(
                resource.executor,
                [args.getRaw("input"), context()],
                async (client, [raw, ctx]) => {
                  const user = currentUser(ctx);
                  try {
                    return await client.withTransaction(async (tx) =>
                      resolve(raw as Args<I>, {
                        db: drizzle(tx.rawClient),
                        user,
                        async enqueue(workflow, ...args) {
                          if (!ctx.dbos) throw Error("DBOS client unavailable");
                          await ctx.dbos.enqueueInTransaction(
                            tx.rawClient,
                            {
                              workflowName: workflow.name,
                              queueName: workflow.queue,
                              workflowID: workflow.workflowId?.(...args),
                            },
                            ...args,
                          );
                        },
                      }),
                    );
                  } catch (error) {
                    if (onForbidden && isForbidden(error)) return onForbidden();
                    throw error;
                  }
                },
              );
            },
          },
        },
      },
    };
  });
}
