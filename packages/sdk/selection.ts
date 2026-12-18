import { count, is, sql, sum, type SQL } from "drizzle-orm";
import { PgColumn } from "drizzle-orm/pg-core";
import {
  columnField,
  type ColumnField,
  type SupportedColumn,
} from "./fields.js";

type NumericColumn = PgColumn &
  ({ dataType: "number" | "bigint" } | { columnType: "PgNumeric" });

export const agg = {
  count(column?: PgColumn) {
    return Object.assign(count(column), { graphqlType: "Int!" } as const);
  },
  sumText(column: NumericColumn, { filter }: { filter?: SQL } = {}) {
    const condition = filter ? sql` filter (where ${filter})` : sql.empty();
    const total = sql<string>`coalesce(${sum(column)}${condition}, 0)::text`;
    return Object.assign(total, { graphqlType: "String!" } as const);
  },
};

type Aggregate = ReturnType<(typeof agg)[keyof typeof agg]>;
type Selection = Record<string, SupportedColumn | Aggregate>;
type SelectionTypes<S extends Selection> = {
  readonly [K in keyof S]: S[K] extends Aggregate
    ? S[K]["graphqlType"]
    : S[K] extends PgColumn
      ? ColumnField<S[K]>
      : never;
};

export function defineSelection<const S extends Selection>(fields: S) {
  const types = Object.fromEntries(
    Object.entries(fields).map(([key, value]) => {
      if (is(value, PgColumn)) return [key, columnField(value, key)];
      if ("graphqlType" in value) return [key, value.graphqlType];
      throw Error(`Expected a Drizzle column or Felix aggregate for ${key}`);
    }),
  ) as SelectionTypes<S>;
  return { fields, types };
}
