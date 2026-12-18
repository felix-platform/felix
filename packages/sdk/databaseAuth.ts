import { and, eq } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { createAuth, type providers } from "../auth/index.js";
import type { resolveAuthTables, UserProfile } from "./tableRegistry.js";

export type AuthTables = ReturnType<typeof resolveAuthTables>;
export type AuthConfig = {
  provider: keyof typeof providers;
  userProfile: UserProfile;
  registrationMessage?: string;
};

function activeUser({ users }: AuthTables, issuer: string) {
  return and(eq(users.active, true), eq(users.issuer, issuer));
}

export function databaseAuth(
  appId: string,
  { provider, registrationMessage }: AuthConfig,
  tables: AuthTables,
  db: NodePgDatabase,
) {
  const { users, roles } = tables;
  return createAuth({
    appId,
    provider,
    registrationMessage:
      registrationMessage ?? "利用登録が必要です。管理者に連絡してください。",
    async findIdentity(issuer, subject) {
      const matches = await db
        .select({ id: users.id })
        .from(users.table)
        .where(and(activeUser(tables, issuer), eq(users.subject, subject)))
        .limit(2);
      return matches.length === 1 ? matches[0].id : undefined;
    },
    async findUser(issuer, id) {
      const [user] = await db
        .select({ id: users.id, name: users.name, role: roles.code })
        .from(users.table)
        .innerJoin(roles.table, eq(users.roleId, roles.id))
        .where(and(eq(users.id, id), activeUser(tables, issuer)));
      return user?.role ? user : undefined;
    },
  });
}
