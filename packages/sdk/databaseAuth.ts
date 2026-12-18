import { and, eq } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import {
  createAuth,
  type providers,
  type VerifiedClaims,
} from "../auth/index.js";
import type { resolveAuthTables, UserProfile } from "./tableRegistry.js";

export type AuthTables = ReturnType<typeof resolveAuthTables>;
export type AuthConfig = {
  provider: keyof typeof providers;
  userProfile: UserProfile;
  registrationMessage?: string;
  hooks?: {
    beforeLogin?: (context: {
      claims: VerifiedClaims;
      db: Omit<NodePgDatabase, "transaction">;
      tables: AuthTables;
    }) => Promise<void>;
  };
};

export function databaseAuth(
  appId: string,
  { provider, registrationMessage, hooks }: AuthConfig,
  tables: AuthTables,
  db: NodePgDatabase,
) {
  const { users, roles } = tables;
  const beforeLogin = hooks?.beforeLogin;
  return createAuth({
    appId,
    provider,
    registrationMessage:
      registrationMessage ?? "利用登録が必要です。管理者に連絡してください。",
    beforeLogin:
      beforeLogin &&
      ((claims) =>
        db.transaction((tx) => beforeLogin({ claims, db: tx, tables }))),
    async findIdentity(email) {
      const matches = await db
        .select({ id: users.id, role: roles.code })
        .from(users.table)
        .innerJoin(roles.table, eq(users.roleId, roles.id))
        .where(and(eq(users.active, true), eq(users.username, email)))
        .limit(2);
      return matches.length === 1 && matches[0].role
        ? matches[0].id
        : undefined;
    },
    async findUser(id) {
      const [current] = await db
        .select({
          username: users.username,
          user: { id: users.id, name: users.name, role: roles.code },
        })
        .from(users.table)
        .innerJoin(roles.table, eq(users.roleId, roles.id))
        .where(and(eq(users.id, id), eq(users.active, true)));
      return current?.user.role ? current : undefined;
    },
  });
}
