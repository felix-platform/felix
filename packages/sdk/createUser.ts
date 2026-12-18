import { DrizzleQueryError, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { normalizeEmail } from "../auth/email.js";
import type { AuthTables } from "./databaseAuth.js";

export type UserInput = { email: string; name?: string; role: string };

export async function createUser(
  connectionString: string,
  { users, roles, profile }: AuthTables,
  input: UserInput,
) {
  const email = normalizeEmail(input.email);
  if (!email) throw Error("Invalid --email");
  const db = drizzle(connectionString);
  try {
    const matches = await db
      .select({ id: roles.id })
      .from(roles.table)
      .where(eq(roles.code, input.role))
      .limit(2);
    if (matches.length !== 1)
      throw Error("Expected one matching role for --role");
    const [created] = await db
      .insert(users.table)
      .values({
        ...(!users.id.hasDefault && { id: crypto.randomUUID() }),
        [profile.usernameField]: email,
        name: input.name?.trim() || email,
        [profile.active]: true,
        [profile.role.via]: matches[0].id,
      })
      .onConflictDoNothing({ target: users.username })
      .returning({ id: users.id });
    if (!created) throw Error("User already registered. No changes made.");
    return created.id;
  } catch (error) {
    if (error instanceof DrizzleQueryError)
      throw Error(
        "Could not register user. Check the connection, migrations and userProfile constraints.",
        { cause: error },
      );
    throw error;
  } finally {
    await db.$client.end();
  }
}
