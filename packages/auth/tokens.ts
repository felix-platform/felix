import { EncryptJWT, SignJWT, jwtDecrypt, jwtVerify } from "jose";
import { createHmac, hkdfSync } from "node:crypto";
import type { createProvider } from "./oidc.js";
export function createTokens(
  { origin, issuer, client }: ReturnType<typeof createProvider>,
  appId: string,
  secret: string | undefined,
) {
  if (!secret || !/^[a-f0-9]{64}$/i.test(secret))
    throw Error("SESSION_SECRET must be 32 random bytes in hex");
  const key = (purpose: string) =>
    new Uint8Array(
      hkdfSync(
        "sha256",
        Buffer.from(secret, "hex"),
        issuer,
        JSON.stringify([client.clientMetadata().client_id, origin, purpose]),
        32,
      ),
    );
  const signKey = key("session");
  const bindingKey = key("session-email");
  const binding = (email: string) =>
    createHmac("sha256", bindingKey).update(email).digest("base64url");
  const flowKey = key("flow");
  const sessionSeconds = 3600;
  const flowSeconds = 600;

  function createSession(id: string, email: string) {
    return new SignJWT({ login: binding(email) })
      .setProtectedHeader({ alg: "HS256", typ: `${appId}-session+jwt` })
      .setSubject(id)
      .setIssuer(origin)
      .setAudience(`${appId}-api`)
      .setIssuedAt()
      .setExpirationTime(Math.floor(Date.now() / 1000) + sessionSeconds)
      .sign(signKey);
  }
  async function readSession(token: string) {
    const result = await jwtVerify(token, signKey, {
      algorithms: ["HS256"],
      typ: `${appId}-session+jwt`,
      issuer: origin,
      audience: `${appId}-api`,
      requiredClaims: ["exp", "sub", "iat", "login"],
      maxTokenAge: sessionSeconds,
    }).catch(() => null);
    const { sub, login } = result?.payload ?? {};
    if (typeof sub !== "string" || typeof login !== "string") return null;
    return { id: sub, matches: (email: string) => binding(email) === login };
  }
  type Flow = { state: string; nonce: string; verifier: string };
  function createFlow(flow: Flow) {
    return new EncryptJWT(flow)
      .setProtectedHeader({
        alg: "dir",
        enc: "A256GCM",
        typ: `${appId}-flow+jwt`,
      })
      .setIssuer(origin)
      .setAudience(`${appId}-callback`)
      .setIssuedAt()
      .setExpirationTime(Math.floor(Date.now() / 1000) + flowSeconds)
      .encrypt(flowKey);
  }
  async function readFlow(token: string) {
    const result = await jwtDecrypt(token, flowKey, {
      keyManagementAlgorithms: ["dir"],
      contentEncryptionAlgorithms: ["A256GCM"],
      typ: `${appId}-flow+jwt`,
      issuer: origin,
      audience: `${appId}-callback`,
      requiredClaims: ["exp", "iat"],
      maxTokenAge: flowSeconds,
    }).catch(() => null);
    if (!result) return null;
    const { state, nonce, verifier } = result.payload;
    if (
      typeof state !== "string" ||
      typeof nonce !== "string" ||
      typeof verifier !== "string"
    )
      return null;
    return { state, nonce, verifier };
  }
  return {
    createSession,
    readSession,
    createFlow,
    readFlow,
    sessionSeconds,
    flowSeconds,
  };
}
