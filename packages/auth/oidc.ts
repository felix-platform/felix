import * as oidc from "openid-client";

export function createProvider(env: NodeJS.ProcessEnv) {
  function endpoint(key: string) {
    const url = new URL(required(key));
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
  function required(key: string) {
    const value = env[key];
    if (!value) throw Error(key + " is required");
    return value;
  }
  const app = endpoint("APP_ORIGIN");
  const provider = endpoint("IDP_ISSUER");
  if (
    provider.protocol === "https:" &&
    process.env.NODE_TLS_REJECT_UNAUTHORIZED === "0"
  )
    throw Error("Felix IdP requires TLS certificate verification");
  if (
    app.pathname !== "/" ||
    (provider.protocol === "https:" && app.protocol !== "https:")
  )
    throw Error("Invalid APP_ORIGIN");
  const origin = app.origin;
  const callback = origin + "/auth/callback";
  const issuer = provider.href.replace(/\/$/, "");
  const client = new oidc.Configuration(
    {
      issuer,
      authorization_endpoint: issuer + "/auth",
      token_endpoint: issuer + "/token",
      jwks_uri: issuer + "/jwks",
      id_token_signing_alg_values_supported: ["RS256"],
    },
    required("IDP_CLIENT_ID"),
    { id_token_signed_response_alg: "RS256" },
    oidc.ClientSecretBasic(required("IDP_CLIENT_SECRET")),
  );
  if (provider.protocol === "http:") oidc.allowInsecureRequests(client);
  oidc.enableNonRepudiationChecks(client);
  return { origin, issuer, callback, client };
}
