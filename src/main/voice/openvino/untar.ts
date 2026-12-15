import { createReadStream } from "node:fs";
import { type FileHandle, mkdir, open, symlink } from "node:fs/promises";
import { dirname, isAbsolute, join, normalize, sep } from "node:path";
import { createGunzip } from "node:zlib";

const BLOCK = 512;

/** One ustar header's fields; the archive is already checksum-verified, so only its shape is checked. */
type Header = { name: string; size: number; type: string; linkTarget: string; mode: number };

function field(block: Buffer, offset: number, length: number): string {
  const raw = block.subarray(offset, offset + length);
  const end = raw.indexOf(0);
  return raw.subarray(0, end === -1 ? length : end).toString("utf8");
}

function octal(block: Buffer, offset: number, length: number): number {
  const text = field(block, offset, length).trim();
  return text === "" ? 0 : Number.parseInt(text, 8);
}

function parseHeader(block: Buffer): Header | null {
  if (block.every((byte) => byte === 0)) return null;
  const prefix = field(block, 345, 155);
  const name = field(block, 0, 100);
  return {
    name: prefix ? `${prefix}/${name}` : name,
    mode: octal(block, 100, 8),
    size: octal(block, 124, 12),
    type: field(block, 156, 1) || "0",
    linkTarget: field(block, 157, 100),
  };
}

type PaxRecords = { path?: string; linkpath?: string };

/** The `path` and `linkpath` of a pax header's `<length> <key>=<value>\n` records. */
function paxRecords(body: Buffer): PaxRecords {
  const records: PaxRecords = {};
  let offset = 0;
  while (offset < body.length) {
    const space = body.indexOf(0x20, offset);
    const length = Number.parseInt(body.toString("utf8", offset, space), 10);
    if (space === -1 || !Number.isFinite(length) || length <= 0) break;
    const record = body.toString("utf8", space + 1, offset + length - 1);
    const equals = record.indexOf("=");
    const key = record.slice(0, equals);
    if (key === "path" || key === "linkpath") records[key] = record.slice(equals + 1);
    offset += length;
  }
  return records;
}

/** `name` under `root`, refusing an absolute path or one that climbs out. */
function inside(root: string, name: string): string {
  const relative = normalize(name);
  if (isAbsolute(relative) || relative === ".." || relative.startsWith(`..${sep}`)) {
    throw new Error(`The runtime archive names a path outside its folder: ${name}`);
  }
  return join(root, relative);
}

/**
 * Unpacks a gzipped tar archive into `root`, streaming: regular files,
 * folders and symbolic links whose target stays in the archive's folder (the
 * Linux runtime's `libopenvino.so -> libopenvino.so.2651`), reading pax
 * headers for long names. Entries `leaveOut` names are read past and not
 * written. Any other entry kind is refused, as is a path or link target outside `root`.
 */
export async function untarGz(
  archive: string,
  root: string,
  leaveOut: (name: string) => boolean = () => false,
): Promise<void> {
  await mkdir(root, { recursive: true });
  let pending: Buffer = Buffer.alloc(0);
  let file: FileHandle | null = null;
  let dataLeft = 0;
  let paddingLeft = 0;
  let ended = false;
  let pax: PaxRecords = {};

  try {
    for await (const chunk of createReadStream(archive).pipe(createGunzip())) {
      pending =
        pending.length === 0 ? (chunk as Buffer) : Buffer.concat([pending, chunk as Buffer]);
      while (!ended && pending.length > 0) {
        if (dataLeft > 0) {
          const take = Math.min(dataLeft, pending.length);
          await file?.write(pending.subarray(0, take));
          dataLeft -= take;
          pending = pending.subarray(take);
          continue;
        }
        if (file) {
          await file.close();
          file = null;
        }
        if (paddingLeft > 0) {
          const take = Math.min(paddingLeft, pending.length);
          paddingLeft -= take;
          pending = pending.subarray(take);
          continue;
        }
        if (pending.length < BLOCK) break;
        const parsed = parseHeader(pending.subarray(0, BLOCK));
        if (!parsed) {
          ended = true;
          break;
        }
        if (parsed.type === "x" || parsed.type === "g") {
          // A pax extended header: its records apply to the next entry
          // (`x`) or the whole archive (`g`); only names matter here.
          const span = BLOCK + Math.ceil(parsed.size / BLOCK) * BLOCK;
          if (pending.length < span) break;
          const records = paxRecords(pending.subarray(BLOCK, BLOCK + parsed.size));
          if (parsed.type === "x") pax = records;
          pending = pending.subarray(span);
          continue;
        }
        pending = pending.subarray(BLOCK);
        const header = {
          ...parsed,
          name: pax.path ?? parsed.name,
          linkTarget: pax.linkpath ?? parsed.linkTarget,
        };
        pax = {};
        const target = inside(root, header.name);
        if (header.type === "0" && leaveOut(header.name)) {
          dataLeft = header.size;
          paddingLeft = (BLOCK - (header.size % BLOCK)) % BLOCK;
        } else if (leaveOut(header.name)) {
          // A left-out folder or link has no data to read past.
        } else if (header.type === "5") {
          await mkdir(target, { recursive: true });
        } else if (header.type === "2") {
          if (isAbsolute(header.linkTarget)) {
            throw new Error(`The runtime archive links outside its folder: ${header.name}`);
          }
          inside(root, join(dirname(header.name), header.linkTarget));
          await mkdir(dirname(target), { recursive: true });
          await symlink(header.linkTarget, target);
        } else if (header.type === "0") {
          await mkdir(dirname(target), { recursive: true });
          file = await open(target, "w", header.mode & 0o777 || 0o644);
          dataLeft = header.size;
          paddingLeft = (BLOCK - (header.size % BLOCK)) % BLOCK;
        } else {
          throw new Error(
            `The runtime archive holds an entry of an unexpected kind: ${header.name}`,
          );
        }
      }
      if (ended) break;
    }
  } finally {
    await file?.close();
  }
  if (!ended || dataLeft > 0) throw new Error("The runtime archive ended early.");
}
