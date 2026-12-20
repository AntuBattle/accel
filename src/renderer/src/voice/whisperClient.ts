import type { VoiceBackendFailure, VoiceTranscribeOptions } from "@shared/voiceBackend";
import { RecognizerClient, type RecognizerPlace } from "@shared/voiceRecognizer";

/**
 * Where this window's recordings are transcribed (docs/architecture.md
 * section 8, "Where speech runs"). Where this computer's speech library can
 * use its graphics card the voice helper, a process of its own, holds the
 * model, and the window only hands it each recording; where it cannot, a Web
 * Worker in the window does; with no graphics card, nothing does. Asked once
 * per window while answered; a refused ask (the first mate has not welcomed
 * the window yet) is not kept, so the next one asks anew.
 */
let place: Promise<RecognizerPlace> | null = null;

export function recognizerPlace(): Promise<RecognizerPlace> {
  place ??= window.infinitary.voice.recognizer().then(
    ({ where }) => where,
    () => {
      place = null;
      return "window" as const;
    },
  );
  return place;
}

/** The in-window recognizer: a Web Worker started on first use and released after three idle minutes. */
const inWindow = new RecognizerClient((events) => {
  const worker = new Worker(new URL("./whisper.worker.ts", import.meta.url), { type: "module" });
  worker.addEventListener("message", (event) => events.message(event.data));
  worker.addEventListener("error", (event) => {
    events.failed(new Error(event.message || "The voice helper stopped working."));
  });
  return {
    // The prepared clip moves into the worker without a copy.
    post: (request) =>
      worker.postMessage(request, request.type === "transcribe" ? [request.audio.buffer] : []),
    stop: () => worker.terminate(),
  };
});

/**
 * A selected backend's failure on one clip, with the clip itself, kept in
 * memory only until Built-in transcribes it or the notice goes away.
 */
export class VoiceBackendFailed extends Error {
  constructor(
    readonly failure: VoiceBackendFailure,
    readonly clip: Float32Array,
  ) {
    // i18n-exempt: never shown; the notice words the failure (VoiceNotice.tsx)
    super(`${failure.backend} could not transcribe the clip (${failure.reason}).`);
    this.name = "VoiceBackendFailed";
  }
}

/**
 * Loads the selected backend's recognizer while the person talks: the main
 * process primes it, or says Built-in runs in this window's worker.
 */
export async function warmUpWhisper(): Promise<void> {
  const { where } = await window.infinitary.voice.warmUp();
  if (where === "in-window") await inWindow.warmUp();
}

/**
 * Transcribes 16kHz mono PCM to text with the backend selected now
 * (docs/architecture.md section 8, "The transcription backend"), or with
 * Built-in when `backend` says so. A selected backend that fails throws
 * `VoiceBackendFailed` carrying the clip, so Built-in can take it.
 */
export async function transcribeAudio(
  audio: Float32Array,
  options: VoiceTranscribeOptions = {},
): Promise<string> {
  const answer = await window.infinitary.voice.transcribe(audio, options);
  if (answer.kind === "text") return answer.text;
  if (answer.kind === "failed") throw new VoiceBackendFailed(answer.failure, audio);
  return inWindow.transcribe(audio);
}
