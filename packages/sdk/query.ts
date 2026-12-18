import { constant, context } from "postgraphile/grafast";
import { extendSchema } from "postgraphile/utils";
import { loadOneWithPgClient } from "postgraphile/@dataplan/pg";
import { createDrizzle } from "../engine/drizzle.js";
import {
  currentUser,
  typePrefix,
  fieldDefinitions,
  type Field,
  type Input,
  type Args,
  type Value,
} from "./resolver.js";

type Item = Field | Input;
type Output = Item | readonly [Item];
type Result<R extends Output> = R extends readonly [infer T extends Item]
  ? readonly Result<T>[]
  : R extends Field
    ? Value<R>
    : R extends Input
      ? { [K in keyof R]: Value<R[K]> }
      : never;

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
  const prefix = typePrefix(name);
  const inputFields = input && fieldDefinitions(input);
  const required =
    input && Object.values(input).some((type) => type.endsWith("!"));
  const argument = inputFields
    ? `(input: ${prefix}Input${required ? "!" : ""})`
    : "";
  const list = Array.isArray(returns);
  const item: Item = list ? returns[0] : returns;
  const fields = typeof item === "string" ? null : fieldDefinitions(item);
  if (fields === "") throw Error("Empty result type for " + name);
  const result = typeof item === "string" ? item : prefix + "Result!";
  return extendSchema(({ pgResources }) => {
    const resource = pgResources[table];
    if (!resource) throw Error("Unknown GraphQL resource " + table);
    return {
      typeDefs: `
        ${inputFields ? `input ${prefix}Input { ${inputFields} }` : ""}
        ${fields ? `type ${prefix}Result { ${fields} }` : ""}
        extend type Query {
          ${name}${argument}: ${list ? `[${result}]!` : result}
        }
      `,
      objects: {
        Query: {
          plans: {
            [name](_, args) {
              return loadOneWithPgClient(
                resource.executor,
                [
                  inputFields ? args.getRaw("input") : constant(null),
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
