import { createHash } from "node:crypto";
import { mkdir, open, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import type { VoiceDownloadProgress } from "@shared/voice";
import { WHISPER_MODEL_ID } from "@shared/voiceRecognizer";

/** The transformers.js model id; also the on-disk folder name under `modelsDir`. */
export const VOICE_MODEL_ID = WHISPER_MODEL_ID;
/** The HuggingFace repo the ONNX weights come from. */
export const VOICE_MODEL_REPO = "onnx-community/whisper-large-v3-turbo";
/**
 * Pinned revision so the downloaded file set stays deterministic even if the
 * repo's `main` changes (docs/architecture.md section 8). Bump deliberately
 * if the manifest below needs to move, and read its sizes again with it.
 */
export const VOICE_MODEL_REVISION = "360ebcde2559d60bb474678be3c1de9ef347d01a";

/**
 * Exactly the files transformers.js requests for this model on WebGPU with
 * `dtype: { encoder_model: "fp16", decoder_model_merged: "q4" }`. The
 * encoder fp16 weight is self-contained (no external `.onnx_data`). Keep in
 * sync with `WHISPER_PIPELINE_OPTIONS` (@shared/voiceRecognizer).
 */
export const VOICE_MODEL_FILES = [
  "config.json",
  "generation_config.json",
  "preprocessor_config.json",
  "tokenizer.json",
  "tokenizer_config.json",
  "onnx/encoder_model_fp16.onnx",
  "onnx/decoder_model_merged_q4.onnx",
] as const;

export type VoiceModelFile = (typeof VOICE_MODEL_FILES)[number];

/**
 * Each manifest file's exact size in bytes at `VOICE_MODEL_REVISION`, from
 * the model host's file listing for that revision. The download bar counts
 * bytes against these rather than an answer's content-length, which the
 * host need not send.
 */
export const VOICE_MODEL_FILE_BYTES: Readonly<Record<VoiceModelFile, number>> = {
  "config.json": 1_332,
  "generation_config.json": 3_897,
  "preprocessor_config.json": 340,
  "tokenizer.json": 2_480_617,
  "tokenizer_config.json": 282_843,
  "onnx/encoder_model_fp16.onnx": 1_274_342_603,
  "onnx/decoder_model_merged_q4.onnx": 334_147_222,
};

/**
 * The share of the run's bytes between two progress events. An event per
 * network chunk would send the window about 20,000 messages for the whole
 * model, for a bar that draws whole percents.
 */
export const VOICE_PROGRESS_STEP = 0.001;

export type FetchImpl = (url: string, signal?: AbortSignal) => Promise<Response>;

type VoiceModelDeps = {
  fetchImpl?: FetchImpl;
  /** The sizes the bar counts against; tests serve files smaller than the model's. */
  fileBytes?: Readonly<Record<VoiceModelFile, number>>;
};

/**
 * Owns the on-disk Whisper model: knows whether it is
 * fully present, downloads it once from the pinned HuggingFace revision into
 * `userData/models/`, and resolves `app-model://` requests to safe on-disk
 * paths. Only the main process touches the network; the voice helper reads
 * the files from disk, and the window's worker (an Intel Mac) over the
 * protocol, and neither fetches. Voice audio itself never
 * touches this service - or any disk (decision D-13).
 */
export class VoiceModelService {
  private readonly fetchImpl: FetchImpl;
  private readonly fileBytes: Readonly<Record<VoiceModelFile, number>>;
  // One shared download at a time; concurrent callers await the same run.
  private inFlight: Promise<void> | null = null;
  private readonly progressListeners = new Set<(progress: VoiceDownloadProgress) => void>();

  constructor(
    private readonly modelsDir: string,
    deps: VoiceModelDeps = {},
  ) {
    this.fetchImpl = deps.fetchImpl ?? ((url, signal) => fetch(url, { signal }));
    this.fileBytes = deps.fileBytes ?? VOICE_MODEL_FILE_BYTES;
  }

  modelDir(): string {
    return join(this.modelsDir, VOICE_MODEL_ID);
  }

  async modelReady(): Promise<boolean> {
    for (const file of VOICE_MODEL_FILES) {
      try {
        const info = await stat(join(this.modelDir(), file));
        if (!info.isFile() || info.size === 0) return false;
      } catch {
        return false;
      }
    }
    return true;
  }

  /**
   * Maps an `app-model://` request pathname to an absolute path under
   * `modelsDir`, refusing anything that would escape it via `..`.
   */
  resolveModelFile(requestPath: string): string {
    const rel = decodeURIComponent(requestPath).replace(/^[/\\]+/, "");
    const root = resolve(this.modelsDir);
    const abs = resolve(root, rel);
    if (abs !== root && !abs.startsWith(root + sep)) {
      throw new Error("Refusing to serve a path outside the models dir.");
    }
    return abs;
  }

  /**
   * Downloads any missing manifest files from the pinned revision. Each file
   * streams to a `.partial` sibling and renames only on success, so an
   * interrupted download never leaves a half-file that `modelReady()` would
   * wrongly accept. Single-flight.
   */
  async ensureModel(onProgress?: (progress: VoiceDownloadProgress) => void): Promise<void> {
    if (onProgress) this.progressListeners.add(onProgress);
    try {
      if (!this.inFlight) {
        this.inFlight = this.runDownload().finally(() => {
          this.inFlight = null;
        });
      }
      await this.inFlight;
    } finally {
      if (onProgress) this.progressListeners.delete(onProgress);
    }
  }

  private emitProgress(progress: VoiceDownloadProgress): void {
    for (const listener of this.progressListeners) listener(progress);
  }

  /**
   * A finished file counts its whole pinned size and the file on its way at
   * most that, so the fraction never passes 1 or goes back, and the last
   * file's end reads exactly 1 whatever the host sent.
   */
  private async runDownload(): Promise<void> {
    const missing: VoiceModelFile[] = [];
    for (const file of VOICE_MODEL_FILES) {
      try {
        const info = await stat(join(this.modelDir(), file));
        if (info.isFile() && info.size > 0) continue;
      } catch {}
      missing.push(file);
    }
    if (missing.length === 0) return;

    const runBytes = missing.reduce((sum, file) => sum + this.fileBytes[file], 0);
    let doneBytes = 0;
    let shown = 0;
    const report = (file: VoiceModelFile, fileIndex: number, bytes: number, fileEnd: boolean) => {
      const fraction = bytes / runBytes;
      if (fileEnd ? fraction === shown : fraction - shown < VOICE_PROGRESS_STEP) return;
      shown = fraction;
      this.emitProgress({
        file,
        fileIndex,
        fileCount: missing.length,
        fraction,
      });
    };

    for (let i = 0; i < missing.length; i++) {
      const file = missing[i] as VoiceModelFile;
      const size = this.fileBytes[file];
      await this.downloadFile(file, (received) =>
        report(file, i, doneBytes + Math.min(received, size), false),
      );
      doneBytes += size;
      report(file, i, doneBytes, true);
    }
  }

  private async downloadFile(file: string, onReceived: (bytes: number) => void): Promise<void> {
    await downloadToFile({
      fetchImpl: this.fetchImpl,
      url: `https://huggingface.co/${VOICE_MODEL_REPO}/resolve/${VOICE_MODEL_REVISION}/${file}`,
      target: join(this.modelDir(), file),
      name: file,
      onReceived,
    });
  }
}

/**
 * Streams one download to a `.partial` sibling of `target` and renames it
 * into place only when it is whole and, given `sha256`, its digest matches,
 * so an interrupted or tampered download never leaves a file that a
 * presence check would accept. The partial file is removed on any failure.
 */
export async function downloadToFile(request: {
  fetchImpl: FetchImpl;
  url: string;
  target: string;
  /** How errors name the file. */
  name: string;
  /** The file's expected SHA-256, lowercase hex; checked before the rename. */
  sha256?: string;
  onProgress?: (fraction: number) => void;
  /** The bytes received so far, for a caller that knows the file's size itself. */
  onReceived?: (bytes: number) => void;
  signal?: AbortSignal;
}): Promise<void> {
  const { target, name, onProgress, onReceived } = request;
  request.signal?.throwIfAborted();
  const response = await request.fetchImpl(request.url, request.signal);
  if (!response.ok) {
    throw new Error(`Could not download ${name} (HTTP ${response.status}).`);
  }
  const partial = `${target}.partial`;
  await mkdir(dirname(target), { recursive: true });
  const digest = createHash("sha256");
  try {
    const total = Number(response.headers.get("content-length")) || 0;
    const reader = response.body?.getReader();
    if (reader) {
      const handle = await open(partial, "w");
      try {
        let received = 0;
        for (;;) {
          request.signal?.throwIfAborted();
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            await handle.write(value);
            digest.update(value);
            received += value.byteLength;
            onReceived?.(received);
            if (total > 0) onProgress?.(Math.min(1, received / total));
          }
        }
      } finally {
        await handle.close();
      }
    } else {
      const bytes = Buffer.from(await response.arrayBuffer());
      digest.update(bytes);
      await writeFile(partial, bytes);
    }
    if (request.sha256 !== undefined) {
      const actual = digest.digest("hex");
      if (actual !== request.sha256) {
        throw new Error(
          `${name} did not match its pinned checksum (expected ${request.sha256}, got ${actual}).`,
        );
      }
    }
    await rename(partial, target);
  } catch (error) {
    await rm(partial, { force: true });
    throw error;
  }
  onProgress?.(1);
}
