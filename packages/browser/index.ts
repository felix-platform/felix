import * as oidc from "openid-client";
import { del, get, set } from "idb-keyval";

type Keys = Awaited<ReturnType<typeof oidc.randomDPoPKeyPair>>;
type Session = {
  keys: Keys;
  access: string;
  refresh?: string;
  expires: number;
};
type Flow = {
  keys: Keys;
  verifier: string;
  nonce: string;
  expires: number;
  returnTo: string;
};

// This entry point runs in the browser. Do not import the Node SDK or its env.
export function createAuthClient({
  issuer,
  clientId,
  onSessionChange,
}: {
  issuer: string;
  clientId: string;
  /** Clear cached user data when another tab signs in or signs out. */
  onSessionChange?: () => void;
}) {
  const server = new URL(issuer);
  const local =
    server.protocol === "http:" &&
    location.protocol === "http:" &&
    [server, location].every(
      (u) => ["localhost", "127.0.0.1"].includes(u.hostname) && !!u.port,
    );
  if (
    typeof clientId !== "string" ||
    !/^[A-Za-z0-9_-]{8,128}$/.test(clientId) ||
    issuer !== server.origin ||
    server.hostname === location.hostname ||
    (!local && (server.protocol !== "https:" || location.protocol !== "https:"))
  )
    throw Error("Invalid Felix Auth configuration");
  const config = new oidc.Configuration(
    {
      issuer,
      authorization_endpoint: issuer + "/auth",
      token_endpoint: issuer + "/api/auth/oauth2/token",
      revocation_endpoint: issuer + "/api/auth/oauth2/revoke",
      jwks_uri: issuer + "/jwks",
      id_token_signing_alg_values_supported: ["RS256"],
    },
    clientId,
    { id_token_signed_response_alg: "RS256" },
    oidc.None(),
  );
  if (local) oidc.allowInsecureRequests(config);
  oidc.enableNonRepudiationChecks(config);
  config.timeout = 10;
  const sessionKey = "felix:" + issuer + ":" + clientId;
  const flowKey = sessionKey + ":flow";
  const changes = new BroadcastChannel(sessionKey);
  if (onSessionChange) changes.onmessage = onSessionChange;
  async function clearSession() {
    await del(sessionKey);
    changes.postMessage("logout");
  }
  const redirect = location.origin + "/";
  function locked<T>(fn: () => Promise<T>) {
    // Refresh tokens rotate. Serialize refresh and logout across same-origin tabs.
    return navigator.locks.request(sessionKey, fn);
  }
  async function save(
    tokens: oidc.TokenEndpointResponse,
    keys: Keys,
    previous?: string,
  ) {
    if (tokens.token_type.toLowerCase() !== "dpop" || !tokens.expires_in)
      throw Error("Expected a DPoP-bound access token");
    const session: Session = {
      keys,
      access: tokens.access_token,
      refresh: tokens.refresh_token ?? previous,
      expires: Date.now() + tokens.expires_in * 1000,
    };
    await set(sessionKey, session);
    return session;
  }
  async function login() {
    const keys = await oidc.randomDPoPKeyPair("ES256", { extractable: false });
    const verifier = oidc.randomPKCECodeVerifier();
    const nonce = oidc.randomNonce();
    const state = oidc.randomState();
    const DPoP = oidc.getDPoPHandle(config, keys);
    const url = oidc.buildAuthorizationUrl(config, {
      redirect_uri: redirect,
      response_type: "code",
      scope: "openid email offline_access",
      state,
      nonce,
      code_challenge_method: "S256",
      code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
      dpop_jkt: await DPoP.calculateThumbprint(),
    });
    // The verifier and non-exportable private key stay on this origin.
    const previous = sessionStorage.getItem(flowKey);
    if (previous) await del(flowKey + previous);
    sessionStorage.setItem(flowKey, state);
    await set(flowKey + state, {
      keys,
      verifier,
      nonce,
      expires: Date.now() + 600000,
      returnTo: location.href,
    } satisfies Flow);
    location.assign(url);
  }
  async function handleCallback() {
    const url = new URL(location.href);
    if (
      url.pathname !== "/" ||
      (!url.searchParams.has("code") && !url.searchParams.has("error"))
    )
      return;
    const state = sessionStorage.getItem(flowKey);
    history.replaceState(history.state, "", redirect);
    if (!state || url.searchParams.get("state") !== state)
      throw Error("Invalid login state");
    sessionStorage.removeItem(flowKey);
    const flow = await get<Flow>(flowKey + state);
    await del(flowKey + state);
    if (!flow || flow.expires <= Date.now()) throw Error("Login expired");
    await locked(async () => {
      const tokens = await oidc.authorizationCodeGrant(
        config,
        url,
        {
          expectedState: state,
          expectedNonce: flow.nonce,
          pkceCodeVerifier: flow.verifier,
          idTokenExpected: true,
        },
        undefined,
        { DPoP: oidc.getDPoPHandle(config, flow.keys) },
      );
      await save(tokens, flow.keys);
      changes.postMessage("login");
    });
    if (new URL(flow.returnTo).origin === location.origin)
      history.replaceState(history.state, "", flow.returnTo);
  }
  async function activeSession() {
    const current = await get<Session>(sessionKey);
    if (!current || current.expires > Date.now() + 30000) return current;
    if (current.refresh) {
      try {
        const tokens = await oidc.refreshTokenGrant(
          config,
          current.refresh,
          undefined,
          { DPoP: oidc.getDPoPHandle(config, current.keys) },
        );
        return await save(tokens, current.keys, current.refresh);
      } catch (error) {
        if (!(
          error instanceof oidc.ResponseBodyError &&
          error.error === "invalid_grant"
        ))
          throw error;
      }
    }
    await clearSession();
  }
  async function authenticatedFetch(
    input: RequestInfo | URL,
    init?: RequestInit,
  ) {
    const req = new Request(input, init);
    const url = new URL(req.url);
    if (
      url.origin !== location.origin ||
      !(
        (url.pathname === "/auth/me" && req.method === "GET") ||
        (url.pathname === "/graphql" && req.method === "POST")
      )
    )
      throw Error("Unexpected Felix API destination");
    const session = await locked(activeSession);
    if (!session) return new Response(null, { status: 401 });
    req.signal.throwIfAborted();
    const response = await oidc.fetchProtectedResource(
      config,
      session.access,
      url,
      req.method,
      req.body ? await req.text() : undefined,
      req.headers,
      { DPoP: oidc.getDPoPHandle(config, session.keys) },
    );
    if (response.status === 401)
      await locked(async () => {
        if ((await get<Session>(sessionKey))?.access === session.access)
          await clearSession();
      });
    return response;
  }
  async function logout() {
    await locked(async () => {
      const session = await get<Session>(sessionKey);
      if (!session) return;
      await clearSession();
      const revoke = (token: string, hint: string) =>
        oidc.tokenRevocation(config, token, { token_type_hint: hint });
      await Promise.allSettled([
        revoke(session.access, "access_token"),
        session.refresh && revoke(session.refresh, "refresh_token"),
      ]);
    });
  }
  return { login, handleCallback, fetch: authenticatedFetch, logout };
}

// Resolve the public configuration on the same origin as the app. A transient
// outage should allow a retry without rebuilding the site or reloading the tab.
export function createManagedAuthClient(
  options: { onSessionChange?: () => void } = {},
) {
  async function load() {
    const res = await fetch("/auth/config", {
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) throw Error("Felix Auth の設定を取得できませんでした。");
    const { issuer, clientId } = await res.json();
    if (typeof issuer !== "string" || typeof clientId !== "string")
      throw Error("Invalid Felix Auth configuration");
    return createAuthClient({
      issuer,
      clientId,
      onSessionChange: options.onSessionChange,
    });
  }
  let client: ReturnType<typeof load> | undefined;
  const ready = () =>
    (client ??= load().catch((error) => {
      client = undefined;
      throw error;
    }));
  return {
    login: async () => (await ready()).login(),
    handleCallback: async () => (await ready()).handleCallback(),
    fetch: async (input: RequestInfo | URL, init?: RequestInit) =>
      (await ready()).fetch(input, init),
    logout: async () => (await ready()).logout(),
  };
}
