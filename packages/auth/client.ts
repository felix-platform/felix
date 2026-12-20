import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { managedEndpoints, type ManagedAuth } from "./managed.js";

type PublicClient = {
  name: "default";
  clientId: string;
  issuer: string;
  redirectURIs: string[];
};

async function localKey(issuer: string) {
  if (issuer !== "http://localhost:4318" && issuer !== "http://127.0.0.1:4318")
    throw Error("felix dev はローカルの Felix Auth 専用です。");
  const home = process.env.XDG_CONFIG_HOME || join(homedir(), ".config");
  const path = join(home, "felix", new URL(issuer).hostname + "-4318.token");
  const key = (await readFile(path, "utf8").catch(() => "")).trim();
  if (!/^[A-Za-z0-9_-]{43,128}$/.test(key))
    throw Error(
      "同じ OS ユーザーでローカルの Felix Auth を起動してください。 " + issuer,
    );
  return key;
}

export async function oauth2Client(
  name: string,
  config: ManagedAuth,
  mode: "read" | "local" = "read",
): Promise<PublicClient> {
  const { origin, issuer, app } = managedEndpoints(name, config);
  const url = new URL("/api/felix/client", issuer);
  const request: RequestInit = {
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  };
  if (mode === "local") {
    const token = await localKey(issuer);
    request.method = "POST";
    request.headers = {
      authorization: "Bearer " + token,
      "content-type": "application/json",
    };
    request.body = JSON.stringify({ app, origin, environment: "local" });
  } else {
    url.search = new URLSearchParams({ app, origin }).toString();
  }
  const res = await fetch(url, request).catch(() => {
    throw Error("Felix Auth に接続できません。 " + issuer);
  });
  if (!res.ok) {
    if (res.status === 404 && mode === "read")
      throw Error(
        "有効な公開クライアントがありません。ローカルは npm run dev、クラウドは GitHub Actions の登録状況を確認してください。",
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
