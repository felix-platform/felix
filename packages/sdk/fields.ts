import { getTableUniqueName, is } from "drizzle-orm";
import { PgColumn } from "drizzle-orm/pg-core";

export type Scalar = {
  Boolean: boolean;
  Int: number;
  Float: number;
  String: string;
  UUID: string;
  Date: string;
};
type ScalarField = keyof Scalar | `${keyof Scalar}!`;

export type ScalarValue<F> = F extends `${infer S extends keyof Scalar}!`
  ? Scalar[S]
  : F extends keyof Scalar
    ? Scalar[F] | null
    : never;

const scalars = {
  PgUUID: "UUID",
  PgBoolean: "Boolean",
  PgInteger: "Int",
  PgSmallInt: "Int",
  PgSerial: "Int",
  PgSmallSerial: "Int",
  PgReal: "Float",
  PgDoublePrecision: "Float",
  PgText: "String",
  PgVarchar: "String",
  PgChar: "String",
  PgDate: "Date",
  PgDateString: "Date",
  PgTimestamp: "String",
  PgTimestampString: "String",
} as const satisfies Record<string, keyof Scalar>;

type Scalars = typeof scalars;
export type SupportedColumn = PgColumn & { columnType: keyof Scalars };
export type Field = ScalarField | SupportedColumn;
export type FieldType<F extends Field> = F extends SupportedColumn
  ? `${Scalars[F["columnType"]]}${F["_"]["notNull"] extends true ? "!" : ""}`
  : F;

export function fieldType(field: Field, key?: string) {
  if (typeof field === "string") return field;
  if (!is(field, PgColumn))
    throw Error(
      "Expected a Drizzle column or GraphQL scalar" +
        (key ? " for " + key : ""),
    );
  const scalar = scalars[field.columnType];
  if (!scalar)
    throw Error(
      `Unsupported column type ${field.columnType} for ${getTableUniqueName(field.table)}.${key ?? field.name}`,
    );
  return field.notNull ? scalar + "!" : scalar;
}

type Nullable<T> = T extends `${infer Name}!` ? Name : T;

export function nullable<F extends Field>(field: F) {
  return fieldType(field).replace(/!$/, "") as Nullable<FieldType<F>>;
}
