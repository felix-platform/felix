import * as oidc from "openid-client";

function required(env: NodeJS.ProcessEnv, key: string) {
  const value = env[key];
  if (!value) throw Error(key + " is required");
  return value;
}

function endpoint(env: NodeJS.ProcessEnv, key: string) {
  const url = new URL(required(env, key));
  const local =
    process.env.NODE_ENV !== "production" &&
    env.NODE_ENV !== "production" &&
    ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  if (
    (url.protocol !== "https:" && !(local && url.protocol === "http:")) ||
    url.search ||
    url.hash ||
    url.username ||
    url.password
  )
    throw Error("Invalid " + key);
  return url;
}

export function getIssuer(env: NodeJS.ProcessEnv) {
  const provider = endpoint(env, "IDP_ISSUER");
  if (
    provider.protocol === "https:" &&
    process.env.NODE_TLS_REJECT_UNAUTHORIZED === "0"
  )
    throw Error("Felix IdP requires TLS certificate verification");
  return provider.href.replace(/\/$/, "");
}

export function createClient(issuer: string, env: NodeJS.ProcessEnv) {
  const client = new oidc.Configuration(
    {
      issuer,
      authorization_endpoint: issuer + "/auth",
      token_endpoint: issuer + "/token",
      jwks_uri: issuer + "/jwks",
      id_token_signing_alg_values_supported: ["RS256"],
    },
    required(env, "IDP_CLIENT_ID"),
    { id_token_signed_response_alg: "RS256" },
    oidc.ClientSecretBasic(required(env, "IDP_CLIENT_SECRET")),
  );
  if (issuer.startsWith("http:")) oidc.allowInsecureRequests(client);
  oidc.enableNonRepudiationChecks(client);
  return client;
}

export function createProvider(env: NodeJS.ProcessEnv) {
  const app = endpoint(env, "APP_ORIGIN");
  const issuer = getIssuer(env);
  if (
    app.pathname !== "/" ||
    (issuer.startsWith("https:") && app.protocol !== "https:")
  )
    throw Error("Invalid APP_ORIGIN");
  const origin = app.origin;
  const callback = origin + "/auth/callback";
  const client = createClient(issuer, env);
  return { origin, issuer, callback, client };
}
