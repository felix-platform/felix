import { Hono } from "hono";
import { createMiddleware } from "hono/factory";
import { felixSettings, type FelixAuth } from "./felix.js";
import { normalizeEmail } from "./email.js";

export function createResourceAuth<User extends { id: string; role: string }>(
  config: FelixAuth,
  registrationMessage: string,
  findUser: (email: string) => Promise<User | undefined>,
) {
  const { origin, issuer, clientId } = felixSettings(config);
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
        body: JSON.stringify({ clientId, origin, path }),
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
  // The same web image can use the public client configured for each environment.
  routes.get("/config", (c) => {
    c.header("Cache-Control", "no-store");
    return c.json({ clientId, issuer });
  });
  routes.get("/me", middleware, (c) => c.json(c.get("user")));
  return { origin, routes, middleware };
}
