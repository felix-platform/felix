import { DrizzleQueryError, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { clientCredentialsGrant } from "openid-client";
import { createClient, getIssuer } from "../auth/oidc.js";
import type { AuthTables } from "./databaseAuth.js";

type Account = { subject: string; name: string };
export type UserInput = { role: string } & (
  Account | { email: string; name?: string }
);

async function findAccount(issuer: string, input: string): Promise<Account> {
  const email = input.trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    throw Error("Invalid --email");
  const client = createClient(issuer, process.env);
  const { access_token } = await clientCredentialsGrant(client, {
    scope: "environment.read",
  }).catch(() => {
    throw Error(
      "Cannot read Felix IdP. Check client credentials and environment.read access.",
    );
  });
  const signal = AbortSignal.timeout(10000);
  let match: Account | undefined;
  for (let page = 1; ; page++) {
    const url = new URL(issuer + "/api/v1/users");
    url.searchParams.set("q", email);
    url.searchParams.set("page", String(page));
    const response = await fetch(url, {
      headers: { Authorization: "Bearer " + access_token },
      redirect: "error",
      signal,
    });
    if (!response.ok)
      throw Error(
        "Felix IdP user lookup failed (HTTP " + response.status + ")",
      );
    const directory = await response.json().catch(() => null);
    if (
      !Array.isArray(directory?.accounts) ||
      typeof directory.hasMore !== "boolean"
    )
      throw Error("Unexpected Felix IdP user directory response");
    for (const account of directory.accounts) {
      if (
        typeof account?.email !== "string" ||
        account.email.toLowerCase() !== email
      )
        continue;
      if (match)
        throw Error(
          "Multiple IdP accounts match. Use --subject with a verified ID.",
        );
      if (account.disabledAt !== null) throw Error("IdP account is disabled");
      if (account.provider !== "password")
        throw Error("For external accounts use --subject with a verified ID.");
      if (typeof account.id !== "string" || !account.id.trim())
        throw Error("Missing IdP subject");
      match = {
        subject: account.id,
        name:
          (typeof account.name === "string" && account.name.trim()) || email,
      };
    }
    if (!directory.hasMore) break;
  }
  if (!match)
    throw Error("No matching account. Create the user in Felix IdP first.");
  return match;
}

export async function createUser(
  connectionString: string,
  { users, roles, profile }: AuthTables,
  input: UserInput,
) {
  const issuer = getIssuer(process.env);
  const account =
    "email" in input ? await findAccount(issuer, input.email) : input;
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
        [profile.identity.iss]: issuer,
        [profile.identity.sub]: account.subject,
        name: input.name?.trim() || account.name,
        [profile.active]: true,
        [profile.role.via]: matches[0].id,
      })
      .onConflictDoNothing({ target: [users.issuer, users.subject] })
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
