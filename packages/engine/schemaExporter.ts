import { printSchema } from "graphql";
import { writeFile } from "node:fs/promises";
import type { postgraphile } from "postgraphile";

export async function exportSchema(
  engine: ReturnType<typeof postgraphile>,
  output: URL,
) {
  await writeFile(output, printSchema(await engine.getSchema()));
}
