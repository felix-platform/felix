import { defineConfig } from "@felix/sdk";

const url = process.env.FELIX_TEST_DATABASE_URL;
if (!url)
  throw Error("Set FELIX_TEST_DATABASE_URL to a disposable test database");
type Config = Parameters<typeof defineConfig>[0];
const profile: Config["auth"]["userProfile"] = {
  table: "members",
  identity: { iss: "realm", sub: "externalId" },
  active: "enabled",
  role: { via: "teamKey", field: "teams.access" },
};
export const portal = {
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
} satisfies Config;

export default defineConfig(portal);
