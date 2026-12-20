import { Hono } from "hono";
import { createMiddleware } from "hono/factory";
import { managedEndpoints, type ManagedAuth } from "./managed.js";
import { oauth2Client } from "./client.js";
import { normalizeEmail } from "./email.js";

export function createResourceAuth<User extends { id: string; role: string }>(
  name: string,
  config: ManagedAuth,
  registrationMessage: string,
  findUser: (email: string) => Promise<User | undefined>,
) {
  const { origin, issuer, app } = managedEndpoints(name, config);
  const middleware = createMiddleware<{ Variables: { user: User } }>(
    async (c, next) => {
      c.header("Cache-Control", "no-store");
      const path = c.req.path;
      if (!(
        (path === "/graphql" && c.req.method === "POST") ||
        (path === "/auth/me" && c.req.method === "GET")
      ))
        return c.body(null, 404);
      const authorization = c.req.header("authorization");
      const proof = c.req.header("dpop");
      if (!authorization?.startsWith("DPoP ") || !proof)
        return c.body(null, 401);
      // The issuer checks the token, its client, the request-bound proof and its
      // one-time use. Never take identity, target URL or permissions from the SPA.
      const res = await fetch(issuer + "/api/auth/felix/verify", {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(8000),
        headers: {
          authorization,
          dpop: proof,
          "content-type": "application/json",
        },
        body: JSON.stringify({ app, origin, path }),
      }).catch(() => null);
      if (!res || res.status >= 500 || res.status === 429)
        return c.body(null, 503);
      if (!res.ok) return c.body(null, 401);
      const claims = await res.json();
      const email = normalizeEmail(claims.email);
      if (!email || !claims.sub || claims.email_verified !== true)
        return c.body(null, 401);
      const user = await findUser(email);
      if (!user) return c.text(registrationMessage, 403);
      c.set("user", user);
      return next();
    },
  );
  const routes = new Hono();
  // The web image is promoted unchanged. Resolve the public ID on this API's
  // origin, never from a Host header, and retry failed lookups on the next call.
  let pending: ReturnType<typeof oauth2Client> | undefined;
  let validUntil = 0;
  routes.get("/config", async (c) => {
    c.header("Cache-Control", "no-store");
    try {
      if (!pending || Date.now() >= validUntil) {
        validUntil = Date.now() + 60000;
        pending = oauth2Client(app, { provider: "felix", issuer, origin });
      }
      const client = await pending;
      return c.json({ clientId: client.clientId, issuer });
    } catch {
      pending = undefined;
      return c.body(null, 503);
    }
  });
  routes.get("/me", middleware, (c) => c.json(c.get("user")));
  return { origin, routes, middleware };
}
