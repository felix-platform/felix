import type { PgClient } from "postgraphile/@dataplan/pg";
import { drizzle } from "drizzle-orm/pg-proxy";

export function transactionDb(client: PgClient) {
  return drizzle(async (text, values, method) => {
    const { rows } = await client.query({
      text,
      values,
      arrayMode: method === "all",
    });
    return { rows: [...rows] };
  });
}
