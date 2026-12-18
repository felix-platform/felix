import { and, eq, ne, sql } from "drizzle-orm";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import type { AuthTables } from "./databaseAuth.js";

export function createWorkerDb(url: string, tables: AuthTables, role: string) {
  if (!/^[a-z_][a-z_0-9]*$/.test(role)) throw Error("Invalid database role");
  const { users, roles } = tables;
  const db = drizzle(url);
  const active = and(eq(users.active, true), ne(roles.code, ""));
  const joinRole = eq(users.roleId, roles.id);
  return {
    async activeUserIds() {
      const rows = await db
        .select({ id: users.id })
        .from(users.table)
        .innerJoin(roles.table, joinRole)
        .where(active)
        .orderBy(users.id);
      return rows.map((row) => row.id);
    },
    async asUser<T>(id: string, read: (tx: NodePgDatabase) => Promise<T>) {
      if (typeof id !== "string" || !id) throw Error("Invalid user ID");
      return db.transaction(
        async (tx) => {
          const [user] = await tx
            .select({ id: users.id, role: roles.code })
            .from(users.table)
            .innerJoin(roles.table, joinRole)
            .where(and(eq(users.id, id), active));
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
