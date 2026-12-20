import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { managedEndpoints, type ManagedAuth } from "../auth/managed.js";

export type Frontend = {
  clientId: `VITE_${string}`;
  issuer: `VITE_${string}`;
};

type PublicClient = {
  name: "default";
  clientId: string;
  issuer: string;
  redirectURIs: string[];
};

async function credential(issuer: string) {
  if (
    issuer === "http://localhost:4318" ||
    issuer === "http://127.0.0.1:4318"
  ) {
    const home = process.env.XDG_CONFIG_HOME || join(homedir(), ".config");
    const path = join(home, "felix", new URL(issuer).hostname + "-4318.token");
    return (await readFile(path, "utf8").catch(() => "")).trim();
  }
  // Never offer a developer or CI credential to a different issuer from a config.
  if (
    !issuer.startsWith("https://") ||
    process.env.FELIX_DEPLOY_ISSUER !== issuer
  )
    return;
  return process.env.FELIX_DEPLOY_TOKEN;
}

export async function oauth2Client(
  name: string,
  config: ManagedAuth,
  deploy: boolean,
): Promise<PublicClient> {
  const { origin, issuer, app } = managedEndpoints(name, config);
  const url = new URL(
    deploy ? "/api/felix/deploy" : "/api/felix/client",
    issuer,
  );
  const request: RequestInit = {
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  };
  if (deploy) {
    const token = await credential(issuer);
    if (!token || !/^[A-Za-z0-9_-]{43,128}$/.test(token))
      throw Error("Felix Auth のデプロイ権限を確認してください。 " + issuer);
    request.method = "POST";
    request.headers = {
      authorization: "Bearer " + token,
      "content-type": "application/json",
    };
    request.body = JSON.stringify({ app, origin });
  } else {
    url.search = new URLSearchParams({ app, origin }).toString();
  }
  const res = await fetch(url, request).catch(() => {
    throw Error("Felix Auth に接続できません。 " + issuer);
  });
  if (!res.ok) {
    if (res.status === 404 && !deploy)
      throw Error(
        "有効な公開クライアントがありません。felix deploy を実行してください。",
      );
    throw Error(
      "Felix Auth の設定を確認してください。 " +
        issuer +
        " (HTTP " +
        res.status +
        ")",
    );
  }
  const data = await res.json();
  if (
    data?.name !== "default" ||
    data.issuer !== issuer ||
    typeof data.clientId !== "string" ||
    !/^[A-Za-z0-9_-]{8,128}$/.test(data.clientId) ||
    !Array.isArray(data.redirectURIs) ||
    data.redirectURIs.length !== 1 ||
    data.redirectURIs[0] !== origin + "/"
  )
    throw Error("Felix Auth の登録内容が一致しません。");
  // Construct the exported shape explicitly. Never publish arbitrary response fields.
  return {
    name: "default",
    clientId: data.clientId,
    issuer,
    redirectURIs: [origin + "/"],
  };
}

export function validateFrontend(names: Frontend) {
  if (
    !/^VITE_[A-Z0-9_]+$/.test(names.clientId) ||
    !/^VITE_[A-Z0-9_]+$/.test(names.issuer) ||
    names.clientId === names.issuer
  )
    throw Error(
      "Set separate VITE_ names for frontend.clientId and frontend.issuer",
    );
}
