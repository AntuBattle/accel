import type { VoiceBackendFailure, VoiceTranscribeOptions } from "@shared/voiceBackend";
import { RecognizerClient, RecognizerError, type RecognizerPlace } from "@shared/voiceRecognizer";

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
 * Keeps a failure of the window's recognizer in the voice log, which the
 * main process writes, then fails as before. The helper's failures are
 * logged in the main process itself.
 */
const loggedInWindow =
  (request: "warm-up" | "transcription") =>
  (error: unknown): never => {
    // The channel takes 4,000 characters; a library's error is far shorter.
    const message = (error instanceof Error ? error.message : String(error)).slice(0, 4000);
    void window.infinitary.voice.windowFailure({ request, message }).catch(() => {});
    throw error;
  };

/**
 * Loads the selected backend's recognizer while the person talks: the main
 * process primes it, or says Built-in runs in this window's worker.
 */
export async function warmUpWhisper(): Promise<void> {
  const { where } = await window.infinitary.voice.warmUp();
  if (where === "in-window") await inWindow.warmUp().catch(loggedInWindow("warm-up"));
}

/**
 * Transcribes 16kHz mono PCM to text with the backend selected now
 * (docs/architecture.md section 8, "The transcription backend"), or with
 * Built-in when `backend` says so. A selected backend that fails throws
 * `VoiceBackendFailed` carrying the clip, so Built-in can take it; a failure
 * the window words itself is a `RecognizerError` with its reason.
 */
export async function transcribeAudio(
  audio: Float32Array,
  options: VoiceTranscribeOptions = {},
): Promise<string> {
  const answer = await window.infinitary.voice.transcribe(audio, options);
  if (answer.kind === "text") return answer.text;
  if (answer.kind === "failed") throw new VoiceBackendFailed(answer.failure, audio);
  if (answer.kind === "recognizer-failure") {
    throw new RecognizerError(answer.failure, answer.failure);
  }
  return inWindow.transcribe(audio).catch(loggedInWindow("transcription"));
}

/**
 * Ends the in-window recognizer now, as Dictation off does, so a pass still
 * running stops using the graphics card (#1686). The voice helper is the
 * main process's to end, which Dictation off also does.
 */
export function releaseWhisper(): void {
  inWindow.release();
}
