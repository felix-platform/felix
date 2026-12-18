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

export function typePrefix(name: string) {
  assertName(name);
  return name.charAt(0).toUpperCase() + name.slice(1);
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
