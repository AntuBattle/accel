import { readdir, readFile } from "node:fs/promises";
import { hostPlatform } from "../../../core/platform";
import { linuxRenderDrivers } from "../graphicsCard";
import { bytesToDownload, runtimeArchivesFor } from "./install";

/** What the OpenVINO engine can do on this computer, as the voice settings read it. */
export type OpenVinoAbility =
  /** Runtime and model are on disk; `device` is where Whisper runs. */
  | { kind: "ready"; device: "GPU" | "CPU"; recommended: boolean }
  /** The runtime, the model or both still have to be downloaded (`bytes`). */
  | { kind: "needs-download"; recommended: boolean; bytes: number }
  /** A Linux library the runtime needs is missing; `installHint` is the command that adds it. */
  | { kind: "needs-system-runtime"; installHint: string }
  /** No OpenVINO binaries for this system and processor, named as `<platform> <arch>`. */
  | { kind: "unsupported"; system: string };

/** Where the probes look; each defaults to this computer's own. */
export type AbilityProbes = {
  /** The sysfs root whose render nodes name their drivers. */
  sysfs?: string;
  /** Folders searched for the Level Zero driver and the OpenCL loader. */
  libDirs?: readonly string[];
  /** The OpenCL ICD folder (`/etc/OpenCL/vendors`). */
  icdDir?: string;
  /** The os-release file that names the Linux distribution. */
  osRelease?: string;
  /** The PCI vendor ids of Windows' graphics adapters. */
  windowsGpuVendors?: () => Promise<number[]>;
};

export type AbilityOptions = {
  userDataDir: string;
  platform?: NodeJS.Platform;
  arch?: string;
} & AbilityProbes;

const INTEL_DRIVERS = new Set(["i915", "xe"]);
const INTEL_VENDOR_ID = 0x8086;

const LIB_DIRS = [
  "/usr/lib",
  "/usr/lib64",
  "/usr/lib/x86_64-linux-gnu",
  "/lib/x86_64-linux-gnu",
  "/usr/local/lib",
] as const;

async function anyFile(
  dirs: readonly string[],
  matches: (name: string) => boolean,
): Promise<boolean> {
  for (const dir of dirs) {
    // A folder this computer lacks holds nothing.
    const names = await readdir(dir).catch((): string[] => []);
    if (names.some(matches)) return true;
  }
  return false;
}

/**
 * Intel's GPU compute runtime: the Level Zero driver (`libze_intel_gpu.so*`)
 * or the OpenCL driver registered in the ICD folder (`intel*.icd`).
 */
export async function hasIntelComputeRuntime(
  libDirs: readonly string[],
  icdDir: string,
): Promise<boolean> {
  return (
    (await anyFile(libDirs, (name) => name.startsWith("libze_intel_gpu.so"))) ||
    (await anyFile([icdDir], (name) => name.startsWith("intel") && name.endsWith(".icd")))
  );
}

type Distro = "arch" | "debian" | "fedora" | "other";

async function distroFamily(osRelease: string): Promise<Distro> {
  const text = await readFile(osRelease, "utf8").catch(() => undefined);
  if (text === undefined) return "other";
  const value = (key: string) =>
    (text.match(new RegExp(`^${key}=["']?([^"'\\n]*)`, "m"))?.[1] ?? "").toLowerCase();
  const ids = `${value("ID")} ${value("ID_LIKE")}`.split(/\s+/);
  if (ids.includes("arch")) return "arch";
  if (ids.includes("debian") || ids.includes("ubuntu")) return "debian";
  if (ids.includes("fedora") || ids.includes("rhel")) return "fedora";
  return "other";
}

/** The command that installs Intel's GPU compute runtime (it brings the OpenCL loader along). */
const COMPUTE_RUNTIME_HINT: Record<Distro, string> = {
  arch: "sudo pacman -S intel-compute-runtime",
  debian: "sudo apt install intel-opencl-icd libze-intel-gpu1",
  fedora: "sudo dnf install intel-compute-runtime",
  other: "intel-compute-runtime",
};

/** The command that installs the OpenCL loader (`libOpenCL.so.1`) the GenAI library links against. */
const OPENCL_LOADER_HINT: Record<Distro, string> = {
  arch: "sudo pacman -S ocl-icd",
  debian: "sudo apt install ocl-icd-libopencl1",
  fedora: "sudo dnf install ocl-icd",
  other: "ocl-icd",
};

async function electronGpuVendors(): Promise<number[]> {
  const { app } = await import("electron");
  const info = (await app.getGPUInfo("basic")) as { gpuDevice?: Array<{ vendorId?: number }> };
  return (info.gpuDevice ?? []).flatMap((device) =>
    typeof device.vendorId === "number" ? [device.vendorId] : [],
  );
}

/**
 * What OpenVINO can do here. Recommended only on an Intel GPU it can drive:
 * on Linux a render node on Intel's `i915` or `xe` driver with Intel's
 * compute runtime installed, on Windows an Intel display adapter. Every other
 * computer it supports runs it on the processor, never recommended.
 */
export async function openVinoAbility(options: AbilityOptions): Promise<OpenVinoAbility> {
  const platform = options.platform ?? hostPlatform();
  const arch = options.arch ?? process.arch;
  const archives = runtimeArchivesFor(platform, arch);
  if (!archives) {
    return { kind: "unsupported", system: `${platform} ${arch}` };
  }

  let intelGpu: boolean;
  if (platform === "linux") {
    const libDirs = options.libDirs ?? LIB_DIRS;
    const distro = await distroFamily(options.osRelease ?? "/etc/os-release");
    intelGpu = [...linuxRenderDrivers(options.sysfs)].some((driver) => INTEL_DRIVERS.has(driver));
    if (
      intelGpu &&
      !(await hasIntelComputeRuntime(libDirs, options.icdDir ?? "/etc/OpenCL/vendors"))
    ) {
      return { kind: "needs-system-runtime", installHint: COMPUTE_RUNTIME_HINT[distro] };
    }
    if (!(await anyFile(libDirs, (name) => name === "libOpenCL.so.1"))) {
      return { kind: "needs-system-runtime", installHint: OPENCL_LOADER_HINT[distro] };
    }
  } else {
    const vendors = await (options.windowsGpuVendors ?? electronGpuVendors)().catch(
      (): number[] => [],
    );
    intelGpu = vendors.includes(INTEL_VENDOR_ID);
  }

  const bytes = await bytesToDownload(options.userDataDir, archives);
  if (bytes > 0) return { kind: "needs-download", recommended: intelGpu, bytes };
  return { kind: "ready", device: intelGpu ? "GPU" : "CPU", recommended: intelGpu };
}
