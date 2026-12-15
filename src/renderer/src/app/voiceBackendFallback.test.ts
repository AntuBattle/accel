import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Listening, voiceController } from "../voice/voiceController";
import { VoiceBackendFailed } from "../voice/whisperClient";
import { followDictationKey } from "./dictationKey";
import { useShellStore } from "./store";
import { resetShell, settle } from "./storeTestKit";

/**
 * A selected backend that cannot transcribe (docs/architecture.md section
 * 8, "The transcription backend"): the line under the input says why and
 * offers Built-in for the same clips, which land where the words would have.
 */

const state = () => useShellStore.getState();

let handlers: Record<string, Array<(event: unknown) => void>>;
let listening: Listening | null;
let finished: { resolve: (text: string | null) => void; reject: (error: unknown) => void };
let clock = 0;
let stopKey: () => void;
let transcribe: ReturnType<typeof vi.fn>;

const fire = (type: "keydown" | "keyup", at: number) => {
  clock = at;
  for (const handler of handlers[type] ?? [])
    handler({ code: "AltRight", key: "Alt", repeat: false, preventDefault() {} });
};
const tap = async (at: number) => {
  fire("keydown", at);
  fire("keyup", at + 100);
  await settle();
};

const unreachable = (clip: Float32Array) =>
  new VoiceBackendFailed({ backend: "external", reason: "unreachable" }, clip);

beforeEach(() => {
  handlers = {};
  listening = null;
  transcribe = vi.fn(async (audio: Float32Array) => ({
    kind: "text" as const,
    text: audio[0] === 1 ? "first words" : "second words",
  }));
  vi.stubGlobal("window", {
    addEventListener: (type: string, handler: (event: unknown) => void) => {
      handlers[type] ??= [];
      handlers[type].push(handler);
    },
    removeEventListener: () => {},
    infinitary: {
      voice: { micAccess: async () => ({ access: "granted" }), transcribe },
      keyboard: { onTaken: () => () => {} },
    },
  });
  vi.spyOn(performance, "now").mockImplementation(() => clock);
  vi.spyOn(voiceController, "start").mockImplementation(async (opened) => {
    listening = opened;
  });
  vi.spyOn(voiceController, "finish").mockImplementation(
    () =>
      new Promise<string | null>((resolve, reject) => {
        finished = { resolve, reject };
      }),
  );
  vi.spyOn(voiceController, "abandon").mockImplementation(() => {});
  useShellStore.setState({
    view: "home",
    dictation: { enabled: true, key: "AltRight" },
    voiceSupported: true,
    voiceModelReady: true,
    firstRun: null,
    firstRunSettled: true,
    inputText: "Note:",
    inputCaret: 5,
  });
  stopKey = followDictationKey();
});

afterEach(() => {
  stopKey();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  resetShell();
});

describe("a backend that cannot transcribe", () => {
  it("keeps every failed clip in order and sends them to Built-in on one click", async () => {
    const first = new Float32Array([1, 0]);
    const last = new Float32Array([2, 0]);
    await tap(0);
    listening?.onPieceFailed(unreachable(first));
    await tap(5_000);
    finished.reject(unreachable(last));
    await settle();

    expect(state().voiceNotice).toEqual({
      kind: "backend-failed",
      failure: { backend: "external", reason: "unreachable" },
      clips: [first, last],
    });

    state().retryFailedWithBuiltin();
    await settle();
    expect(transcribe.mock.calls).toEqual([
      [first, { backend: "builtin" }],
      [last, { backend: "builtin" }],
    ]);
    expect(state()).toMatchObject({
      voiceNotice: null,
      transcribing: false,
      inputText: "Note: first words second words ",
    });
  });

  it("lets the clips go when the line is closed", async () => {
    await tap(0);
    await tap(5_000);
    finished.reject(unreachable(new Float32Array([1])));
    await settle();
    state().dismissVoiceNotice();
    expect(state().voiceNotice).toBeNull();
    state().retryFailedWithBuiltin();
    await settle();
    expect(transcribe).not.toHaveBeenCalled();
  });

  it("says Built-in's own failure in the usual words, with nothing to retry", async () => {
    await tap(0);
    await tap(5_000);
    finished.reject(new Error("The voice helper stopped working."));
    await settle();
    expect(state().voiceNotice).toMatchObject({ kind: "error" });
  });
});
