import { glob } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

export async function findModuleFiles(patterns: string[], cwd: string) {
  const matches = new Set<string>();
  for (const pattern of patterns) {
    let found = false;
    for await (const path of glob(pattern, {
      cwd,
      exclude: ["**/*.d.ts", "**/*.test.ts", "**/*.spec.ts"],
    })) {
      found = true;
      matches.add(pathToFileURL(resolve(cwd, path)).href);
    }
    if (!found) throw Error("No modules matched " + pattern);
  }
  return [...matches].sort();
}
