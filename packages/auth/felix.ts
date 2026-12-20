export type FelixAuth = {
  provider: "felix";
  clientId?: string;
  issuer?: string;
  origin?: string;
};

export function felixSettings(config: FelixAuth) {
  const clientId = config.clientId ?? process.env.FELIX_IDP_CLIENT_ID;
  if (typeof clientId !== "string" || !/^[A-Za-z0-9_-]{8,128}$/.test(clientId))
    throw Error(
      "Felix Auth の管理画面でアプリを登録し、公開クライアント ID を FELIX_IDP_CLIENT_ID に設定してください。",
    );
  function endpoint(value: string | undefined, key: string) {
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
    config.issuer ?? process.env.FELIX_IDP_ISSUER,
    "auth.issuer (FELIX_IDP_ISSUER)",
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
    clientId,
  };
}
