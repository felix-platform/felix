#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import type { UserInput } from "./createUser.js";
import type { defineConfig } from "./index.js";

const createUsage = [
  "felix user create --email <email> --role <code> [--name <name>] [--config path]",
  "felix user create --subject <sub> --role <code> --name <name> [--config path]",
].join("\n");
const usage =
  "felix <start|worker|generate|migrate|codegen|export-schema> [--config path] [--name migration]\n" +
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

function tool(cwd: string, name: string, args: string[]) {
  const path = findUp(cwd, "node_modules/.bin/" + name);
  if (!path) throw Error(name + " is not installed. Run npm ci.");
  execFileSync(process.execPath, [path, ...args], { cwd, stdio: "inherit" });
}

async function main() {
  const { positionals, values, tokens } = parseArgs({
    allowPositionals: true,
    tokens: true,
    options: {
      config: { type: "string" },
      name: { type: "string" },
      email: { type: "string" },
      subject: { type: "string" },
      role: { type: "string" },
      help: { type: "boolean", short: "h" },
    },
  });
  const [command, action] = positionals;
  if (values.help) {
    console.log(command === "user" ? createUsage : usage);
    return;
  }
  const { email, subject, name, role } = values;
  let user: UserInput | undefined;
  if (command === "user") {
    if (
      action !== "create" ||
      positionals.length !== 2 ||
      tokens.filter((t) => t.kind === "option").length !==
        Object.keys(values).length ||
      !role?.trim() ||
      (name !== undefined && !name.trim())
    )
      throw Error(createUsage);
    if (email !== undefined && subject === undefined)
      user = { email, name, role };
    else if (
      email === undefined &&
      subject &&
      subject.trim() === subject &&
      name
    )
      user = { subject, name, role };
    else throw Error(createUsage);
  } else if (
    positionals.length !== 1 ||
    (name !== undefined && command !== "generate") ||
    email !== undefined ||
    subject !== undefined ||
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
