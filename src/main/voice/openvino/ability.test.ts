import { mkdirSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../../tests/helpers/scratchDirs";
import { type AbilityOptions, openVinoAbility } from "./ability";
import { OPENVINO_MODEL_FILES, openVinoPaths, RUNTIME_ARCHIVES } from "./manifest";

type Machine = {
  drivers?: string[];
  libs?: string[];
  icds?: string[];
  distro?: string;
};

/** A stand-in computer: render nodes in a fake sysfs, library and ICD folders, an os-release file. */
function machine({ drivers = [], libs = ["libOpenCL.so.1"], icds = [], distro = "arch" }: Machine) {
  const root = scratchDir("openvino-ability-");
  const drm = join(root, "sys", "class", "drm");
  drivers.forEach((driver, index) => {
    const device = join(drm, `renderD${128 + index}`, "device");
    mkdirSync(device, { recursive: true });
    symlinkSync(join(root, "sys", "bus", "pci", "drivers", driver), join(device, "driver"));
  });
  const lib = join(root, "lib");
  mkdirSync(lib, { recursive: true });
  for (const name of libs) writeFileSync(join(lib, name), "");
  const icd = join(root, "icd");
  mkdirSync(icd, { recursive: true });
  for (const name of icds) writeFileSync(join(icd, name), "");
  const osRelease = join(root, "os-release");
  writeFileSync(osRelease, `NAME="Some Linux"\nID=${distro}\n`);
  const userDataDir = join(root, "userData");
  const options: AbilityOptions = {
    userDataDir,
    platform: "linux",
    arch: "x64",
    sysfs: join(root, "sys"),
    libDirs: [lib],
    icdDir: icd,
    osRelease,
  };
  return options;
}

/** Puts the runtime folder and every model file, at its pinned size, in place. */
function install(userDataDir: string, modelFiles = OPENVINO_MODEL_FILES) {
  const paths = openVinoPaths(userDataDir);
  mkdirSync(paths.runtime, { recursive: true });
  for (const file of modelFiles) {
    const target = join(paths.model, file.path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, "");
    truncateSync(target, file.bytes);
  }
}

const everything =
  OPENVINO_MODEL_FILES.reduce((sum, file) => sum + file.bytes, 0) +
  (RUNTIME_ARCHIVES["linux-x64"] ?? []).reduce((sum, archive) => sum + archive.bytes, 0);

describe("openVinoAbility", () => {
  it("is unsupported where OpenVINO ships no runtime", async () => {
    const options = machine({ drivers: ["xe"] });
    expect((await openVinoAbility({ ...options, platform: "darwin", arch: "arm64" })).kind).toBe(
      "unsupported",
    );
    expect((await openVinoAbility({ ...options, arch: "arm64" })).kind).toBe("unsupported");
  });

  it("asks for Intel's compute runtime on an Intel GPU without it, in the distribution's words", async () => {
    expect(await openVinoAbility(machine({ drivers: ["xe"] }))).toEqual({
      kind: "needs-system-runtime",
      installHint: "sudo pacman -S intel-compute-runtime",
    });
    expect(await openVinoAbility(machine({ drivers: ["i915"], distro: "ubuntu" }))).toEqual({
      kind: "needs-system-runtime",
      installHint: "sudo apt install intel-opencl-icd libze-intel-gpu1",
    });
    expect(await openVinoAbility(machine({ drivers: ["xe"], distro: "fedora" }))).toEqual({
      kind: "needs-system-runtime",
      installHint: "sudo dnf install intel-compute-runtime",
    });
  });

  it("recommends an Intel GPU whose compute runtime is there, by its OpenCL driver or Level Zero", async () => {
    for (const runtime of [
      { icds: ["intel.icd"] },
      { libs: ["libOpenCL.so.1", "libze_intel_gpu.so.1"] },
    ]) {
      expect(await openVinoAbility(machine({ drivers: ["xe"], ...runtime }))).toEqual({
        kind: "needs-download",
        recommended: true,
        bytes: everything,
      });
    }
  });

  it("never recommends another maker's card, which runs it on the processor", async () => {
    const options = machine({ drivers: ["amdgpu", "nvidia"] });
    expect(await openVinoAbility(options)).toEqual({
      kind: "needs-download",
      recommended: false,
      bytes: everything,
    });
    install(options.userDataDir);
    expect(await openVinoAbility(options)).toEqual({
      kind: "ready",
      device: "CPU",
      recommended: false,
    });
  });

  it("asks for the OpenCL loader the runtime links against where it is missing", async () => {
    expect(
      await openVinoAbility(machine({ drivers: ["amdgpu"], libs: [], distro: "debian" })),
    ).toEqual({
      kind: "needs-system-runtime",
      installHint: "sudo apt install ocl-icd-libopencl1",
    });
  });

  it("is ready on the GPU once the runtime and every model file are in place", async () => {
    const options = machine({ drivers: ["xe"], icds: ["intel64.icd"] });
    install(options.userDataDir, OPENVINO_MODEL_FILES.slice(1));
    const first = OPENVINO_MODEL_FILES[0];
    expect(await openVinoAbility(options)).toEqual({
      kind: "needs-download",
      recommended: true,
      bytes: first?.bytes,
    });
    install(options.userDataDir);
    expect(await openVinoAbility(options)).toEqual({
      kind: "ready",
      device: "GPU",
      recommended: true,
    });
  });

  it("counts a model file of the wrong size as missing", async () => {
    const options = machine({ drivers: ["xe"], icds: ["intel.icd"] });
    install(options.userDataDir);
    const encoder = OPENVINO_MODEL_FILES.find((file) => file.path === "openvino_encoder_model.bin");
    truncateSync(join(openVinoPaths(options.userDataDir).model, "openvino_encoder_model.bin"), 10);
    expect(await openVinoAbility(options)).toMatchObject({
      kind: "needs-download",
      bytes: encoder?.bytes,
    });
  });

  it("recommends Windows only with an Intel display adapter", async () => {
    const userDataDir = scratchDir("openvino-ability-");
    const windows = (vendors: number[]) =>
      openVinoAbility({
        userDataDir,
        platform: "win32",
        arch: "x64",
        windowsGpuVendors: async () => vendors,
      });
    expect(await windows([0x8086])).toMatchObject({ kind: "needs-download", recommended: true });
    expect(await windows([0x10de])).toMatchObject({ kind: "needs-download", recommended: false });
  });
});
