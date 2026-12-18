import { is } from "drizzle-orm";
import { PgColumn } from "drizzle-orm/pg-core";
import { assertName } from "graphql";
import {
  fieldType,
  type Field,
  type FieldType,
  type Scalar,
} from "./fields.js";

type ScalarValue<F> = F extends `${infer S extends keyof Scalar}!`
  ? Scalar[S]
  : F extends keyof Scalar
    ? Scalar[F] | null
    : never;
type Value<F extends Field> = ScalarValue<FieldType<F>>;
export type Input = Record<string, Field>;
export type Args<I extends Input> = {
  [K in keyof I as FieldType<I[K]> extends keyof Scalar ? never : K]: Value<
    I[K]
  >;
} & {
  [K in keyof I as FieldType<I[K]> extends keyof Scalar ? K : never]?: Value<
    I[K]
  >;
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
  const scalar = typeof item === "string" || is(item, PgColumn);
  const fields = scalar ? null : fieldDefinitions(item).sdl;
  if (fields === "") throw Error("Empty result type for " + name);
  const type = scalar ? fieldType(item) : prefix + "Result!";
  return {
    inputType: prefix + "Input",
    resultType: list ? `[${type}]!` : type,
    resultDefinition: fields ? `type ${prefix}Result { ${fields} }` : "",
  };
}

export function fieldDefinitions(fields: Input) {
  const entries = Object.entries(fields).map(([key, field]) => [
    assertName(key),
    fieldType(field, key),
  ]);
  return {
    sdl: entries.map(([key, type]) => key + ": " + type).join("\n"),
    required: entries.some(([, type]) => type.endsWith("!")),
  };
}

export function currentUser(ctx: Grafast.Context) {
  const id = ctx.pgSettings?.["app.owner"];
  const role = ctx.pgSettings?.["app.user_role"];
  if (!id || !role || !ctx.pgSettings?.role)
    throw Error("Authentication required");
  return { id, role };
}
