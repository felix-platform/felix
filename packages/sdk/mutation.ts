import type { Workflow } from "./workflow.js";
import { context } from "postgraphile/grafast";
import { extendSchema } from "postgraphile/utils";
import { sideEffectWithPgClient } from "postgraphile/@dataplan/pg";
import { createDrizzle } from "../engine/drizzle.js";

type Scalar = {
  Boolean: boolean;
  Int: number;
  Float: number;
  String: string;
  UUID: string;
  Date: string;
};
type Field = keyof Scalar | `${keyof Scalar}!`;
type Value<F extends Field> = F extends `${infer S extends keyof Scalar}!`
  ? Scalar[S]
  : F extends keyof Scalar
    ? Scalar[F] | null
    : never;
type Input = Record<string, Field>;
type Args<I extends Input> = {
  [K in keyof I as I[K] extends keyof Scalar ? never : K]: Value<I[K]>;
} & {
  [K in keyof I as I[K] extends keyof Scalar ? K : never]?: Value<I[K]>;
};

type MutationContext = {
  db: ReturnType<typeof createDrizzle>;
  user: { id: string; role: string };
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

export function defineMutation<const I extends Input, R extends Field>({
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
  resolve: (input: Args<I>, ctx: MutationContext) => Promise<Value<R>>;
  onForbidden?: () => Value<R>;
}): GraphileConfig.Plugin {
  const type = name.charAt(0).toUpperCase() + name.slice(1) + "Input";
  const fields = Object.entries(input)
    .map(([key, field]) => key + ": " + field)
    .join("\n");
  return extendSchema(({ pgResources }) => {
    const resource = pgResources[table];
    if (!resource) throw Error("Unknown GraphQL resource " + table);
    return {
      typeDefs: `
        input ${type} { ${fields} }
        extend type Mutation { ${name}(input: ${type}!): ${returns} }
      `,
      objects: {
        Mutation: {
          plans: {
            [name](_, args) {
              return sideEffectWithPgClient(
                resource.executor,
                [args.getRaw("input"), context()],
                async (client, [raw, ctx]) => {
                  const id = ctx.pgSettings?.["app.owner"];
                  const role = ctx.pgSettings?.["app.user_role"];
                  if (!id || !role) throw Error("Authentication required");
                  try {
                    return await client.withTransaction(async (tx) =>
                      resolve(raw as Args<I>, {
                        db: createDrizzle(tx),
                        user: { id, role },
                        async enqueue(workflow, ...args) {
                          if (!ctx.dbos) throw Error("DBOS client unavailable");
                          await ctx.dbos.enqueueInTransaction(
                            tx.rawClient,
                            {
                              workflowName: workflow.workflowName,
                              queueName: workflow.queueName,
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
