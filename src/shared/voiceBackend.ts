import { z } from "zod";
import { recognizerFailureSchema } from "./voice";

/**
 * Which recognizer turns a dictated clip into words (docs/architecture.md
 * section 8, "The transcription backend"): Whisper as the app ships it, the
 * OpenVINO engine on this computer, or a speech endpoint the person runs
 * elsewhere that answers OpenAI's `/v1/audio/transcriptions`. Only the
 * transcribe step follows it; the key, the recording and where the words
 * land stay the same.
 */
export const voiceBackendKindSchema = z.enum(["builtin", "openvino", "external"]);
export type VoiceBackendKind = z.infer<typeof voiceBackendKindSchema>;

/** An endpoint's base address: http or https, kept exactly as typed. */
export const voiceEndpointUrlSchema = z
  .string()
  .min(1)
  .max(2048)
  .refine((value) => {
    if (!URL.canParse(value)) return false;
    const { protocol } = new URL(value);
    return protocol === "http:" || protocol === "https:";
  });

export const voiceBackendSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("builtin") }),
  z.object({ kind: z.literal("openvino") }),
  z.object({
    kind: z.literal("external"),
    baseUrl: voiceEndpointUrlSchema,
    model: z.string().min(1).max(256),
  }),
]);
export type VoiceBackend = z.infer<typeof voiceBackendSchema>;
export type ExternalVoiceBackend = Extract<VoiceBackend, { kind: "external" }>;

export const DEFAULT_VOICE_BACKEND: VoiceBackend = { kind: "builtin" };

/** The backends a clip can fail on and fall back from: every one but Built-in. */
export const fallibleVoiceBackendSchema = z.enum(["openvino", "external"]);
export type FallibleVoiceBackend = z.infer<typeof fallibleVoiceBackendSchema>;

/**
 * Why a selected backend gave no words, so the window says it in the
 * person's language: `not-set-up` for an engine this computer lacks or has
 * not downloaded, `unreachable` for an endpoint that did not answer,
 * `refused` for one that answered with an HTTP error, `bad-answer` for one
 * whose answer held no text, and `failed` for anything else.
 */
export const voiceFailureReasonSchema = z.enum([
  "not-set-up",
  "unreachable",
  "refused",
  "bad-answer",
  "failed",
]);
export type VoiceFailureReason = z.infer<typeof voiceFailureReasonSchema>;

/** A selected backend's failure on one clip. */
export const voiceBackendFailureSchema = z.object({
  backend: fallibleVoiceBackendSchema,
  reason: voiceFailureReasonSchema,
  /** The endpoint's HTTP status, for `refused`. */
  status: z.number().int().optional(),
});
export type VoiceBackendFailure = z.infer<typeof voiceBackendFailureSchema>;

/**
 * What the OpenVINO engine says it can do on this computer
 * (`src/main/voice/openvino`), plus `absent` for a build that carries no
 * engine. `installHint` (a command) and `system` (`<platform> <arch>`) are
 * shown as they come, beside catalog words.
 */
export const openVinoAbilitySchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("ready"), device: z.enum(["GPU", "CPU"]), recommended: z.boolean() }),
  z.object({
    kind: z.literal("needs-download"),
    recommended: z.boolean(),
    bytes: z.number().nonnegative(),
  }),
  z.object({ kind: z.literal("needs-system-runtime"), installHint: z.string().max(4096) }),
  z.object({ kind: z.literal("unsupported"), system: z.string().max(256) }),
  z.object({ kind: z.literal("absent") }),
]);
export type OpenVinoAbilityView = z.infer<typeof openVinoAbilitySchema>;
export type OpenVinoAbility = Exclude<OpenVinoAbilityView, { kind: "absent" }>;

/** Whether the engine reports itself as the better choice on this hardware. */
export function openVinoRecommended(ability: OpenVinoAbilityView | null): boolean {
  return (ability?.kind === "ready" || ability?.kind === "needs-download") && ability.recommended;
}

/** The OpenVINO engine's download progress, 0..1. */
export const openVinoProgressSchema = z.object({ fraction: z.number().min(0).max(1) });

/** One clip's answer from the main process (`inf:voice:transcribe`). */
export const voiceTranscriptSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("text"), text: z.string() }),
  /** Built-in is selected and runs in the window's own worker here. */
  z.object({ kind: z.literal("in-window") }),
  z.object({ kind: z.literal("failed"), failure: voiceBackendFailureSchema }),
  /** Built-in's graphics card could not hold or run the model, which the window words itself. */
  z.object({ kind: z.literal("recognizer-failure"), failure: recognizerFailureSchema }),
]);
export type VoiceTranscript = z.infer<typeof voiceTranscriptSchema>;

/** What a clip may ask for: the selected backend, or Built-in whatever is selected. */
export const voiceTranscribeOptionsSchema = z
  .object({ backend: z.literal("builtin").optional() })
  .strict();
export type VoiceTranscribeOptions = z.infer<typeof voiceTranscribeOptionsSchema>;
