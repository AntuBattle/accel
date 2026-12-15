import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../../tests/helpers/scratchDirs";
import { downloadToFile } from "../voiceModelService";
import { downloadOpenVino, missingModelFiles } from "./install";
import { OPENVINO_MODEL_FILES, openVinoPaths } from "./manifest";
import { untarGz } from "./untar";

type Entry = { name: string; type?: "0" | "2" | "5" | "x"; body?: string; link?: string };

/** One pax record, `<length> <key>=<value>\n`, its length counting itself. */
function paxRecord(key: string, value: string): string {
  const rest = ` ${key}=${value}\n`;
  let length = rest.length + 1;
  while (`${length}${rest}`.length !== length) length += 1;
  return `${length}${rest}`;
}

/** A gzipped ustar archive of `entries`. */
function tarGz(entries: Entry[]): Buffer {
  const blocks: Buffer[] = [];
  for (const entry of entries) {
    const header = Buffer.alloc(512);
    const body = Buffer.from(entry.body ?? "");
    header.write(entry.name, 0);
    header.write("0000755\0", 100);
    header.write(`${body.length.toString(8).padStart(11, "0")}\0`, 124);
    header.write(entry.type ?? "0", 156);
    header.write(entry.link ?? "", 157);
    header.write("ustar\0" + "00", 257);
    blocks.push(header, body, Buffer.alloc((512 - (body.length % 512)) % 512));
  }
  blocks.push(Buffer.alloc(1024));
  return gzipSync(Buffer.concat(blocks));
}

function archiveFile(entries: Entry[]): string {
  const path = join(scratchDir("openvino-tar-"), "archive.tar.gz");
  writeFileSync(path, tarGz(entries));
  return path;
}

describe("untarGz", () => {
  it("unpacks files, folders and links that stay inside", async () => {
    const root = join(scratchDir("openvino-untar-"), "bin");
    const big = "x".repeat(70_000);
    await untarGz(
      archiveFile([
        { name: "libopenvino.so.2026.5.1", body: big },
        { name: "libopenvino.so.2651", type: "2", link: "libopenvino.so.2026.5.1" },
        { name: "docs/", type: "5" },
        { name: "docs/LICENSE", body: "Apache" },
        { name: "empty" },
      ]),
      root,
    );
    expect(readFileSync(join(root, "libopenvino.so.2026.5.1"), "utf8")).toBe(big);
    expect(readlinkSync(join(root, "libopenvino.so.2651"))).toBe("libopenvino.so.2026.5.1");
    expect(readFileSync(join(root, "libopenvino.so.2651"), "utf8")).toBe(big);
    expect(readFileSync(join(root, "docs", "LICENSE"), "utf8")).toBe("Apache");
    expect(readFileSync(join(root, "empty"), "utf8")).toBe("");
  });

  it("reads pax headers, as the runtime archives carry, taking a long name from them", async () => {
    const root = join(scratchDir("openvino-untar-"), "bin");
    const long = `samples/${"deep/".repeat(30)}README.md`;
    await untarGz(
      archiveFile([
        { name: "././@PaxHeader", type: "x", body: paxRecord("mtime", "1764240000.0") },
        { name: "genai_node_addon.node", body: "addon" },
        { name: "././@PaxHeader", type: "x", body: paxRecord("path", long) },
        { name: "samples/truncated", body: "readme" },
      ]),
      root,
    );
    expect(readFileSync(join(root, "genai_node_addon.node"), "utf8")).toBe("addon");
    expect(readFileSync(join(root, long), "utf8")).toBe("readme");
    expect(existsSync(join(root, "samples", "truncated"))).toBe(false);
  });

  it("reads past the entries it is told to leave out", async () => {
    const root = join(scratchDir("openvino-untar-"), "bin");
    await untarGz(
      archiveFile([
        { name: "libtbbbind_2_5.so.3.13", body: "y".repeat(1_000) },
        { name: "libtbbbind_2_5.so.3", type: "2", link: "libtbbbind_2_5.so.3.13" },
        { name: "libtbb.so.12", body: "tbb" },
      ]),
      root,
      (name) => name.startsWith("libtbbbind"),
    );
    expect(await readdir(root)).toEqual(["libtbb.so.12"]);
    expect(readFileSync(join(root, "libtbb.so.12"), "utf8")).toBe("tbb");
  });

  it("refuses a path or a link that climbs out of its folder", async () => {
    const root = join(scratchDir("openvino-untar-"), "bin");
    await expect(untarGz(archiveFile([{ name: "../escape", body: "x" }]), root)).rejects.toThrow(
      "outside its folder",
    );
    await expect(
      untarGz(archiveFile([{ name: "lib.so", type: "2", link: "../../etc/passwd" }]), root),
    ).rejects.toThrow("outside its folder");
    await expect(
      untarGz(archiveFile([{ name: "lib.so", type: "2", link: "/etc/passwd" }]), root),
    ).rejects.toThrow("outside its folder");
  });
});

describe("downloadToFile", () => {
  const respond = (body: string) => async () => new Response(body, { status: 200 });
  const digest = (text: string) => createHash("sha256").update(text).digest("hex");

  it("renames a download whose digest matches into place", async () => {
    const target = join(scratchDir("openvino-download-"), "model.bin");
    await downloadToFile({
      fetchImpl: respond("weights"),
      url: "https://example.invalid/model.bin",
      target,
      name: "model.bin",
      sha256: digest("weights"),
    });
    expect(readFileSync(target, "utf8")).toBe("weights");
  });

  it("refuses one that differs, keeping neither it nor its partial file", async () => {
    const dir = scratchDir("openvino-download-");
    await expect(
      downloadToFile({
        fetchImpl: respond("tampered"),
        url: "https://example.invalid/model.bin",
        target: join(dir, "model.bin"),
        name: "model.bin",
        sha256: digest("weights"),
      }),
    ).rejects.toThrow("model.bin did not match its pinned checksum");
    expect(await readdir(dir)).toEqual([]);
  });
});

describe("downloadOpenVino", () => {
  it("refuses a tampered download and moves nothing into place", async () => {
    const userDataDir = scratchDir("openvino-install-");
    const urls: string[] = [];
    await expect(
      downloadOpenVino({
        userDataDir,
        platform: "linux",
        arch: "x64",
        onProgress: () => {},
        fetchImpl: async (url) => {
          urls.push(url);
          return new Response("not the pinned archive", { status: 200 });
        },
      }),
    ).rejects.toThrow("did not match its pinned checksum");
    const paths = openVinoPaths(userDataDir);
    expect(urls).toHaveLength(1);
    expect(existsSync(paths.runtime)).toBe(false);
    expect(existsSync(paths.runtimePartial)).toBe(false);
    expect(await missingModelFiles(userDataDir)).toHaveLength(OPENVINO_MODEL_FILES.length);
  });

  it("refuses a tampered model file without leaving it or its partial behind", async () => {
    const userDataDir = scratchDir("openvino-install-");
    const paths = openVinoPaths(userDataDir);
    // The runtime is already unpacked; only the model is fetched.
    mkdirSync(paths.runtime, { recursive: true });
    await expect(
      downloadOpenVino({
        userDataDir,
        platform: "linux",
        arch: "x64",
        onProgress: () => {},
        fetchImpl: async (url) => {
          expect(url).toContain("/OpenVINO/whisper-large-v3-turbo-fp16-ov/resolve/");
          return new Response("tampered", { status: 200 });
        },
      }),
    ).rejects.toThrow("did not match its pinned checksum");
    expect(await readdir(userDataDir, { recursive: true })).not.toContainEqual(
      expect.stringMatching(/\.partial$|\.json$|\.bin$|\.xml$/),
    );
  });

  it("does nothing once everything is in place", async () => {
    const userDataDir = scratchDir("openvino-install-");
    const paths = openVinoPaths(userDataDir);
    mkdirSync(paths.runtime, { recursive: true });
    mkdirSync(paths.model, { recursive: true });
    for (const file of OPENVINO_MODEL_FILES) {
      writeFileSync(join(paths.model, file.path), "");
      truncateSync(join(paths.model, file.path), file.bytes);
    }
    const fractions: number[] = [];
    await downloadOpenVino({
      userDataDir,
      platform: "linux",
      arch: "x64",
      onProgress: (fraction) => fractions.push(fraction),
      fetchImpl: async () => {
        throw new Error("no download expected");
      },
    });
    expect(fractions).toEqual([1]);
  });
});
