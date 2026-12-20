// Runs from the pinned release workflow, never from application build scripts.
// The deployment output and the key come from the same GitHub Environment.
import { env } from "node:process";

const { APP_NAME: app, TARGET: environment, FELIX_DEPLOY_TOKEN: token } = env;
const target = JSON.parse(env.TF_VAR_deployment);
const { origin, felix_idp_issuer: issuer } = target;

function httpsOrigin(value) {
  return (
    typeof value === "string" &&
    value.length <= 512 &&
    URL.canParse(value) &&
    new URL(value).protocol === "https:" &&
    new URL(value).origin === value
  );
}

if (
  !["staging", "production"].includes(environment) ||
  target.environment !== environment ||
  !app ||
  !/^[a-z][a-z0-9]{1,9}$/.test(app) ||
  target.name !== app + "-" + environment ||
  target.felix_auth ||
  env.NODE_TLS_REJECT_UNAUTHORIZED === "0" ||
  !httpsOrigin(origin) ||
  !httpsOrigin(issuer) ||
  new URL(origin).hostname === new URL(issuer).hostname
)
  throw Error("Invalid Felix Auth registration target");
if (!token || !/^[A-Za-z0-9_-]{43,128}$/.test(token))
  throw Error("Set FELIX_DEPLOY_TOKEN in the target GitHub Environment");

const result = await fetch(issuer + "/api/felix/client", {
  method: "POST",
  redirect: "error",
  signal: AbortSignal.timeout(30000),
  headers: {
    authorization: "Bearer " + token,
    "content-type": "application/json",
  },
  body: JSON.stringify({ app, origin, environment }),
});
if (!result.ok)
  throw Error("Felix Auth registration failed (HTTP " + result.status + ")");
const client = await result.json();
if (
  client?.name !== "default" ||
  client.issuer !== issuer ||
  typeof client.clientId !== "string" ||
  !/^[A-Za-z0-9_-]{8,128}$/.test(client.clientId) ||
  !Array.isArray(client.redirectURIs) ||
  client.redirectURIs.length !== 1 ||
  client.redirectURIs[0] !== origin + "/"
)
  throw Error("Unexpected Felix Auth registration response");
console.log("Felix Auth client ready for", app, environment, origin);
