import { Hono, type MiddlewareHandler } from "hono";
import { serve } from "@hono/node-server";
import { grafserv } from "postgraphile/grafserv/hono/v4";
import type { postgraphile } from "postgraphile";

type ServerOptions<User extends { id: string; role: string }> = {
  auth: {
    origin: string;
    routes: Hono;
    middleware: MiddlewareHandler<{ Variables: { user: User } }>;
  };
  engine: ReturnType<typeof postgraphile>;
  port?: number;
};

export async function startServer<User extends { id: string; role: string }>({
  auth,
  engine,
  port = Number(process.env.PORT ?? 4080),
}: ServerOptions<User>) {
  const app = new Hono();
  app.route("/auth", auth.routes);
  app.use("*", async (c, next) => {
    c.header("Cache-Control", "no-store");
    if (
      c.req.method !== "POST" ||
      c.req.header("Origin") !== auth.origin ||
      c.req.header("Content-Type")?.split(";")[0] !== "application/json"
    )
      return c.body(null, 403);
    await next();
  });
  app.use("*", auth.middleware);
  await engine.createServ(grafserv).addTo(app);
  return serve({ fetch: app.fetch, hostname: "127.0.0.1", port }, ({ port }) =>
    console.log(`http://127.0.0.1:${port}/graphql`),
  );
}
