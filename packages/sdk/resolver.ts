import { assertName } from "graphql";

type Scalar = {
  Boolean: boolean;
  Int: number;
  Float: number;
  String: string;
  UUID: string;
  Date: string;
};
export type Field = keyof Scalar | `${keyof Scalar}!`;
export type Value<F extends Field> =
  F extends `${infer S extends keyof Scalar}!`
    ? Scalar[S]
    : F extends keyof Scalar
      ? Scalar[F] | null
      : never;
export type Input = Record<string, Field>;
export type Args<I extends Input> = {
  [K in keyof I as I[K] extends keyof Scalar ? never : K]: Value<I[K]>;
} & {
  [K in keyof I as I[K] extends keyof Scalar ? K : never]?: Value<I[K]>;
};

type Item = Field | Input;
export type Output = Item | readonly [Item];
export type Result<R extends Output> = R extends readonly [infer T extends Item]
  ? readonly Result<T>[]
  : R extends Field
    ? Value<R>
    : R extends Input
      ? { [K in keyof R]: Value<R[K]> }
      : never;

export function resolverTypes(name: string, returns: Output) {
  assertName(name);
  const prefix = name.charAt(0).toUpperCase() + name.slice(1);
  const list = Array.isArray(returns);
  if (list && returns.length !== 1)
    throw Error("Expected one list item type for " + name);
  const item: Item = list ? returns[0] : returns;
  const fields = typeof item === "string" ? null : fieldDefinitions(item);
  if (fields === "") throw Error("Empty result type for " + name);
  const type = typeof item === "string" ? item : prefix + "Result!";
  return {
    inputType: prefix + "Input",
    resultType: list ? `[${type}]!` : type,
    resultDefinition: fields ? `type ${prefix}Result { ${fields} }` : "",
  };
}

export function fieldDefinitions(fields: Input) {
  return Object.entries(fields)
    .map(([key, field]) => assertName(key) + ": " + field)
    .join("\n");
}

export function currentUser(ctx: Grafast.Context) {
  const id = ctx.pgSettings?.["app.owner"];
  const role = ctx.pgSettings?.["app.user_role"];
  if (!id || !role || !ctx.pgSettings?.role)
    throw Error("Authentication required");
  return { id, role };
}
