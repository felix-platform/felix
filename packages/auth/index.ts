import { createMiddleware } from "hono/factory";
import * as oidc from "openid-client";
import { Hono, type Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { createProvider } from "./oidc.js";
import { createTokens } from "./tokens.js";

export const providers = { oidc: createProvider };

type AuthOptions<User extends { id: string }> = {
  provider: keyof typeof providers;
  appId: string;
  env?: NodeJS.ProcessEnv;
  registrationMessage: string;
  beforeLogin?(claims: oidc.IDToken): Promise<void>;
  findIdentity(issuer: string, subject: string): Promise<string | undefined>;
  findUser(issuer: string, id: string): Promise<User | undefined>;
};
export function createAuth<User extends { id: string }>({
  appId,
  provider: method,
  env = process.env,
  registrationMessage,
  beforeLogin,
  findIdentity,
  findUser,
}: AuthOptions<User>) {
  const provider = providers[method](env);
  const { origin, client, issuer, callback } = provider;
  const {
    createSession,
    readSession,
    createFlow,
    readFlow,
    sessionSeconds,
    flowSeconds,
  } = createTokens(provider, appId, env.SESSION_SECRET);
  const sessionCookie = appId + "_session",
    flowCookie = appId + "_flow";
  const cookie = {
    httpOnly: true,
    sameSite: "Lax" as const,
    secure: origin.startsWith("https:"),
    path: "/",
  };
  async function currentUser(c: Context) {
    const token = getCookie(c, sessionCookie);
    const id = token && (await readSession(token));
    if (!id) return null;
    return (await findUser(issuer, id)) ?? null;
  }
  const auth = new Hono();
  auth.use("*", async (c, next) => {
    c.header("Cache-Control", "no-store");
    c.header("Referrer-Policy", "no-referrer");
    await next();
  });
  auth.get("/login", async (c) => {
    const state = oidc.randomState(),
      nonce = oidc.randomNonce(),
      verifier = oidc.randomPKCECodeVerifier();
    setCookie(c, flowCookie, await createFlow({ state, nonce, verifier }), {
      ...cookie,
      maxAge: flowSeconds,
    });
    return c.redirect(
      oidc.buildAuthorizationUrl(client, {
        redirect_uri: callback,
        scope: "openid",
        response_type: "code",
        state,
        nonce,
        code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
        code_challenge_method: "S256",
      }).href,
    );
  });
  auth.get("/callback", async (c) => {
    const key = getCookie(c, flowCookie);
    deleteCookie(c, flowCookie, cookie);
    if (!key) return c.text("ログインをやり直してください", 400);
    const flow = await readFlow(key);
    if (!flow) return c.text("ログインをやり直してください", 400);
    const url = new URL(callback);
    url.search = new URL(c.req.url).search;
    const result = await oidc
      .authorizationCodeGrant(client, url, {
        expectedState: flow.state,
        expectedNonce: flow.nonce,
        pkceCodeVerifier: flow.verifier,
        idTokenExpected: true,
      })
      .catch(() => null);
    const claims = result?.claims();
    if (claims?.iss !== issuer || typeof claims.sub !== "string" || !claims.sub)
      return c.text("Felix IdPで認証できませんでした", 401);
    deleteCookie(c, sessionCookie, cookie);
    if (beforeLogin) {
      try {
        await beforeLogin(Object.freeze(claims));
      } catch {
        return c.text(
          "ログインが許可されていません。管理者に連絡してください。",
          403,
        );
      }
    }
    const id = await findIdentity(claims.iss, claims.sub);
    if (!id) return c.text(registrationMessage, 403);
    setCookie(c, sessionCookie, await createSession(id), {
      ...cookie,
      maxAge: sessionSeconds,
    });
    return c.redirect("/");
  });
  auth.get("/me", async (c) => c.json(await currentUser(c)));
  auth.post("/logout", async (c) => {
    if (c.req.header("Origin") !== origin) return c.body(null, 403);
    deleteCookie(c, sessionCookie, cookie);
    deleteCookie(c, flowCookie, cookie);
    return c.redirect("/", 303);
  });
  const middleware = createMiddleware<{ Variables: { user: User } }>(
    async (c, next) => {
      const user = await currentUser(c);
      if (!user) return c.json({ error: "Login required" }, 401);
      c.set("user", user);
      await next();
    },
  );
  return { routes: auth, origin, middleware };
}
