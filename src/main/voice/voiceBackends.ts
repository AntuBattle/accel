import type { RecognizerPlace } from "@shared/voice";
import type {
  ExternalVoiceBackend,
  FallibleVoiceBackend,
  OpenVinoAbility,
  OpenVinoAbilityView,
  VoiceBackend,
  VoiceTranscribeOptions,
  VoiceTranscript,
} from "@shared/voiceBackend";
import { RecognizerClient, RecognizerError, type StartRecognizer } from "@shared/voiceRecognizer";
import { externalRecognizer } from "./externalRecognizer";

/**
 * The OpenVINO engine (`src/main/voice/openvino`), bound to this app's data
 * folder and helper entry by its caller. A build without it leaves the
 * option unavailable.
 */
export type OpenVinoEngine = {
  ability: () => Promise<OpenVinoAbility>;
  download: (onProgress: (fraction: number) => void, signal?: AbortSignal) => Promise<void>;
  start: () => StartRecognizer;
};

export type VoiceBackendsOptions = {
  /** The saved backend, read on every clip so a change applies to the next one. */
  backend: () => VoiceBackend;
  /** Where Built-in runs on this computer (`speechPlace`). */
  place: () => Promise<RecognizerPlace>;
  /** Built-in in the voice helper (`createVoiceHelper`). */
  builtin: Pick<RecognizerClient, "warmUp" | "transcribe" | "release">;
  openVino?: OpenVinoEngine;
  /** The external endpoint's recognizer; a stand-in in tests. */
  external?: (backend: ExternalVoiceBackend) => StartRecognizer;
};

/**
 * Routes each clip to the backend selected when it arrives
 * (docs/architecture.md section 8, "The transcription backend"). Each
 * backend keeps its own `RecognizerClient`, started on first use and
 * released when idle; an external endpoint's client is replaced when its
 * address or model changes. Built-in is today's path unchanged: the voice
 * helper, or the window's own worker where the helper cannot run.
 */
export class VoiceBackends {
  private openVinoClient: RecognizerClient | null = null;
  private externalClient: { key: string; client: RecognizerClient } | null = null;

  constructor(private readonly options: VoiceBackendsOptions) {}

  /** Primes the selected backend; `in-window` when Built-in runs in the window here. */
  async warmUp(): Promise<"host" | "in-window"> {
    const backend = this.options.backend();
    if (backend.kind === "builtin") {
      if ((await this.options.place()) !== "helper") return "in-window";
      await this.options.builtin.warmUp();
      return "host";
    }
    await this.clientFor(backend)?.warmUp();
    return "host";
  }

  /** One clip's words from the selected backend, or from Built-in when the clip asks for it. */
  async transcribe(audio: Float32Array, options: VoiceTranscribeOptions): Promise<VoiceTranscript> {
    const backend: VoiceBackend =
      options.backend === "builtin" ? { kind: "builtin" } : this.options.backend();
    if (backend.kind === "builtin") {
      if ((await this.options.place()) !== "helper") return { kind: "in-window" };
      try {
        return { kind: "text", text: await this.options.builtin.transcribe(audio) };
      } catch (error) {
        // A reason the window words itself crosses as a typed answer, since an
        // invoke's rejection reaches the window as words alone.
        if (error instanceof RecognizerError && error.failure)
          return { kind: "recognizer-failure", failure: error.failure };
        throw error;
      }
    }
    const client = this.clientFor(backend);
    if (!client) return failed(backend.kind, "not-set-up");
    try {
      return { kind: "text", text: await client.transcribe(audio) };
    } catch (error) {
      if (error instanceof RecognizerError && error.reason) {
        return failed(backend.kind, error.reason, error.status);
      }
      return failed(backend.kind, "failed");
    }
  }

  async openVinoAbility(): Promise<OpenVinoAbilityView> {
    return this.options.openVino ? this.options.openVino.ability() : { kind: "absent" };
  }

  /** Downloads the OpenVINO engine, then says what it can do. */
  async downloadOpenVino(onProgress: (fraction: number) => void): Promise<OpenVinoAbilityView> {
    const engine = this.options.openVino;
    if (!engine) return { kind: "absent" };
    await engine.download(onProgress);
    return engine.ability();
  }

  /** Ends every backend's recognizer. */
  release(): void {
    this.options.builtin.release();
    this.openVinoClient?.release();
    this.externalClient?.client.release();
  }

  private clientFor(backend: Exclude<VoiceBackend, { kind: "builtin" }>): RecognizerClient | null {
    if (backend.kind === "openvino") {
      const engine = this.options.openVino;
      if (!engine) return null;
      this.openVinoClient ??= new RecognizerClient(engine.start());
      return this.openVinoClient;
    }
    const key = JSON.stringify([backend.baseUrl, backend.model]);
    if (this.externalClient?.key !== key) {
      this.externalClient?.client.release(new Error("The endpoint changed."));
      const start = (this.options.external ?? ((b) => externalRecognizer(b)))(backend);
      this.externalClient = { key, client: new RecognizerClient(start) };
    }
    return this.externalClient.client;
  }
}

function failed(
  backend: FallibleVoiceBackend,
  reason: NonNullable<RecognizerError["reason"]>,
  status?: number,
): VoiceTranscript {
  return {
    kind: "failed",
    failure: { backend, reason, ...(status === undefined ? {} : { status }) },
  };
}
