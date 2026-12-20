import { createMiddleware } from "hono/factory";
import * as oidc from "openid-client";
import { Hono, type Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { randomBytes } from "node:crypto";
import { managedClient, type ManagedAuth } from "./managed.js";
import { createProvider } from "./oidc.js";
import { normalizeEmail } from "./email.js";
import { createTokens } from "./tokens.js";

export type ProviderConfig = { provider: "oidc" } | ManagedAuth;

export type VerifiedClaims = oidc.IDToken & {
  email: string;
  email_verified: true;
};

type AuthOptions<User extends { id: string }> = {
  config: ProviderConfig;
  appId: string;
  env?: NodeJS.ProcessEnv;
  registrationMessage: string;
  beforeLogin?(claims: VerifiedClaims): Promise<void>;
  findIdentity(email: string): Promise<string | undefined>;
  findUser(id: string): Promise<{ username: string; user: User } | undefined>;
};
export function createAuth<User extends { id: string }>({
  appId,
  config,
  env = process.env,
  registrationMessage,
  beforeLogin,
  findIdentity,
  findUser,
}: AuthOptions<User>) {
  const managed =
    config.provider === "felix" ? managedClient(appId, config, env) : undefined;
  const provider = createProvider(env, managed);
  const secret =
    env.SESSION_SECRET ||
    (managed?.local ? randomBytes(32).toString("hex") : undefined);
  const { origin, client, issuer, callback } = provider;
  const {
    createSession,
    readSession,
    createFlow,
    readFlow,
    sessionSeconds,
    flowSeconds,
  } = createTokens(provider, appId, secret);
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
    const session = token && (await readSession(token));
    if (!session) return null;
    const current = await findUser(session.id);
    return current && session.matches(current.username) ? current.user : null;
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
        scope: "openid email",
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
      return c.text(
        "ログインを確認できませんでした。もう一度お試しください。",
        401,
      );
    deleteCookie(c, sessionCookie, cookie);
    const email = normalizeEmail(claims.email);
    if (!email || claims.email_verified !== true)
      return c.text("IdPでメールアドレスの確認を完了してください。", 403);
    if (beforeLogin) {
      try {
        await beforeLogin(
          Object.freeze({ ...claims, email, email_verified: true as const }),
        );
      } catch {
        return c.text(
          "ログインが許可されていません。管理者に連絡してください。",
          403,
        );
      }
    }
    const id = await findIdentity(email);
    if (!id) return c.text(registrationMessage, 403);
    setCookie(c, sessionCookie, await createSession(id, email), {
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
