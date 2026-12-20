import { setTimeout as wait } from "node:timers/promises";

export type ManagedAuth = {
  provider: "felix";
  issuer: string;
  origin: string;
};

export function managedClient(
  name: string,
  config: ManagedAuth,
  env = process.env,
) {
  if (!/^[a-z][a-z0-9_-]{0,62}$/.test(name))
    throw Error(
      "Felix Auth requires an application name of up to 63 characters",
    );
  function endpoint(value: string, key: string) {
    if (!value || value.length > 512 || !URL.canParse(value))
      throw Error("Invalid " + key);
    const url = new URL(value);
    const local =
      url.protocol === "http:" &&
      process.env.NODE_ENV !== "production" &&
      env.NODE_ENV !== "production" &&
      ["127.0.0.1", "localhost"].includes(url.hostname) &&
      !!url.port;
    if (value !== url.origin || (url.protocol !== "https:" && !local))
      throw Error("Invalid " + key);
    return url;
  }
  const app = endpoint(config.origin, "auth.origin");
  const auth = endpoint(config.issuer, "auth.issuer");
  if (auth.protocol !== app.protocol || auth.hostname === app.hostname)
    throw Error(
      "Felix Auth and the application need distinct hosts with the same protocol",
    );
  if (
    auth.protocol === "https:" &&
    process.env.NODE_TLS_REJECT_UNAUTHORIZED === "0"
  )
    throw Error("Felix Auth requires TLS certificate verification");
  return {
    origin: app.origin,
    issuer: auth.origin,
    clientId: "felix:" + name,
    local: app.protocol === "http:",
  };
}

// The terminal and the app only see public metadata. Approval and administrator
// credentials stay on the issuer's origin.
export async function deployAuth(name: string, auth: ManagedAuth) {
  const { issuer, origin, clientId } = managedClient(name, auth);
  const query = new URLSearchParams({ app: name, origin });
  const status = new URL("/api/felix/client?" + query, issuer);
  const approve = new URL("/applications/deploy?" + query, issuer);
  for (let attempt = 0; attempt <= 150; attempt++) {
    const result = await fetch(status, {
      redirect: "error",
      signal: AbortSignal.timeout(5000),
    }).catch(() => {
      throw Error(
        "Felix Auth に接続できません。発行元を確認してください。 " + issuer,
      );
    });
    if (result.status === 204) {
      console.log(
        "Felix Auth に反映済みです",
        clientId,
        origin + "/auth/callback",
      );
      return;
    }
    if (result.status !== 409)
      throw Error(
        "Felix Auth の設定を確認できません。 " +
          issuer +
          " (HTTP " +
          result.status +
          ")",
      );
    if (!attempt) {
      console.log(
        "Felix Auth で接続先を確認して反映してください。\n" + approve.href,
      );
      if (process.env.CI) throw Error("Felix Auth の設定が未反映です");
    }
    if (attempt < 150) await wait(2000);
  }
  throw Error(
    "Felix Auth の反映を確認できませんでした。承認後に再実行してください。",
  );
}
