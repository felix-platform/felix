import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import {
  databaseAuth,
  type AuthConfig,
  type AuthTables,
} from "../dist/sdk/databaseAuth.js";

export async function verifyLogin(
  auth: AuthConfig,
  tables: AuthTables,
  db: NodePgDatabase,
) {
  const issuer = process.env.IDP_ISSUER!;
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const jwk = await exportJWK(publicKey);
  const originalFetch = globalThis.fetch;
  let token = "";
  const standard = databaseAuth("portal", auth, tables, db).routes;
  const calls: string[] = [];
  const hooked = databaseAuth(
    "portal",
    {
      ...auth,
      hooks: {
        async beforeLogin({ claims, db, tables: { users, profile } }) {
          calls.push(claims.sub);
          await db
            .insert(users.table)
            .values({
              id: "login-" + claims.sub,
              name: claims.name,
              [profile.identity.iss]: claims.iss,
              [profile.identity.sub]: claims.sub,
              [profile.active]: true,
              [profile.role.via]: 1,
            })
            .onConflictDoNothing({ target: [users.issuer, users.subject] });
          if (claims.sub === "blocked") throw Error("private reason");
        },
      },
    },
    tables,
    db,
  ).routes;

  async function login(routes: typeof hooked, sub: string, valid = true) {
    const start = await routes.request("/login");
    const url = new URL(start.headers.get("location")!);
    const cookie = start.headers.get("set-cookie")!.split(";")[0];
    token = await new SignJWT({
      name: "New",
      nonce: url.searchParams.get("nonce"),
    })
      .setProtectedHeader({ alg: "RS256", kid: "test" })
      .setIssuer(issuer)
      .setSubject(sub)
      .setAudience(process.env.IDP_CLIENT_ID!)
      .setIssuedAt()
      .setExpirationTime("1m")
      .sign(valid ? privateKey : (await generateKeyPair("RS256")).privateKey);
    return routes.request(
      "/callback?code=test&state=" + url.searchParams.get("state"),
      { headers: { cookie } },
    );
  }

  globalThis.fetch = async (input) => {
    if (String(input) === issuer + "/jwks")
      return Response.json({ keys: [{ ...jwk, kid: "test", alg: "RS256" }] });
    assert.equal(input, issuer + "/token");
    return Response.json({
      token_type: "Bearer",
      access_token: "test",
      id_token: token,
    });
  };
  const { users } = tables;
  try {
    assert.equal((await login(standard, "new")).status, 403);
    assert.equal((await login(standard, "001")).status, 302);
    assert.equal((await login(hooked, "bad", false)).status, 401);
    assert.deepEqual(calls, []);
    const blocked = await login(hooked, "blocked");
    assert.equal(blocked.status, 403);
    assert.doesNotMatch(await blocked.text(), /private reason/);
    assert.doesNotMatch(
      blocked.headers.get("set-cookie")!,
      /portal_session=[^;]/,
    );
    assert.equal(await db.$count(users.table, eq(users.subject, "blocked")), 0);
    assert.equal((await login(hooked, "002")).status, 403);
    const first = await login(hooked, "new");
    assert.equal(first.status, 302);
    const cookie = first.headers
      .getSetCookie()
      .find((value) => /^portal_session=[^;]/.test(value))!
      .split(";")[0];
    const me = await hooked.request("/me", { headers: { cookie } });
    assert.deepEqual(await me.json(), {
      id: "login-new",
      name: "New",
      role: "EDITOR",
    });
    assert.equal((await login(hooked, "new")).status, 302);
    assert.equal(await db.$count(users.table, eq(users.subject, "new")), 1);
    assert.deepEqual(calls, ["blocked", "002", "new", "new"]);
  } finally {
    globalThis.fetch = originalFetch;
    await db.delete(users.table).where(eq(users.id, "login-new"));
  }
}
