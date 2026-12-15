import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { delimiter, join } from "node:path";
import {
  createSpeechHandler,
  type RecognizerRequest,
  type RecognizerResponse,
} from "@shared/voiceRecognizer";
import { hostPlatformProfile } from "../../../core/platform";
import { openVinoPaths } from "./manifest";

/** A loaded Whisper pipeline: 16 kHz mono PCM in, its words out. */
export type OpenVinoWhisper = { transcribe: (audio: Float32Array) => Promise<string> };

/** The slice of the OpenVINO runtime the recognizer uses; a stand-in in tests. */
export type OpenVinoBindings = {
  /** The devices OpenVINO's Core lists, such as `CPU`, `GPU` or `GPU.0`. */
  availableDevices: () => string[];
  load: (
    modelDir: string,
    device: "GPU" | "CPU",
    properties: Record<string, string>,
  ) => Promise<OpenVinoWhisper>;
};

type Callback<T> = (error: Error | null, result: T) => void;

/** The native GenAI addon's WhisperPipeline, which the package's own wrapper promisifies. */
type NativeWhisperPipeline = {
  init: (
    modelDir: string,
    device: string,
    properties: Record<string, string>,
    done: Callback<unknown>,
  ) => void;
  generate: (
    audio: Float32Array,
    config: Record<string, unknown>,
    streamer: undefined,
    done: Callback<{ texts?: string[] }>,
  ) => void;
};

type NativeOpenVino = { Core: new () => { getAvailableDevices: () => string[] } };
type NativeGenAi = {
  setOpenvinoAddon: (addon: NativeOpenVino) => void;
  WhisperPipeline: new () => NativeWhisperPipeline;
};

/**
 * Loads the native addons from the downloaded runtime rather than from
 * node_modules: the npm packages' JavaScript requires `../bin/*.node` beside
 * itself, which an installed app cannot write to, so the recognizer speaks to
 * the addons directly. On Linux the GenAI addon finds the OpenVINO libraries
 * through its own `$ORIGIN/../../openvino-node/bin`; Windows finds DLLs on
 * PATH, as the package's own loader arranges.
 */
export function nativeBindings(userDataDir: string): OpenVinoBindings {
  const paths = openVinoPaths(userDataDir);
  if (!existsSync(paths.runtime)) throw new Error("The OpenVINO runtime is not downloaded.");
  if (hostPlatformProfile().windows) {
    process.env.PATH = `${paths.openVinoBin}${delimiter}${process.env.PATH ?? ""}`;
  }
  const load = createRequire(join(paths.runtime, "index.js"));
  const openVino = load(join(paths.openVinoBin, "ov_node_addon.node")) as NativeOpenVino;
  const genAi = load(join(paths.genAiBin, "genai_node_addon.node")) as NativeGenAi;
  genAi.setOpenvinoAddon(openVino);
  return {
    availableDevices: () => new openVino.Core().getAvailableDevices(),
    load: async (modelDir, device, properties) => {
      const pipeline = new genAi.WhisperPipeline();
      await new Promise<void>((resolve, reject) =>
        pipeline.init(modelDir, device, properties, (error) => (error ? reject(error) : resolve())),
      );
      return {
        transcribe: (audio) =>
          new Promise((resolve, reject) =>
            pipeline.generate(audio, {}, undefined, (error, result) =>
              error ? reject(error) : resolve((result.texts?.[0] ?? "").trim()),
            ),
          ),
      };
    },
  };
}

/** GPU when OpenVINO lists one, otherwise the processor. */
export function openVinoDevice(devices: readonly string[]): "GPU" | "CPU" {
  return devices.some((device) => device === "GPU" || device.startsWith("GPU.")) ? "GPU" : "CPU";
}

/**
 * The OpenVINO recognizer's request handler, with the built-in recognizer's
 * semantics (`createSpeechHandler`): the pipeline loads on the first request,
 * `init` warms it up once, requests run one at a time. Without the model on
 * disk `load` gives nothing, so `init` answers ready and `transcribe` empty.
 * No language is named, so Whisper detects it.
 */
export function openVinoHandler(
  userDataDir: string,
  bindings: () => OpenVinoBindings = () => nativeBindings(userDataDir),
): (request: RecognizerRequest) => Promise<RecognizerResponse> {
  const paths = openVinoPaths(userDataDir);
  return createSpeechHandler(
    async () => {
      if (!existsSync(join(paths.model, "openvino_encoder_model.xml"))) return null;
      const runtime = bindings();
      return runtime.load(paths.model, openVinoDevice(runtime.availableDevices()), {
        CACHE_DIR: paths.cache,
      });
    },
    (whisper, audio) => whisper.transcribe(audio),
  );
}
