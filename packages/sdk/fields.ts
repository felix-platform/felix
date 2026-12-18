import { getTableUniqueName, is, SQL } from "drizzle-orm";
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

const scalarFields = new Set<string>(
  Object.values(scalars).flatMap((name) => [name, name + "!"]),
);

type SqlField<T> = unknown extends T
  ? ScalarField
  : {
      [F in ScalarField]: [T] extends [ScalarValue<F>] ? F : never;
    }[ScalarField];

export type TypedSql<F extends ScalarField = ScalarField> = SQL<
  ScalarValue<F>
> & {
  readonly graphqlType: F;
};

export function typedSql<T, const F extends SqlField<T>>(
  expression: SQL<T>,
  graphqlType: F,
): TypedSql<F> {
  if (!is(expression, SQL))
    throw Error("typedSql expects a Drizzle SQL expression");
  if (!scalarFields.has(graphqlType))
    throw Error("Unsupported GraphQL scalar " + graphqlType);
  return Object.assign(new SQL<ScalarValue<F>>([]), expression, {
    queryChunks: [...expression.queryChunks],
    graphqlType,
  });
}

export function sqlFieldType(field: TypedSql, key?: string) {
  if (!scalarFields.has(field.graphqlType))
    throw Error("Expected typedSql()" + (key ? " for " + key : ""));
  return field.graphqlType;
}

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
