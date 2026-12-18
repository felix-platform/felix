import { boolean, integer, pgSchema, text } from "drizzle-orm/pg-core";

const db = pgSchema("felix_config_test");

export const teams = db.table("teams", {
  key: integer().primaryKey(),
  access: text("access_code").notNull(),
});

export const members = db.table("members", {
  id: text().primaryKey(),
  name: text().notNull(),
  realm: text("oidc_issuer").notNull(),
  externalId: text("subject_id").notNull(),
  enabled: boolean().notNull(),
  teamKey: integer("team_key")
    .notNull()
    .references(() => teams.key),
});

export const projects = db.table("projects", {
  id: integer().primaryKey(),
  owner: text()
    .notNull()
    .references(() => members.id),
});
