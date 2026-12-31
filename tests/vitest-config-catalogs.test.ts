import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { scratchDir } from "./helpers/scratchDirs";

type Coverage = {
  result: { functions: { functionName: string; ranges: { count: number }[] }[] }[];
};

// Intent: compile once per run. Vitest loads its config once for the run and
// again for each project, and every load compiled every language's catalog,
// most of a small run's start-up. V8's own call counts are what a run did.
it("compiles the catalogs once however often Vitest loads the config", () => {
  const coverage = scratchDir("infinitary-config-calls-");
  const run = spawnSync(
    process.execPath,
    ["node_modules/vitest/vitest.mjs", "list", "--project", "pure", "src/shared/accounts.test.ts"],
    { encoding: "utf8", env: { ...process.env, NODE_V8_COVERAGE: coverage } },
  );
  expect(run.status, run.stdout + run.stderr).toBe(0);
  let compiles = 0;
  for (const file of readdirSync(coverage)) {
    const { result } = JSON.parse(readFileSync(join(coverage, file), "utf8")) as Coverage;
    for (const script of result)
      for (const called of script.functions)
        if (called.functionName === "compileCatalogs") compiles += called.ranges[0]?.count ?? 0;
  }
  expect(compiles).toBe(1);
}, 180_000);
