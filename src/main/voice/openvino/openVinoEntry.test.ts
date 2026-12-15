import { EventEmitter } from "node:events";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { RecognizerRequest, RecognizerResponse } from "@shared/voiceRecognizer";
import { afterEach, describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../../tests/helpers/scratchDirs";
import { openVinoPaths } from "./manifest";

const loads = vi.hoisted(() => ({ dirs: [] as string[] }));

// The native runtime stands in; everything else is the real entry.
vi.mock("./whisper", async (original) => {
  const real = await original<typeof import("./whisper")>();
  return {
    ...real,
    openVinoHandler: (userDataDir: string) =>
      real.openVinoHandler(userDataDir, () => ({
        availableDevices: () => ["CPU", "GPU"],
        load: async (modelDir) => {
          loads.dirs.push(modelDir);
          return { transcribe: async (audio) => `heard ${audio.length} samples` };
        },
      })),
  };
});

class ParentPort extends EventEmitter {
  sent: RecognizerResponse[] = [];
  postMessage(message: RecognizerResponse) {
    this.sent.push(message);
    this.emit("sent");
  }
  ask(data: RecognizerRequest): Promise<RecognizerResponse | undefined> {
    const answered = new Promise<void>((resolve) => this.once("sent", resolve));
    this.emit("message", { data });
    return answered.then(() => this.sent.at(-1));
  }
}

const savedArgv = process.argv;
const savedFetch = globalThis.fetch;
afterEach(() => {
  process.argv = savedArgv;
  globalThis.fetch = savedFetch;
  delete (process as { parentPort?: unknown }).parentPort;
});

describe("the OpenVINO recognizer entry", () => {
  it("answers the voice helper's protocol from the data folder it is given, with no network", async () => {
    const userDataDir = scratchDir("openvino-entry-");
    const { model } = openVinoPaths(userDataDir);
    mkdirSync(model, { recursive: true });
    writeFileSync(join(model, "openvino_encoder_model.xml"), "<net/>");
    const port = new ParentPort();
    (process as { parentPort?: unknown }).parentPort = port;
    process.argv = [process.argv[0] ?? "node", "openVinoRecognizer.js", userDataDir];

    await import("./openVinoEntry");

    expect(await port.ask({ id: 1, type: "init" })).toEqual({ id: 1, type: "ready" });
    expect(await port.ask({ id: 2, type: "transcribe", audio: new Float32Array(32_000) })).toEqual({
      id: 2,
      type: "result",
      text: "heard 32000 samples",
    });
    expect(loads.dirs).toEqual([model]);
    await expect(fetch("https://example.com")).rejects.toThrow("no network");
  });
});
