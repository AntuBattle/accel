import type { ExternalVoiceBackend, VoiceFailureReason } from "@shared/voiceBackend";
import {
  type RecognizerRequest,
  type RecognizerResponse,
  type StartRecognizer,
  WHISPER_SAMPLE_RATE,
} from "@shared/voiceRecognizer";
import { z } from "zod";
import { encodeWav } from "./wav";

/** How long the endpoint has to list its models when dictation starts. */
export const EXTERNAL_HEALTH_TIMEOUT_MS = 10_000;
/** How long the endpoint has to transcribe one clip (up to two minutes of speech). */
export const EXTERNAL_TRANSCRIBE_TIMEOUT_MS = 120_000;

const transcriptionSchema = z.object({ text: z.string() });

class EndpointError extends Error {
  constructor(
    message: string,
    readonly reason: VoiceFailureReason,
    readonly status?: number,
  ) {
    super(message);
  }
}

/** `{base}{path}`: the address exactly as typed, with only a trailing slash folded into the join. */
export function endpointUrl(baseUrl: string, path: `/${string}`): string {
  return `${baseUrl.endsWith("/") ? baseUrl.slice(0, -1) : baseUrl}${path}`;
}

/**
 * A speech endpoint the person runs, speaking OpenAI's transcription API
 * (docs/architecture.md section 8, "The transcription backend"): `init`
 * checks `GET {base}/v1/models` once per connection, and `transcribe`
 * uploads the clip as an in-memory WAV to `POST {base}/v1/audio/transcriptions`
 * with the model and `response_format=json` and no language, so the
 * endpoint detects it as Built-in does. Nothing touches the disk.
 */
export function externalRecognizer(
  backend: Pick<ExternalVoiceBackend, "baseUrl" | "model">,
  fetchImpl: typeof fetch = fetch,
): StartRecognizer {
  return (events) => {
    const stopped = new AbortController();
    let healthy = false;

    const call = async (path: `/${string}`, init: RequestInit, timeoutMs: number) => {
      const url = endpointUrl(backend.baseUrl, path);
      let response: Response;
      try {
        response = await fetchImpl(url, {
          ...init,
          signal: AbortSignal.any([stopped.signal, AbortSignal.timeout(timeoutMs)]),
        });
      } catch (error) {
        const why = error instanceof Error ? error.message : String(error);
        throw new EndpointError(`Could not reach ${url}: ${why}`, "unreachable");
      }
      if (!response.ok) {
        const body = (await response.text().catch(() => "")).slice(0, 300);
        throw new EndpointError(
          `${url} answered ${response.status}${body ? `: ${body}` : ""}`,
          "refused",
          response.status,
        );
      }
      return response;
    };

    const handle = async (request: RecognizerRequest): Promise<RecognizerResponse> => {
      try {
        if (request.type === "init") {
          if (!healthy) {
            await call("/v1/models", { method: "GET" }, EXTERNAL_HEALTH_TIMEOUT_MS);
            healthy = true;
          }
          return { id: request.id, type: "ready" };
        }
        const form = new FormData();
        form.append(
          "file",
          new Blob([encodeWav(request.audio, WHISPER_SAMPLE_RATE)], { type: "audio/wav" }),
          "clip.wav",
        );
        form.append("model", backend.model);
        form.append("response_format", "json");
        const response = await call(
          "/v1/audio/transcriptions",
          { method: "POST", body: form },
          EXTERNAL_TRANSCRIBE_TIMEOUT_MS,
        );
        const parsed = transcriptionSchema.safeParse(await response.json().catch(() => null));
        if (!parsed.success) {
          throw new EndpointError(
            `${endpointUrl(backend.baseUrl, "/v1/audio/transcriptions")} answered without a "text" field.`,
            "bad-answer",
          );
        }
        healthy = true;
        return { id: request.id, type: "result", text: parsed.data.text.trim() };
      } catch (error) {
        if (error instanceof EndpointError) {
          return {
            id: request.id,
            type: "error",
            message: error.message,
            reason: error.reason,
            ...(error.status === undefined ? {} : { status: error.status }),
          };
        }
        return {
          id: request.id,
          type: "error",
          message: error instanceof Error ? error.message : String(error),
          reason: "failed",
        };
      }
    };

    return {
      post: (request) => {
        void handle(request).then((response) => {
          if (!stopped.signal.aborted) events.message(response);
        });
      },
      stop: () => stopped.abort(),
    };
  };
}
