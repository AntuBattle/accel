import * as m from "@shared/i18n/messages.generated";
import type { VoiceBackendFailure } from "@shared/voiceBackend";
import { RecognizerError } from "@shared/voiceRecognizer";
import { VoiceBackendFailed } from "./whisperClient";

/**
 * The line a selected backend's failure puts under the input: why, and
 * the clips it could not transcribe, in the order they were spoken, kept in
 * memory only until Built-in takes them or the line goes away
 * (docs/composer.md, "Voice").
 */
export type BackendFailedNotice = {
  kind: "backend-failed";
  failure: VoiceBackendFailure;
  clips: Float32Array[];
};

/**
 * The notice for a failed transcription: a selected backend's failure adds
 * its clip to the one already shown, or starts one; any other failure is
 * not one Built-in can take, so it answers null.
 */
export function backendFailedNotice(
  shown: { kind: string } | null,
  error: unknown,
): BackendFailedNotice | null {
  if (!(error instanceof VoiceBackendFailed)) return null;
  const earlier = shown?.kind === "backend-failed" ? (shown as BackendFailedNotice).clips : [];
  return { kind: "backend-failed", failure: error.failure, clips: [...earlier, error.clip] };
}

/** The line for a failure no backend's notice takes: why the graphics card failed, where it said. */
export function transcribeFailedWords(error: unknown): string {
  const failure = error instanceof RecognizerError ? error.failure : null;
  if (failure === "graphics-memory") return m.shellTranscribeGraphicsMemory();
  if (failure === "graphics-f16") return m.shellTranscribeGraphicsUnsupported();
  return m.shellTranscribeFailed();
}

/**
 * The line a failed transcription puts under the input: a selected
 * backend's failure offers Built-in for its clips; any other says so.
 */
export function transcribeFailedNotice(
  shown: { kind: string } | null,
  error: unknown,
): BackendFailedNotice | { kind: "error"; message: string } {
  return (
    backendFailedNotice(shown, error) ?? { kind: "error", message: transcribeFailedWords(error) }
  );
}
