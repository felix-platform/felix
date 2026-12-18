import { constant, context } from "postgraphile/grafast";
import { extendSchema } from "postgraphile/utils";
import { loadOneWithPgClient } from "postgraphile/@dataplan/pg";
import { createDrizzle } from "../engine/drizzle.js";
import {
  currentUser,
  resolverTypes,
  fieldDefinitions,
  type Output,
  type Input,
  type Args,
  type Result,
} from "./resolver.js";

type QueryContext = {
  db: Pick<
    ReturnType<typeof createDrizzle>,
    "select" | "selectDistinct" | "selectDistinctOn"
  >;
  user: ReturnType<typeof currentUser>;
};

export function defineQuery<
  const R extends Output,
  const I extends Input = Record<never, never>,
>({
  name,
  table,
  input,
  returns,
  resolve,
}: {
  name: string;
  table: string;
  input?: I;
  returns: R;
  resolve: (input: Args<I>, ctx: QueryContext) => Promise<Result<NoInfer<R>>>;
}): GraphileConfig.Plugin {
  const { inputType, resultType, resultDefinition } = resolverTypes(
    name,
    returns,
  );
  const inputFields = input && fieldDefinitions(input);
  const argument = inputFields?.sdl
    ? `(input: ${inputType}${inputFields.required ? "!" : ""})`
    : "";
  return extendSchema(({ pgResources }) => {
    const resource = pgResources[table];
    if (!resource) throw Error("Unknown GraphQL resource " + table);
    return {
      typeDefs: `
        ${inputFields?.sdl ? `input ${inputType} { ${inputFields.sdl} }` : ""}
        ${resultDefinition}
        extend type Query {
          ${name}${argument}: ${resultType}
        }
      `,
      objects: {
        Query: {
          plans: {
            [name](_, args) {
              return loadOneWithPgClient(
                resource.executor,
                [
                  inputFields?.sdl ? args.getRaw("input") : constant(null),
                  context(),
                ],
                async (client, requests) => {
                  await client.query({ text: "SET TRANSACTION READ ONLY" });
                  const db = createDrizzle(client);
                  return Promise.all(
                    requests.map(([raw, ctx]) =>
                      resolve((raw ?? {}) as Args<I>, {
                        db,
                        user: currentUser(ctx),
                      }),
                    ),
                  );
                },
              );
            },
          },
        },
      },
    };
  });
}
