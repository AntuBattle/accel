// Bundles, with the esbuild vite brings, the bench (./bench.ts) and the real recognizer entry
// (src/main/voice/openvino/openVinoEntry.ts) into ./out for Electron to run.
import { realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const require = createRequire(realpathSync(join(root, "node_modules", "vite", "package.json")));
const { build } = require("esbuild");

await build({
  entryPoints: {
    bench: join(here, "bench.ts"),
    openVinoRecognizer: join(root, "src/main/voice/openvino/openVinoEntry.ts"),
  },
  outdir: join(here, "out"),
  outExtension: { ".js": ".mjs" },
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  external: ["electron"],
  alias: { "@shared": join(root, "src/shared"), "@core": join(root, "src/core") },
  logLevel: "warning",
});
console.log(`built ${join(here, "out")}`);
