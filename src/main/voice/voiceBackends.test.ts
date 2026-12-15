import type { RecognizerPlace } from "@shared/voice";
import type { ExternalVoiceBackend, VoiceBackend } from "@shared/voiceBackend";
import {
  RecognizerClient,
  type RecognizerResponse,
  type StartRecognizer,
} from "@shared/voiceRecognizer";
import { describe, expect, it, vi } from "vitest";
import { type OpenVinoEngine, VoiceBackends } from "./voiceBackends";

/** A recognizer stand-in that answers every clip with `words`, or fails as `failure` says. */
function standIn(
  words: string,
  failure?: Omit<Extract<RecognizerResponse, { type: "error" }>, "id" | "type">,
) {
  const clips: Float32Array[] = [];
  const started = vi.fn();
  const start: StartRecognizer = (events) => {
    started();
    return {
      post: (request) => {
        queueMicrotask(() => {
          if (request.type === "init") return events.message({ id: request.id, type: "ready" });
          clips.push(request.audio);
          events.message(
            failure
              ? { id: request.id, type: "error", ...failure }
              : { id: request.id, type: "result", text: words },
          );
        });
      },
      stop: () => {},
    };
  };
  return { start, clips, started };
}

function setUp(options: { place?: RecognizerPlace; openVino?: OpenVinoEngine } = {}) {
  let saved: VoiceBackend = { kind: "builtin" };
  const builtin = standIn("from built-in");
  const endpoints: Array<{
    backend: ExternalVoiceBackend;
    recognizer: ReturnType<typeof standIn>;
  }> = [];
  const backends = new VoiceBackends({
    backend: () => saved,
    place: async () => options.place ?? "helper",
    builtin: new RecognizerClient(builtin.start),
    ...(options.openVino ? { openVino: options.openVino } : {}),
    external: (backend) => {
      const recognizer = standIn(`from ${backend.baseUrl} with ${backend.model}`);
      endpoints.push({ backend, recognizer });
      return recognizer.start;
    },
  });
  return {
    backends,
    builtin,
    endpoints,
    select: (backend: VoiceBackend) => {
      saved = backend;
    },
  };
}

const clip = () => new Float32Array([0.1, 0.2, 0.3]);

describe("routing each clip to the selected backend", () => {
  it("follows a change of setting on the very next clip, with no restart", async () => {
    const { backends, select, endpoints } = setUp();
    await expect(backends.transcribe(clip(), {})).resolves.toEqual({
      kind: "text",
      text: "from built-in",
    });
    select({ kind: "external", baseUrl: "http://a:8000", model: "m1" });
    await expect(backends.transcribe(clip(), {})).resolves.toEqual({
      kind: "text",
      text: "from http://a:8000 with m1",
    });
    select({ kind: "external", baseUrl: "http://b:9000/", model: "m2" });
    await expect(backends.transcribe(clip(), {})).resolves.toEqual({
      kind: "text",
      text: "from http://b:9000/ with m2",
    });
    select({ kind: "builtin" });
    await expect(backends.transcribe(clip(), {})).resolves.toMatchObject({
      text: "from built-in",
    });
    expect(endpoints.map(({ backend }) => backend.baseUrl)).toEqual([
      "http://a:8000",
      "http://b:9000/",
    ]);
  });

  it("keeps one client per endpoint while its address and model stay the same", async () => {
    const { backends, select, endpoints } = setUp();
    select({ kind: "external", baseUrl: "http://a:8000", model: "m1" });
    await backends.warmUp();
    await backends.transcribe(clip(), {});
    await backends.transcribe(clip(), {});
    expect(endpoints).toHaveLength(1);
    expect(endpoints[0]?.recognizer.started).toHaveBeenCalledOnce();
    expect(endpoints[0]?.recognizer.clips).toHaveLength(2);
  });

  it("tells the window to use its own worker where Built-in runs there", async () => {
    const { backends, builtin } = setUp({ place: "window" });
    await expect(backends.warmUp()).resolves.toBe("in-window");
    await expect(backends.transcribe(clip(), {})).resolves.toEqual({ kind: "in-window" });
    expect(builtin.started).not.toHaveBeenCalled();
  });

  it("names the failure and lets the same clip go to Built-in when the clip asks", async () => {
    const failing = standIn("", { message: "connection refused", reason: "unreachable" });
    const openVino: OpenVinoEngine = {
      ability: async () => ({ kind: "ready", device: "GPU", recommended: true }),
      download: async () => {},
      start: () => failing.start,
    };
    const { backends, select, builtin } = setUp({ openVino });
    select({ kind: "openvino" });
    const audio = clip();
    await expect(backends.transcribe(audio, {})).resolves.toEqual({
      kind: "failed",
      failure: { backend: "openvino", reason: "unreachable" },
    });
    await expect(backends.transcribe(audio, { backend: "builtin" })).resolves.toEqual({
      kind: "text",
      text: "from built-in",
    });
    expect(failing.clips).toEqual([audio]);
    expect(builtin.clips).toEqual([audio]);
  });

  it("carries an endpoint's HTTP status", async () => {
    const refusing = standIn("", { message: "503", reason: "refused", status: 503 });
    const { backends, select } = setUp({
      openVino: {
        ability: async () => ({ kind: "ready", device: "CPU", recommended: false }),
        download: async () => {},
        start: () => refusing.start,
      },
    });
    select({ kind: "openvino" });
    await expect(backends.transcribe(clip(), {})).resolves.toEqual({
      kind: "failed",
      failure: { backend: "openvino", reason: "refused", status: 503 },
    });
  });

  it("says OpenVINO is not set up in a build without the engine", async () => {
    const { backends, select } = setUp();
    select({ kind: "openvino" });
    await expect(backends.transcribe(clip(), {})).resolves.toEqual({
      kind: "failed",
      failure: { backend: "openvino", reason: "not-set-up" },
    });
    await expect(backends.openVinoAbility()).resolves.toEqual({ kind: "absent" });
    await expect(backends.downloadOpenVino(() => {})).resolves.toEqual({ kind: "absent" });
  });

  it("downloads the engine with its progress and answers what it can do after", async () => {
    let downloaded = false;
    const progress: number[] = [];
    const { backends } = setUp({
      openVino: {
        ability: async () =>
          downloaded
            ? { kind: "ready", device: "GPU", recommended: true }
            : { kind: "needs-download", recommended: true, bytes: 300_000_000 },
        download: async (onProgress) => {
          onProgress(0.5);
          onProgress(1);
          downloaded = true;
        },
        start: () => standIn("").start,
      },
    });
    await expect(backends.openVinoAbility()).resolves.toMatchObject({ kind: "needs-download" });
    await expect(backends.downloadOpenVino((f) => progress.push(f))).resolves.toEqual({
      kind: "ready",
      device: "GPU",
      recommended: true,
    });
    expect(progress).toEqual([0.5, 1]);
  });
});
