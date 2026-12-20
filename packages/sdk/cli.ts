#!/usr/bin/env node
import { execFileSync, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import type { UserInput } from "./createUser.js";
import type { defineConfig } from "./index.js";

const createUsage =
  "felix user create --email <email> --role <code> [--name <name>] [--config path]";
const usage =
  "felix <start|worker|generate|migrate|codegen|export-schema> [--config path] [--name migration]\n" +
  "felix <dev|build> [--config path]\n" +
  "felix oauth2client get default [--json] [--config path]\n" +
  createUsage;

function findUp(dir: string, name: string) {
  for (;;) {
    const path = resolve(dir, name);
    if (existsSync(path)) return path;
    if (existsSync(resolve(dir, ".git"))) return;
    if (dirname(dir) === dir) return;
    dir = dirname(dir);
  }
}

function executable(cwd: string, name: string) {
  const path = findUp(cwd, "node_modules/.bin/" + name);
  if (!path) throw Error(name + " is not installed. Run npm ci.");
  return path;
}

function tool(
  cwd: string,
  name: string,
  args: string[],
  env?: NodeJS.ProcessEnv,
) {
  execFileSync(process.execPath, [executable(cwd, name), ...args], {
    cwd,
    env,
    stdio: "inherit",
  });
}

async function main() {
  const { positionals, values, tokens } = parseArgs({
    allowPositionals: true,
    tokens: true,
    options: {
      config: { type: "string" },
      json: { type: "boolean" },
      name: { type: "string" },
      email: { type: "string" },
      role: { type: "string" },
      help: { type: "boolean", short: "h" },
    },
  });
  const [command, action] = positionals;
  if (values.help) {
    console.log(command === "user" ? createUsage : usage);
    return;
  }
  const { email, name, role } = values;
  const readClient =
    command === "oauth2client" &&
    action === "get" &&
    positionals[2] === "default";
  if (values.json && !readClient) throw Error(usage);
  let user: UserInput | undefined;
  if (command === "user") {
    if (
      action !== "create" ||
      positionals.length !== 2 ||
      tokens.filter((t) => t.kind === "option").length !==
        Object.keys(values).length ||
      !email?.trim() ||
      !role?.trim() ||
      (name !== undefined && !name.trim())
    )
      throw Error(createUsage);
    user = { email, name, role };
  } else if (
    positionals.length !== (readClient ? 3 : 1) ||
    (name !== undefined && command !== "generate") ||
    email !== undefined ||
    role !== undefined
  )
    throw Error(usage);
  const file = resolve(
    values.config ??
      (existsSync("felix.config.ts")
        ? "felix.config.ts"
        : "apps/api/felix.config.ts"),
  );
  if (!existsSync(file)) throw Error("Configuration not found: " + file);
  const cwd = dirname(file);
  const env = findUp(cwd, ".env");
  if (env) process.loadEnvFile(env);
  async function loadConfig(): Promise<ReturnType<typeof defineConfig>> {
    return (await import(pathToFileURL(file).href)).default;
  }
  if (readClient) {
    const client = await (await loadConfig()).publicClient();
    console.log(values.json ? JSON.stringify(client) : client.clientId);
    return;
  }
  if (command === "dev" || command === "build") {
    const config = await loadConfig();
    const webDir = resolve(cwd, config.webDir);
    const env: NodeJS.ProcessEnv = {};
    // Do not forward API credentials to the web toolchain.
    for (const key of [
      "PATH",
      "HOME",
      "USERPROFILE",
      "TMPDIR",
      "TEMP",
      "TMP",
      "SystemRoot",
      "LANG",
      "CI",
      "API_PORT",
    ])
      if (process.env[key]) env[key] = process.env[key];
    if (command === "build") {
      tool(webDir, "vite", ["build"], env);
      return;
    }
    const vite = executable(webDir, "vite");
    const client = await config.publicClient("local");
    console.log(
      "Felix Auth",
      client.name,
      client.clientId,
      client.redirectURIs[0],
    );
    const api = await config.run("start", file);
    if (!api) throw Error("Felix API failed to start");
    const address = api.address();
    if (address && typeof address !== "string")
      env.API_PORT = String(address.port);
    const web = spawn(process.execPath, [vite], {
      cwd: webDir,
      env,
      stdio: "inherit",
    });
    api.once("close", () => web.kill());
    web.once("error", (error) => {
      console.error(error.message);
      process.exitCode = 1;
    });
    web.once("close", (code) => {
      if (code) process.exitCode = code;
      if (api.listening) api.close();
    });
    return;
  }
  if (user) {
    const config = await loadConfig();
    const { createUser } = await import("./createUser.js");
    const id = await createUser(
      config.dbCredentials.url,
      await config.authTables(cwd),
      user,
    );
    console.log("User created", { id, role });
    return;
  }
  if (command === "generate" || command === "migrate") {
    tool(cwd, "drizzle-kit", [
      command,
      "--config=" + basename(file),
      ...(values.name ? ["--name", values.name] : []),
    ]);
    if (command === "migrate") {
      const config = await loadConfig();
      await config.migrateDbos();
    }
    return;
  }
  if (
    command !== "start" &&
    command !== "worker" &&
    command !== "export-schema" &&
    command !== "codegen"
  )
    throw Error(usage);
  const config = await loadConfig();
  await config.run(command === "codegen" ? "export-schema" : command, file);
  if (command === "codegen")
    tool(resolve(cwd, config.webDir), "graphql-codegen", [
      "--config",
      "codegen.ts",
    ]);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
