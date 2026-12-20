export type ManagedAuth = {
  provider: "felix";
  issuer?: string;
  origin?: string;
};

export function managedEndpoints(name: string, config: ManagedAuth) {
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
      ["127.0.0.1", "localhost"].includes(url.hostname) &&
      !!url.port;
    if (value !== url.origin || (url.protocol !== "https:" && !local))
      throw Error("Invalid " + key);
    return url;
  }
  const app = endpoint(
    config.origin ?? process.env.APP_ORIGIN ?? "http://127.0.0.1:5173",
    "auth.origin",
  );
  const auth = endpoint(
    config.issuer ?? process.env.FELIX_IDP_ISSUER ?? "http://localhost:4318",
    "auth.issuer",
  );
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
    app: name,
  };
}
