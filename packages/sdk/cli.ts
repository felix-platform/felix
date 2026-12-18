#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import type { defineConfig } from "./index.js";

const usage =
  "felix <start|worker|generate|migrate|codegen|export-schema> [--config path] [--name migration]";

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
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      config: { type: "string" },
      name: { type: "string" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help) {
    console.log(usage);
    return;
  }
  const [command] = positionals;
  if (positionals.length !== 1 || (values.name && command !== "generate"))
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
