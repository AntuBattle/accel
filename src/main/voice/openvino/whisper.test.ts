import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { RecognizerResponse } from "@shared/voiceRecognizer";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../../tests/helpers/scratchDirs";
import { openVinoPaths } from "./manifest";
import { type OpenVinoBindings, openVinoDevice, openVinoHandler } from "./whisper";

/** A stand-in for the native runtime that records what it was asked. */
function standIn(devices: string[], words = "hello there") {
  const calls = {
    loads: [] as Array<{ modelDir: string; device: string; properties: Record<string, string> }>,
    heard: [] as number[],
  };
  const bindings: OpenVinoBindings = {
    availableDevices: () => devices,
    load: async (modelDir, device, properties) => {
      calls.loads.push({ modelDir, device, properties });
      return {
        transcribe: async (audio) => {
          calls.heard.push(audio.length);
          return words;
        },
      };
    },
  };
  return { bindings, calls };
}

function withModel(): string {
  const userDataDir = scratchDir("openvino-whisper-");
  const { model } = openVinoPaths(userDataDir);
  mkdirSync(model, { recursive: true });
  writeFileSync(join(model, "openvino_encoder_model.xml"), "<net/>");
  return userDataDir;
}

describe("openVinoDevice", () => {
  it("runs on the GPU when OpenVINO lists one, otherwise on the processor", () => {
    expect(openVinoDevice(["CPU", "GPU"])).toBe("GPU");
    expect(openVinoDevice(["CPU", "GPU.0", "GPU.1"])).toBe("GPU");
    expect(openVinoDevice(["CPU", "NPU"])).toBe("CPU");
  });
});

describe("openVinoHandler", () => {
  it("loads once on the GPU with the compiled-model cache, warms up once, then transcribes", async () => {
    const userDataDir = withModel();
    const { bindings, calls } = standIn(["CPU", "GPU"]);
    const handle = openVinoHandler(userDataDir, () => bindings);
    expect(await handle({ id: 1, type: "init" })).toEqual({ id: 1, type: "ready" });
    expect(await handle({ id: 2, type: "init" })).toEqual({ id: 2, type: "ready" });
    const words = await handle({ id: 3, type: "transcribe", audio: new Float32Array(16_000) });
    expect(words).toEqual({ id: 3, type: "result", text: "hello there" });
    const paths = openVinoPaths(userDataDir);
    expect(calls.loads).toEqual([
      { modelDir: paths.model, device: "GPU", properties: { CACHE_DIR: paths.cache } },
    ]);
    // One 0.5 s warm-up pass, then the recording.
    expect(calls.heard).toEqual([8_000, 16_000]);
  });

  it("falls back to the processor when OpenVINO lists no GPU", async () => {
    const { bindings, calls } = standIn(["CPU"]);
    await openVinoHandler(withModel(), () => bindings)({ id: 1, type: "init" });
    expect(calls.loads[0]?.device).toBe("CPU");
  });

  it("answers ready and no words without the model, never loading the runtime", async () => {
    let loaded = false;
    const handle = openVinoHandler(scratchDir("openvino-whisper-"), () => {
      loaded = true;
      throw new Error("not expected");
    });
    expect(await handle({ id: 1, type: "init" })).toEqual({ id: 1, type: "ready" });
    expect(await handle({ id: 2, type: "transcribe", audio: new Float32Array(10) })).toEqual({
      id: 2,
      type: "result",
      text: "",
    });
    expect(loaded).toBe(false);
  });

  it("answers an error when the runtime fails to load, and tries again on the next request", async () => {
    const { bindings } = standIn(["CPU"]);
    let attempts = 0;
    const handle = openVinoHandler(withModel(), () => {
      attempts += 1;
      if (attempts === 1) throw new Error("libOpenCL.so.1: cannot open shared object file");
      return bindings;
    });
    const failed: RecognizerResponse = await handle({ id: 1, type: "init" });
    expect(failed).toEqual({
      id: 1,
      type: "error",
      message: "libOpenCL.so.1: cannot open shared object file",
    });
    expect(await handle({ id: 2, type: "init" })).toEqual({ id: 2, type: "ready" });
  });
});
