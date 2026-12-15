import { join } from "node:path";

/**
 * What the OpenVINO speech engine downloads, pinned: the native runtime for
 * each system it has binaries for, and the Whisper model's files. Every
 * entry carries its size and SHA-256, so a download that differs from what
 * was pinned here is refused before it is moved into place.
 *
 * The runtime is the native half of the npm packages `openvino-node` and
 * `openvino-genai-node` at OPENVINO_VERSION: the archives their own install
 * scripts fetch from storage.openvinotoolkit.org, which the app fetches only
 * when a person turns this engine on. Moving the version moves every URL and
 * checksum below together.
 */
export const OPENVINO_VERSION = "2026.5.1";

/** A runtime archive, and the folder its contents unpack into under the version's folder. */
export type RuntimeArchive = {
  url: string;
  bytes: number;
  sha256: string;
  /**
   * `openvino-node/bin` and `openvino-genai-node/bin`: the GenAI addon finds
   * the OpenVINO libraries at `$ORIGIN/../../openvino-node/bin`, the layout
   * of the two packages side by side.
   */
  into: "openvino-node/bin" | "openvino-genai-node/bin";
  /** Entry names that start with one of these are not unpacked. */
  leaveOut?: readonly string[];
};

const STORAGE = "https://storage.openvinotoolkit.org/repositories";

/** The runtime archives by `<platform>-<arch>`; a system missing here has no binaries. */
export const RUNTIME_ARCHIVES: Readonly<Record<string, readonly RuntimeArchive[]>> = {
  "linux-x64": [
    {
      url: `${STORAGE}/openvino/nodejs_bindings/2026.5.1/linux/openvino_nodejs_bindings_linux_2026.5.1_x64.tar.gz`,
      bytes: 57_351_944,
      sha256: "a6db173d7c200a9e6e11e5f56e57f447ae09642f10409b630bd32ea7d6459801",
      into: "openvino-node/bin",
      // TBB's topology binding loads hwloc, which frees memory Electron's
      // allocator handed out and aborts the utility process ("free(): invalid
      // size") the first time OpenVINO asks for NUMA nodes. Without it TBB
      // runs with its default topology.
      leaveOut: ["libtbbbind"],
    },
    {
      url: `${STORAGE}/openvino_genai/nodejs_bindings/2026.5.1.0/linux/openvino_genai_nodejs_bindings_linux_2026.5.1.0_x64.tar.gz`,
      bytes: 13_760_824,
      sha256: "4cc9b4c4d887febc6eedbaf3c8ebd887b981a576d09ab1654bd5a66bfa9623c4",
      into: "openvino-genai-node/bin",
    },
  ],
  "win32-x64": [
    {
      url: `${STORAGE}/openvino/nodejs_bindings/2026.5.1/win32/openvino_nodejs_bindings_win32_2026.5.1_x64.tar.gz`,
      bytes: 83_165_862,
      sha256: "3ff6d56a939cbc4b3192c4a02406f66497fef3a72ee99dd9184f7141ff4d98ec",
      into: "openvino-node/bin",
    },
    {
      url: `${STORAGE}/openvino_genai/nodejs_bindings/2026.5.1.0/win32/openvino_genai_nodejs_bindings_win32_2026.5.1.0_x64.tar.gz`,
      bytes: 10_654_743,
      sha256: "43a027a81e5369836490bb1f41277b75680913e23f60129de84f30a85e336ea9",
      into: "openvino-genai-node/bin",
    },
  ],
};

/** The model's Hugging Face repository, and its folder under `models/openvino`. */
export const OPENVINO_MODEL_REPO = "OpenVINO/whisper-large-v3-turbo-fp16-ov";
export const OPENVINO_MODEL_NAME = "whisper-large-v3-turbo-fp16-ov";
/** The pinned revision; bump it deliberately with the file list below. */
export const OPENVINO_MODEL_REVISION = "0250c28d68c7c10d6b5cb39707e876c0c66ab6f8";

export type ModelFile = { path: string; bytes: number; sha256: string };

/** Every file of the pinned revision but its README and .gitattributes. */
export const OPENVINO_MODEL_FILES: readonly ModelFile[] = [
  {
    path: "added_tokens.json",
    bytes: 34_648,
    sha256: "3c51f66c4c21f9e126970078f11ae77a78c74aee8df606ee9daba86e467108e0",
  },
  {
    path: "config.json",
    bytes: 1_192,
    sha256: "bfd92c097547ab12cb42abae8008be5a59a91fdc5ab39acce24489eb8a3e8a86",
  },
  {
    path: "generation_config.json",
    bytes: 3_767,
    sha256: "4617fcca458af3b91a103143aaac919c1ab6680b552d7abd10811b7248bd77b4",
  },
  {
    path: "merges.txt",
    bytes: 493_869,
    sha256: "2df2990a395e35e8dfbc7511e08c12d56018d8d04691e0133e5d63b21e154dc6",
  },
  {
    path: "normalizer.json",
    bytes: 52_666,
    sha256: "bf1c507dc8724ca9cf9903640dacfb69dae2f00edee4f21ceba106a7392f26dd",
  },
  {
    path: "openvino_decoder_model.bin",
    bytes: 343_818_396,
    sha256: "58fbe879d2e028fc7792036ba660fde0e6c8dd85b71d596cd1a144672a807b73",
  },
  {
    path: "openvino_decoder_model.xml",
    bytes: 344_388,
    sha256: "926f88e8439e6850264ff14cb57f2737a0d87a8c5b7211870f985a78c69d68f4",
  },
  {
    path: "openvino_detokenizer.bin",
    bytes: 736_198,
    sha256: "f2b3c47825a1089525ff65c0c8e49271e1dee69a401a04fc827ac2de5b7766e4",
  },
  {
    path: "openvino_detokenizer.xml",
    bytes: 9_779,
    sha256: "cd4c080beed5a2db5b96aa7a50cf98b9e13695f99ffabeb57962893d9459fcc4",
  },
  {
    path: "openvino_encoder_model.bin",
    bytes: 1_273_938_026,
    sha256: "d36aff56fa2215fd93ffe4e4eb17be8a97fbad16f97f6c96126d79161b5e9b83",
  },
  {
    path: "openvino_encoder_model.xml",
    bytes: 1_239_274,
    sha256: "7bd76d5bd60795243ef4aa06b111ea58936d2df59885022b72415d6038d36e28",
  },
  {
    path: "openvino_tokenizer.bin",
    bytes: 1_898_973,
    sha256: "adfa3d9a2920d0f314121270a960ab331ec0f05838544bb8ecaaa422282a6fd4",
  },
  {
    path: "openvino_tokenizer.xml",
    bytes: 27_091,
    sha256: "79b781222585b8e45dc88791204c9b4bef84cfbce71c96ad505fc3870bd148b7",
  },
  {
    path: "preprocessor_config.json",
    bytes: 357,
    sha256: "654cf18d3e163b948ceaf9766da56ce0b52de265d58673cf61c9376f126bd499",
  },
  {
    path: "special_tokens_map.json",
    bytes: 2_186,
    sha256: "baea4ea09372eb4fca86b4e4346139fd73cb807d5087e9de0948e971739c3e74",
  },
  {
    path: "tokenizer.json",
    bytes: 3_930_645,
    sha256: "5c1bf30c9e716e1477bedef846b01be0013daecb89e9e3ef7ab89b23c178df1b",
  },
  {
    path: "tokenizer_config.json",
    bytes: 282_873,
    sha256: "3c75940dfce3a294fca7041a5faff011677f1b68fa85e47511bb8cf6dccaded6",
  },
  {
    path: "vocab.json",
    bytes: 835_528,
    sha256: "6788c80b082e9b0d1393147d3a3e62ba19285ac0c82ace8e5ef00f37ead58971",
  },
];

export function modelFileUrl(file: ModelFile): string {
  return `https://huggingface.co/${OPENVINO_MODEL_REPO}/resolve/${OPENVINO_MODEL_REVISION}/${file.path}`;
}

/** Where the engine keeps its files under the app's data folder. */
export function openVinoPaths(userDataDir: string) {
  const runtimes = join(userDataDir, "runtimes", "openvino");
  const runtime = join(runtimes, OPENVINO_VERSION);
  return {
    /** The unpacked runtime; it exists only once complete (renamed from `<version>.partial`). */
    runtime,
    /** Where a runtime is unpacked before it is renamed into place. */
    runtimePartial: `${runtime}.partial`,
    openVinoBin: join(runtime, "openvino-node", "bin"),
    genAiBin: join(runtime, "openvino-genai-node", "bin"),
    /** OpenVINO's compiled-model cache (`CACHE_DIR`), shared across runtime versions. */
    cache: join(runtimes, "cache"),
    model: join(userDataDir, "models", "openvino", OPENVINO_MODEL_NAME),
  };
}
