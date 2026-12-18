import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Client } from "pg";
import { defineConfig } from "@felix/sdk";
import { databaseAuth } from "../dist/sdk/databaseAuth.js";
import { createProvider } from "../dist/auth/oidc.js";
import { createTokens } from "../dist/auth/tokens.js";
import { createWorkerDb } from "../dist/sdk/workerDb.js";
import { verifyLogin } from "./login.ts";

const url = process.env.FELIX_TEST_DATABASE_URL;
if (!url)
  throw Error("Set FELIX_TEST_DATABASE_URL to a disposable test database");
const webDir = await mkdtemp(join(tmpdir(), "felix-config-"));
type Config = Parameters<typeof defineConfig>[0];
const profile: Config["auth"]["userProfile"] = {
  table: "members",
  identity: { iss: "realm", sub: "externalId" },
  active: "enabled",
  role: { via: "teamKey", field: "teams.access" },
};
const config = {
  name: "portal",
  db: {
    dialect: "postgresql",
    schema: ["./fixtures/profile.ts"],
    out: "./migrations",
    dbCredentials: { url },
  },
  auth: { provider: "oidc", userProfile: profile },
  graphql: {
    schema: "felix_config_test",
    dbRole: "felix_config_reader",
    expose: ["projects"],
  },
  webDir,
} satisfies Config;
const app = defineConfig(config);
assert.throws(
  () =>
    // @ts-expect-error Unsupported providers must also fail in plain JavaScript.
    defineConfig({ ...config, auth: { ...config.auth, provider: "other" } }),
  /auth.provider/,
);
assert.throws(
  () =>
    defineConfig({
      ...config,
      // @ts-expect-error Invalid hooks must not silently bypass login checks.
      auth: { ...config.auth, hooks: { beforeLogin: false } },
    }),
  /auth.hooks.beforeLogin/,
);
assert.throws(
  () =>
    defineConfig({
      ...config,
      graphql: {
        ...config.graphql,
        // @ts-expect-error A missing allowlist must not expose every table.
        expose: undefined,
      },
    }),
  /graphql.expose/,
);
const withTables = (expose: string[]) =>
  defineConfig({
    ...config,
    graphql: { ...config.graphql, expose },
  });
assert.throws(() => withTables(["projects", "projects"]), /graphql.expose/);
await assert.rejects(
  withTables(["typo"]).run("export-schema", import.meta.filename),
  /Unknown table/,
);
const tables = await app.authTables(import.meta.dirname);
assert.equal(tables.users.issuer.name, "oidc_issuer");
assert.equal(tables.users.subject.name, "subject_id");
assert.equal(tables.roles.id.name, "key");
assert.equal(tables.roles.code.name, "access_code");
function invalid(fields: Partial<typeof profile>) {
  return defineConfig({
    ...config,
    auth: { ...config.auth, userProfile: { ...profile, ...fields } },
  }).authTables(import.meta.dirname);
}
assert.throws(
  () => invalid({ identity: { iss: "realm", sub: "realm" } }),
  /distinct/,
);
await assert.rejects(invalid({ active: "realm" }), /non-null boolean/);
await assert.rejects(
  invalid({ role: { via: "id", field: "teams.access" } }),
  /foreign key/,
);
await assert.rejects(
  invalid({ role: { via: "teamKey", field: "teams.typo" } }),
  /teams.typo/,
);

const client = new Client({ connectionString: url });
await client.connect();
try {
  await client.query(`
    CREATE SCHEMA felix_config_test;
    CREATE ROLE felix_config_reader NOLOGIN NOBYPASSRLS;
    CREATE TABLE felix_config_test.teams (key int PRIMARY KEY, access_code text NOT NULL);
    CREATE TABLE felix_config_test.members (id text PRIMARY KEY, name text NOT NULL, oidc_issuer text NOT NULL, subject_id text NOT NULL, enabled boolean NOT NULL, team_key int NOT NULL REFERENCES felix_config_test.teams, UNIQUE (oidc_issuer, subject_id));
    CREATE TABLE felix_config_test.projects (id int PRIMARY KEY, owner text NOT NULL REFERENCES felix_config_test.members);
    CREATE TABLE felix_config_test.private_notes (id int PRIMARY KEY, project_id int REFERENCES felix_config_test.projects);
    CREATE INDEX ON felix_config_test.private_notes (project_id);
    INSERT INTO felix_config_test.teams VALUES (1,'EDITOR'),(2,'');
    INSERT INTO felix_config_test.members VALUES ('a','A','https://issuer.example.org','001',true,1),('b','B','https://issuer.example.org','002',false,1),('c','C','https://issuer.example.org','003',true,2);
  `);
  try {
    Object.assign(process.env, {
      APP_ORIGIN: "https://app.example.org",
      IDP_ISSUER: "https://issuer.example.org",
      IDP_CLIENT_ID: "test",
      IDP_CLIENT_SECRET: randomBytes(16).toString("hex"),
      SESSION_SECRET: randomBytes(32).toString("hex"),
    });
    await verifyLogin(config.auth, tables, drizzle(client));
    const { routes } = databaseAuth(
      config.name,
      config.auth,
      tables,
      drizzle(client),
    );
    const tokens = createTokens(
      createProvider(process.env),
      config.name,
      process.env.SESSION_SECRET,
    );
    async function me(id: string) {
      const cookie = "portal_session=" + (await tokens.createSession(id));
      return (await routes.request("/me", { headers: { cookie } })).json();
    }
    assert.deepEqual(await me("a"), { id: "a", name: "A", role: "EDITOR" });
    assert.equal(await me("b"), null);
    assert.equal(await me("c"), null);
    await client.query(
      "UPDATE felix_config_test.teams SET access_code='VIEWER' WHERE key=1",
    );
    assert.deepEqual(await me("a"), { id: "a", name: "A", role: "VIEWER" });
    await client.query(
      "UPDATE felix_config_test.members SET oidc_issuer='https://other.example.org' WHERE id='a'",
    );
    assert.equal(await me("a"), null);
    delete process.env.IDP_ISSUER;
    const worker = createWorkerDb(url, tables, config.graphql.dbRole);
    try {
      assert.deepEqual(await worker.activeUserIds(), ["a"]);
      await worker.asUser("a", async (db) => {
        const [actor] = await db
          .select({
            id: sql`current_setting('app.owner')`,
            role: sql`current_setting('app.user_role')`,
            dbRole: sql`current_user`,
          })
          .from(sql`(values (1)) v`);
        assert.deepEqual(actor, {
          id: "a",
          role: "VIEWER",
          dbRole: "felix_config_reader",
        });
      });
      await assert.rejects(
        worker.asUser("b", async () => {}),
        /Inactive/,
      );
    } finally {
      await worker.close();
    }
    const path = join(webDir, "schema.graphql");
    await app.run("export-schema", import.meta.filename);
    const schema = await readFile(path, "utf8");
    assert.match(schema, /allProjects/);
    assert.match(schema, /createProject/);
    for (const action of ["Update", "Delete", "Approve"]) {
      assert.equal(schema.split("viewerCan" + action + ": Boolean!").length, 2);
    }
    assert.doesNotMatch(schema, /member|team|privateNote/i);
    await withTables(["members", "projects"]).run(
      "export-schema",
      import.meta.filename,
    );
    assert.match(await readFile(path, "utf8"), /memberByOwner/);
    await withTables([]).run("export-schema", import.meta.filename);
    assert.doesNotMatch(
      await readFile(path, "utf8"),
      /member|team|privateNote|project|viewerCan/i,
    );
    await client.query("DROP TABLE felix_config_test.projects CASCADE");
    await assert.rejects(
      app.run("export-schema", import.meta.filename),
      /Missing PostgreSQL tables.*projects/,
    );
  } finally {
    await client.query(
      "DROP SCHEMA felix_config_test CASCADE; DROP ROLE felix_config_reader",
    );
  }
} finally {
  await client.end();
  await rm(webDir, { recursive: true });
}
