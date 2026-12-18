import { definePermissions } from "@felix/sdk";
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

const projectAccess = definePermissions({
  table: "projects",
  rules({ record, user, sql }) {
    const own = sql`${record.owner} = ${user.id}`;
    return {
      scope: { name: "own", using: own },
      update: {
        name: "edit",
        using: own,
        withCheck: own,
        actions: {
          Approve: { allow: sql`${user.role} = 'EDITOR'`, withCheck: own },
        },
      },
      delete: { name: "remove", using: own },
    };
  },
});

export const projects = db.table(
  "projects",
  {
    id: integer().primaryKey(),
    owner: text()
      .notNull()
      .references(() => members.id),
  },
  (columns) => projectAccess.policies(columns),
);
