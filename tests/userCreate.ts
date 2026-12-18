import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";
import type { Client } from "pg";

export async function verifyUserCreate(client: Client) {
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
          FELIX_TEST_DATABASE_URL: process.env.FELIX_TEST_DATABASE_URL,
          IDP_ISSUER: "",
          IDP_CLIENT_ID: "",
          IDP_CLIENT_SECRET: "",
        },
        timeout: 15000,
      },
    );
  const email = "alice@example.org";
  const register = (mail: string, ...options: string[]) =>
    create("--role", "EDITOR", "--email", mail, ...options);
  const rows = async () =>
    (
      await client.query(
        "SELECT name, mail_address, team_key, enabled FROM felix_config_test.members WHERE mail_address=$1",
        [email],
      )
    ).rows;
  try {
    await assert.rejects(create("--email", email), /felix user create/);
    await assert.rejects(create("--role", "EDITOR"), /felix user create/);
    await assert.rejects(
      register(email, "--role", "ADMIN"),
      /felix user create/,
    );
    await assert.rejects(register(email, "--subject", "bad"), /Unknown option/);
    await assert.rejects(
      create("--email", email, "--role", "UNKNOWN"),
      /matching role/,
    );
    await assert.rejects(register("invalid"), /Invalid --email/);
    assert.deepEqual(await rows(), []);
    const attempts = await Promise.allSettled([
      register(" Alice@Example.org "),
      register(email),
    ]);
    assert.equal(
      attempts.filter((item) => item.status === "fulfilled").length,
      1,
    );
    assert.deepEqual(await rows(), [
      { name: email, mail_address: email, team_key: 1, enabled: true },
    ]);
    await client.query(
      "UPDATE felix_config_test.members SET enabled=false, team_key=2 WHERE mail_address=$1",
      [email],
    );
    await assert.rejects(
      register(email, "--name", "Changed"),
      /already registered/,
    );
    assert.deepEqual(await rows(), [
      { name: email, mail_address: email, team_key: 2, enabled: false },
    ]);
  } finally {
    await client.query(
      "DELETE FROM felix_config_test.members WHERE mail_address=$1",
      [email],
    );
  }
}
