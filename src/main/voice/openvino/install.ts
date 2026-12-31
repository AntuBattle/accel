import { rename, rm, stat } from "node:fs/promises";
import { basename, join } from "node:path";
import { hostPlatform } from "../../../core/platform";
import { downloadToFile, type FetchImpl } from "../voiceModelService";
import {
  type ModelFile,
  modelFileUrl,
  OPENVINO_MODEL_FILES,
  openVinoPaths,
  RUNTIME_ARCHIVES,
  type RuntimeArchive,
} from "./manifest";
import { untarGz } from "./untar";

export function runtimeArchivesFor(
  platform: string,
  arch: string,
): readonly RuntimeArchive[] | null {
  return RUNTIME_ARCHIVES[`${platform}-${arch}`] ?? null;
}

/** Whether the runtime for this version is unpacked; its folder exists only once complete. */
export function runtimeInstalled(userDataDir: string): Promise<boolean> {
  return stat(openVinoPaths(userDataDir).runtime).then(
    () => true,
    () => false,
  );
}

/** The model files missing from disk, or present at another size than pinned. */
export async function missingModelFiles(userDataDir: string): Promise<ModelFile[]> {
  const dir = openVinoPaths(userDataDir).model;
  const missing: ModelFile[] = [];
  for (const file of OPENVINO_MODEL_FILES) {
    try {
      const info = await stat(join(dir, file.path));
      if (info.isFile() && info.size === file.bytes) continue;
    } catch {}
    missing.push(file);
  }
  return missing;
}

/** How many bytes turning the engine on still has to download. */
export async function bytesToDownload(
  userDataDir: string,
  archives: readonly RuntimeArchive[],
): Promise<number> {
  const runtime = (await runtimeInstalled(userDataDir))
    ? 0
    : archives.reduce((sum, archive) => sum + archive.bytes, 0);
  const model = (await missingModelFiles(userDataDir)).reduce((sum, file) => sum + file.bytes, 0);
  return runtime + model;
}

export type DownloadOptions = {
  userDataDir: string;
  onProgress: (fraction: number) => void;
  signal?: AbortSignal;
  platform?: NodeJS.Platform;
  arch?: string;
  /** The network; a stand-in in tests. */
  fetchImpl?: FetchImpl;
};

const inFlight = new Map<string, Promise<void>>();

/**
 * Downloads what is missing of the runtime and the model, each file checked
 * against its pinned SHA-256 before it is moved into place. The runtime
 * unpacks into `<version>.partial` and is renamed to `<version>` only once
 * every archive is in, so a half-unpacked runtime is never mistaken for one.
 * Repeating it after a success does nothing; after a failure or an abort it
 * picks up the model files already in place. One run per data folder at a time.
 */
export function downloadOpenVino(options: DownloadOptions): Promise<void> {
  const running = inFlight.get(options.userDataDir);
  if (running) return running;
  const run = install(options).finally(() => inFlight.delete(options.userDataDir));
  inFlight.set(options.userDataDir, run);
  return run;
}

async function install(options: DownloadOptions): Promise<void> {
  const { userDataDir, signal } = options;
  const fetchImpl = options.fetchImpl ?? ((url, abort) => fetch(url, { signal: abort }));
  const archives = runtimeArchivesFor(
    options.platform ?? hostPlatform(),
    options.arch ?? process.arch,
  );
  if (!archives) throw new Error("OpenVINO has no runtime for this computer.");
  const paths = openVinoPaths(userDataDir);

  const runtimeNeeded = (await runtimeInstalled(userDataDir)) ? [] : archives;
  const modelNeeded = await missingModelFiles(userDataDir);
  const total =
    runtimeNeeded.reduce((sum, archive) => sum + archive.bytes, 0) +
    modelNeeded.reduce((sum, file) => sum + file.bytes, 0);
  let done = 0;
  const progressOf = (bytes: number) => (fraction: number) => {
    if (total > 0) options.onProgress(Math.min(1, (done + fraction * bytes) / total));
  };

  if (runtimeNeeded.length > 0) {
    await rm(paths.runtimePartial, { recursive: true, force: true });
    try {
      for (const archive of runtimeNeeded) {
        const name = basename(new URL(archive.url).pathname);
        const saved = join(paths.runtimePartial, name);
        await downloadToFile({
          fetchImpl,
          url: archive.url,
          target: saved,
          name,
          sha256: archive.sha256,
          onProgress: progressOf(archive.bytes),
          signal,
        });
        done += archive.bytes;
        await untarGz(saved, join(paths.runtimePartial, archive.into), (entry) =>
          (archive.leaveOut ?? []).some((prefix) => entry.startsWith(prefix)),
        );
        await rm(saved);
        signal?.throwIfAborted();
      }
      await rename(paths.runtimePartial, paths.runtime);
    } catch (error) {
      await rm(paths.runtimePartial, { recursive: true, force: true });
      throw error;
    }
  }

  for (const file of modelNeeded) {
    await downloadToFile({
      fetchImpl,
      url: modelFileUrl(file),
      target: join(paths.model, file.path),
      name: file.path,
      sha256: file.sha256,
      onProgress: progressOf(file.bytes),
      signal,
    });
    done += file.bytes;
  }
  options.onProgress(1);
}
