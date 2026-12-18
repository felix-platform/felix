import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { join } from "node:path";
import { text } from "node:stream/consumers";
import { promisify } from "node:util";
import type { Client } from "pg";

export async function verifyUserCreate(client: Client) {
  const email = "alice@example.org";
  const alice = {
    id: "alice",
    name: "Alice",
    email,
    provider: "password",
    disabledAt: null,
  };
  const secret = randomBytes(24).toString("hex");
  const basic = Buffer.from("portal:" + secret).toString("base64");
  const server = createServer(async (req, res) => {
    const url = new URL(req.url!, "http://localhost");
    res.setHeader("Content-Type", "application/json");
    if (req.method === "POST" && url.pathname === "/oidc/token") {
      const params = new URLSearchParams(await text(req));
      if (
        req.headers.authorization === "Basic " + basic &&
        params.get("grant_type") === "client_credentials" &&
        params.get("scope") === "environment.read"
      )
        return res.end(
          JSON.stringify({ access_token: "read-only", token_type: "Bearer" }),
        );
    }
    if (
      req.method === "GET" &&
      url.pathname === "/oidc/api/v1/users" &&
      req.headers.authorization === "Bearer read-only"
    ) {
      const q = url.searchParams.get("q");
      const page = url.searchParams.get("page");
      const match = { ...alice, email: q };
      const unrelated = { ...alice, email: "other-" + email };
      const results = new Map<string, unknown>([
        ["ambiguous@example.org", { ...match, id: page }],
        ["disabled@example.org", { ...match, disabledAt: "2025-01-01" }],
        ["external@example.org", { ...match, provider: "google" }],
        [email, page === "2" ? alice : unrelated],
      ]);
      const accounts = [results.get(q ?? "") ?? unrelated];
      return res.end(JSON.stringify({ accounts, hasMore: page === "1" }));
    }
    res.writeHead(403).end();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert(address && typeof address === "object");
  const issuer = "http://127.0.0.1:" + address.port + "/oidc";
  const create = (...args: string[]) =>
    promisify(execFile)(
      process.execPath,
      [
        join(import.meta.dirname, "../dist/sdk/cli.js"),
        "user",
        "create",
        "--config",
        join(import.meta.dirname, "felix.config.ts"),
        ...args,
      ],
      {
        env: {
          NODE_ENV: "test",
          FELIX_TEST_DATABASE_URL: process.env.FELIX_TEST_DATABASE_URL,
          IDP_ISSUER: issuer + "/",
          ...(args.includes("--email") && {
            IDP_CLIENT_ID: "portal",
            IDP_CLIENT_SECRET: secret,
          }),
        },
        timeout: 15000,
      },
    );
  const register = (address: string) =>
    create("--role", "EDITOR", "--email", address);
  const byId = ["--subject", "manual", "--name", "Manual"];
  const rows = async () =>
    (
      await client.query(
        "SELECT name, subject_id, team_key, enabled FROM felix_config_test.members WHERE oidc_issuer=$1 ORDER BY subject_id",
        [issuer],
      )
    ).rows;
  try {
    await assert.rejects(create("--email", email), /felix user create/);
    await assert.rejects(
      create(...byId, "--email", email, "--role", "EDITOR"),
      /felix user create/,
    );
    await assert.rejects(
      create(...byId, "--role", "EDITOR", "--role", "ADMIN"),
      /felix user create/,
    );
    await assert.rejects(create(...byId, "--role", "unknown"), /matching role/);
    await assert.rejects(register("invalid"), /Invalid --email/);
    await assert.rejects(
      register("unknown@example.org"),
      /No matching account/,
    );
    await assert.rejects(
      register("ambiguous@example.org"),
      /Multiple IdP accounts/,
    );
    await assert.rejects(register("disabled@example.org"), /disabled/);
    await assert.rejects(register("external@example.org"), /external accounts/);
    assert.deepEqual(await rows(), []);
    const { stdout } = await register("Alice@example.org");
    assert.match(stdout, /User created/);
    assert(!stdout.includes(secret));
    await client.query(
      "UPDATE felix_config_test.members SET enabled=false, team_key=2 WHERE oidc_issuer=$1",
      [issuer],
    );
    await assert.rejects(
      create("--subject", "alice", "--name", "Changed", "--role", "EDITOR"),
      /already registered/,
    );
    const attempts = await Promise.allSettled([
      create(...byId, "--role", "EDITOR"),
      create(...byId, "--role", "EDITOR"),
    ]);
    assert.equal(
      attempts.filter((item) => item.status === "fulfilled").length,
      1,
    );
    assert.deepEqual(await rows(), [
      { name: "Alice", subject_id: "alice", team_key: 2, enabled: false },
      { name: "Manual", subject_id: "manual", team_key: 1, enabled: true },
    ]);
  } finally {
    server.close();
    await client.query(
      "DELETE FROM felix_config_test.members WHERE oidc_issuer=$1",
      [issuer],
    );
  }
}
