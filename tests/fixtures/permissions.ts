import { definePermissions } from "@felix/sdk";
import { integer, pgSchema } from "drizzle-orm/pg-core";

export const permissions = definePermissions({
  rules: ({ sql }) => ({
    scope: { name: "visible", using: sql`true` },
  }),
});

export const orders = pgSchema("crm").table(
  "orders",
  { id: integer().primaryKey() },
  permissions.policies,
);
