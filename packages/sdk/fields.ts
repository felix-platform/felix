import { getTableColumns, getTableUniqueName } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import type { Field } from "./resolver.js";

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
} as const satisfies Record<string, Field>;

type Scalars = typeof scalars;
type Fields<C extends PgTable["_"]["columns"]> = {
  readonly [
    K in keyof C as C[K]["columnType"] extends keyof Scalars ? K : never
  ]: `${Scalars[C[K]["columnType"] & keyof Scalars]}${C[K]["_"]["notNull"] extends true ? "!" : ""}`;
};

export function fieldsOf<T extends PgTable>(table: T) {
  const fields = {};
  for (const [key, column] of Object.entries(getTableColumns(table))) {
    Object.defineProperty(fields, key, {
      enumerable: true,
      get() {
        const scalar = scalars[column.columnType as keyof Scalars];
        if (!scalar)
          throw Error(
            `Unsupported column type ${column.columnType} for ${getTableUniqueName(table)}.${key}`,
          );
        return column.notNull ? scalar + "!" : scalar;
      },
    });
  }
  return fields as Fields<T["_"]["columns"]>;
}

type Nullable<F extends Field> = F extends `${infer Name}!` ? Name : F;

export function nullable<F extends Field>(field: F) {
  return field.replace(/!$/, "") as Nullable<F>;
}
