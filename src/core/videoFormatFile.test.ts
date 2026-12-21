import { readFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  MOVING_BOX,
  MOVING_BOX_SOUND_MP4,
  movingBoxBytes,
  mp4,
  withSpaceBeforeMedia,
} from "../../tests/helpers/mp4Fixture";
import { scratchDir } from "../../tests/helpers/scratchDirs";
import { CARD_BODY_DEMO_LIMITS, readDemoVideo, STORY_DEMO_LIMITS } from "./videoFormat";
import { readDemoVideoFile } from "./videoFormatFile";

async function fileOf(bytes: Buffer): Promise<string> {
  const file = join(scratchDir("fm-video-file-"), "demo.mp4");
  await writeFile(file, bytes);
  return file;
}

describe("readDemoVideoFile", () => {
  // The captain's ask: a recording up to 1 GB plays in its card, so one too large to hold is read where it lies.
  it("reads what a recording states from its file, as it reads the same bytes in memory", async () => {
    for (const bytes of [movingBoxBytes(), mp4({ seconds: 120 })]) {
      expect(await readDemoVideoFile(await fileOf(bytes), CARD_BODY_DEMO_LIMITS)).toEqual(
        readDemoVideo(bytes, CARD_BODY_DEMO_LIMITS),
      );
    }
    const sound = readFileSync(MOVING_BOX_SOUND_MP4);
    expect(await readDemoVideoFile(await fileOf(sound), STORY_DEMO_LIMITS)).toEqual(
      readDemoVideo(sound),
    );
  });

  it("reads a recording whose media starts 20 MB in without holding that space", async () => {
    const large = withSpaceBeforeMedia(movingBoxBytes(), 20 * 1024 * 1024);
    const read = await readDemoVideoFile(await fileOf(large), CARD_BODY_DEMO_LIMITS);
    if (!read.ok) throw new Error(read.reason);
    expect(read.video).toMatchObject({ ...MOVING_BOX, profile: "High", sound: false });
  });

  it("refuses what the in-memory read refuses, in the same words", async () => {
    const cases: [Buffer, RegExp][] = [
      [Buffer.from("not a video at all"), /does not start with an ftyp box/],
      [mp4({ shiftSamples: 64 }), /a picture lies outside its media data/],
      [mp4({ fragmented: true }), /fragmented MP4/],
      [mp4({ seconds: 31 }), /runs 31.0 seconds: a demo runs at most 30/],
      [movingBoxBytes().subarray(0, movingBoxBytes().length - 10), /runs past the end of the file/],
    ];
    for (const [bytes, reason] of cases) {
      const read = await readDemoVideoFile(await fileOf(bytes), STORY_DEMO_LIMITS);
      expect(read.ok).toBe(false);
      if (!read.ok) expect(read.reason).toMatch(reason);
      expect(read).toEqual(readDemoVideo(bytes, STORY_DEMO_LIMITS));
    }
  });
});
