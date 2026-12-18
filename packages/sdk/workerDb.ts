import { sql } from "drizzle-orm";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { activeUser, findUser, type AuthTables } from "./databaseAuth.js";

export function createWorkerDb(url: string, tables: AuthTables, role: string) {
  if (!/^[a-z_][a-z_0-9]*$/.test(role)) throw Error("Invalid database role");
  if (!process.env.IDP_ISSUER) throw Error("IDP_ISSUER is required");
  const issuer = new URL(process.env.IDP_ISSUER).href.replace(/\/$/, "");
  const db = drizzle(url);
  return {
    async activeUserIds() {
      const rows = await db
        .select({ id: tables.users.id })
        .from(tables.users)
        .where(activeUser(tables, issuer))
        .orderBy(tables.users.id);
      return rows.map((row) => row.id);
    },
    async asUser<T>(id: string, read: (tx: NodePgDatabase) => Promise<T>) {
      if (typeof id !== "string" || !id) throw Error("Invalid user ID");
      return db.transaction(
        async (tx) => {
          const user = await findUser(tx, tables, issuer, id);
          if (!user?.role) throw Error("Inactive or unknown user");
          await tx.execute(sql`set local role ${sql.identifier(role)}`);
          await tx.execute(
            sql`select set_config('app.owner', ${user.id}, true), set_config('app.user_role', ${user.role}, true)`,
          );
          return read(tx);
        },
        { accessMode: "read only" },
      );
    },
    close: () => db.$client.end(),
  };
}
