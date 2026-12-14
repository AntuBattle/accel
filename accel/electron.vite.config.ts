import { resolve } from "node:path";
import { normalizePath, type Plugin } from "vite";
import upstream from "../electron.vite.config";

// Infinitary's own build, unchanged, with Accel's mascot drawn on the home
// stage: the painter the character imports is swapped for accel/mascot-painter.ts.
const firstmate = normalizePath(resolve(__dirname, "../src/renderer/src/character/Firstmate.tsx"));

const mascot: Plugin = {
  name: "accel-mascot",
  enforce: "pre",
  resolveId(source, importer) {
    if (source === "./firstmatePainter" && importer && normalizePath(importer.replace(/\?.*$/, "")) === firstmate) {
      return resolve(__dirname, "mascot-painter.ts");
    }
  },
};

if (typeof upstream !== "object" || !upstream.renderer) {
  throw new Error("Infinitary's electron.vite.config.ts no longer exports a config with a renderer.");
}

export default {
  ...upstream,
  renderer: { ...upstream.renderer, plugins: [mascot, ...(upstream.renderer.plugins ?? [])] },
};
