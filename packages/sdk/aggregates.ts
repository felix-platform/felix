import { count, sql, sum, type SQL } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";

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

export type Aggregate = ReturnType<(typeof agg)[keyof typeof agg]>;
