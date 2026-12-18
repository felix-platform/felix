import { and, eq } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { createAuth } from "../auth/index.js";
import type { resolveAuthTables } from "./tableRegistry.js";

export type AuthTables = ReturnType<typeof resolveAuthTables>;
export type AuthConfig = {
  appId: string;
  registrationMessage?: string;
  users: string;
  roles: string;
};

export function activeUser({ users }: AuthTables, issuer: string) {
  return and(eq(users.active, true), eq(users.issuer, issuer));
}

export async function findUser(
  db: NodePgDatabase,
  tables: AuthTables,
  issuer: string,
  id: string,
) {
  const { users, roles } = tables;
  const [user] = await db
    .select({ id: users.id, name: users.name, role: roles.code })
    .from(users)
    .innerJoin(roles, eq(users.roleId, roles.id))
    .where(and(eq(users.id, id), activeUser(tables, issuer)));
  return user;
}

export function databaseAuth(
  { appId, registrationMessage }: AuthConfig,
  tables: AuthTables,
  db: NodePgDatabase,
) {
  const { users } = tables;
  return createAuth({
    appId,
    registrationMessage:
      registrationMessage ?? "利用登録が必要です。管理者に連絡してください。",
    async findIdentity(issuer, subject) {
      const [user] = await db
        .select({ id: users.id })
        .from(users)
        .where(and(activeUser(tables, issuer), eq(users.subject, subject)));
      return user?.id;
    },
    findUser: (issuer, id) => findUser(db, tables, issuer, id),
  });
}
