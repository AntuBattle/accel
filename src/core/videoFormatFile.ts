import { open } from "node:fs/promises";
import {
  type Box,
  type DemoLimits,
  type DemoVideoRead,
  demoVideo,
  Refusal,
  refuse,
} from "./videoFormat";

/**
 * Reads a demo recording that is too large to hold: its top-level boxes are
 * walked by their headers alone and only its `ftyp` and `moov` are read into
 * one buffer, which is all `demoVideo` reads. Sample offsets are
 * checked against the media data's place in the file, so a recording whose
 * index points outside it is refused as a small one is.
 */

/** The most of a recording's index (its `ftyp` and `moov`) this reads into memory. */
export const MAX_INDEX_BYTES = 64 * 1024 * 1024;

// i18n-exempt: a refusal served to the crewmate that recorded it, never shown to a person
const MALFORMED = "is not a structurally valid MP4";

export async function readDemoVideoFile(path: string, limits: DemoLimits): Promise<DemoVideoRead> {
  const handle = await open(path, "r");
  try {
    const { size } = await handle.stat();
    const header = Buffer.alloc(32);
    const index: Buffer[] = [];
    const top: Box[] = [];
    const media: Box[] = [];
    let held = 0;
    let first = true;
    for (let offset = 0; offset < size; ) {
      const { bytesRead } = await handle.read(header, 0, 32, offset);
      // i18n-exempt: a refusal served to the crewmate that recorded it, never shown to a person
      if (bytesRead < 8) refuse(`${MALFORMED}: it ends inside a box header`);
      const small = header.readUInt32BE(0);
      const type = header.toString("latin1", 4, 8);
      // i18n-exempt: a refusal served to the crewmate that recorded it, never shown to a person
      if (first && type !== "ftyp") refuse("is not an MP4: it does not start with an ftyp box");
      first = false;
      let head = 8;
      let length: number;
      if (small === 1) {
        // i18n-exempt: a refusal served to the crewmate that recorded it, never shown to a person
        if (bytesRead < 16) refuse(`${MALFORMED}: it ends inside a box header`);
        const large = header.readBigUInt64BE(8);
        if (large > BigInt(Number.MAX_SAFE_INTEGER)) {
          // i18n-exempt: a refusal served to the crewmate that recorded it, never shown to a person
          refuse(`${MALFORMED}: a box runs past the end of the file`);
        }
        length = Number(large);
        head = 16;
      } else if (small === 0) {
        length = size - offset;
      } else {
        length = small;
      }
      if (type === "uuid") head += 16;
      if (length < head || offset + length > size) {
        // i18n-exempt: a refusal served to the crewmate that recorded it, never shown to a person
        refuse(`${MALFORMED}: a box runs past the end of the file`);
      }
      if (type === "mdat") {
        media.push({ type, start: offset, content: offset + head, end: offset + length });
      } else if (type !== "ftyp" && type !== "moov") {
        // Only the file's type and index are read; another box (free space, a
        // thumbnail) is named so the fragmented check sees it, and left where it lies.
        const at = index.reduce((sum, part) => sum + part.length, 0);
        top.push({ type, start: at, content: at, end: at });
      } else {
        held += length;
        // i18n-exempt: a refusal served to the crewmate that recorded it, never shown to a person
        if (held > MAX_INDEX_BYTES) refuse(`${MALFORMED}: its index is larger than it can be`);
        const bytes = Buffer.alloc(length);
        const read = await handle.read(bytes, 0, length, offset);
        // i18n-exempt: a refusal served to the crewmate that recorded it, never shown to a person
        if (read.bytesRead < length) refuse(`${MALFORMED}: a box runs past the end of the file`);
        const start = index.reduce((sum, part) => sum + part.length, 0);
        index.push(bytes);
        top.push({ type, start, content: start + head, end: start + length });
      }
      offset += length;
    }
    try {
      return { ok: true, video: demoVideo(Buffer.concat(index), { top, media }, limits) };
    } catch (error) {
      if (error instanceof Refusal) return { ok: false, reason: error.message };
      throw error;
    }
  } catch (error) {
    if (error instanceof Refusal) return { ok: false, reason: error.message };
    throw error;
  } finally {
    await handle.close();
  }
}
