import { mkdir, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { FIRSTMATE_PICTURE_OWNER, parseCardMediaFileName } from "@shared/cardPictures";
import { describe, expect, it } from "vitest";
import { box, movingBoxBytes } from "../../../tests/helpers/mp4Fixture";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { CARD_BODY_DEMO_LIMITS, readDemoVideo } from "../videoFormat";
import { firstmateCardPictureRoot, type MediaProbe, verifyCardImages } from "./cardImages";

/*
 * INA-37, the captain's words on INA-22: "I want the video and the interaction
 * to be in the card itself". The first mate's cards name files by absolute path
 * in its own evidence folder or a task's, and keep copies under the owner
 * `firstmate`; a relative path has no working copy to resolve in.
 */

function png(width: number, height: number): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const typed = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(typed));
    return Buffer.concat([length, typed, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(Buffer.alloc((width + 1) * height))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const decodes: MediaProbe = async (recording) => {
  const bytes = "bytes" in recording ? recording.bytes : await readFile(recording.file);
  const read = readDemoVideo(bytes, CARD_BODY_DEMO_LIMITS);
  if (!read.ok) return { ok: false, reason: "the decoder could not open it" };
  return { ok: true, ...read.video };
};

async function homeRoot() {
  const userData = scratchDir("fm-firstmate-media-");
  const evidenceDir = join(userData, "firstmate", "evidence");
  const crewmatesDir = join(userData, "crewmates");
  const taskEvidence = join(crewmatesDir, "abcd1234", "evidence");
  await mkdir(evidenceDir, { recursive: true });
  await mkdir(taskEvidence, { recursive: true });
  const picturesDir = join(crewmatesDir, FIRSTMATE_PICTURE_OWNER, "cards");
  const root = firstmateCardPictureRoot({
    evidenceDir,
    picturesDir,
    taskFoldersDir: crewmatesDir,
    mediaProbe: decodes,
  });
  return { userData, evidenceDir, crewmatesDir, taskEvidence, picturesDir, root };
}

const img = (src: string) => `<img src="${src}" alt="what it proves">`;
const demo = (recording: string, poster: string) =>
  `<figure data-inf-demo="${recording}"><img src="${poster}" alt="Drag the row"><figcaption>Drag the row.</figcaption></figure>`;

describe("the first mate's card pictures", () => {
  it("keeps a picture from its evidence folder under the owner firstmate and serves it by the images host", async () => {
    const home = await homeRoot();
    const shot = join(home.evidenceDir, "shot.png");
    await writeFile(shot, png(4, 3));

    const { body, pictures } = await verifyCardImages(`<p>Now:</p>${img(shot)}`, home.root);

    expect(pictures).toHaveLength(1);
    expect(pictures[0]).toMatchObject({ width: 4, height: 3 });
    expect(body).toContain(`app-frame://images/${FIRSTMATE_PICTURE_OWNER}-`);
    expect(body).not.toContain(home.evidenceDir);
    expect(await readdir(home.picturesDir)).toHaveLength(1);
  });

  it("shows a picture from any task's evidence folder on the home", async () => {
    const home = await homeRoot();
    const shot = join(home.taskEvidence, "after.png");
    await writeFile(shot, png(5, 5));

    const { pictures } = await verifyCardImages(img(shot), home.root);

    expect(pictures).toHaveLength(1);
    expect(await readdir(home.picturesDir)).toHaveLength(1);
  });

  it("refuses a relative path, since the first mate has no working copy", async () => {
    const home = await homeRoot();
    await writeFile(join(home.evidenceDir, "shot.png"), png(4, 3));

    await expect(verifyCardImages(img("shot.png"), home.root)).rejects.toThrow(
      /there is no working copy here, so src must be an absolute path/,
    );
    expect(await readdir(home.picturesDir).catch(() => [])).toEqual([]);
  });

  it("refuses a file outside both evidence homes, and one a link leads out of them", async () => {
    const home = await homeRoot();
    await mkdir(join(home.crewmatesDir, "abcd1234", "cards"), { recursive: true });
    const elsewhere = join(home.crewmatesDir, "abcd1234", "cards", "kept.png");
    await writeFile(elsewhere, png(2, 2));
    const secret = join(home.userData, "secret.png");
    await writeFile(secret, png(2, 2));
    await symlink(secret, join(home.evidenceDir, "link.png"));

    await expect(verifyCardImages(img(elsewhere), home.root)).rejects.toThrow(
      /must stay inside an evidence folder/,
    );
    await expect(verifyCardImages(img(secret), home.root)).rejects.toThrow(
      /must stay inside an evidence folder/,
    );
    await expect(
      verifyCardImages(img(join(home.evidenceDir, "link.png")), home.root),
    ).rejects.toThrow(/must stay inside an evidence folder/);
  });

  it("plays a recording the first mate names, as a crewmate's, copied home under firstmate", async () => {
    const home = await homeRoot();
    const recording = join(home.taskEvidence, "demo.mp4");
    const poster = join(home.taskEvidence, "poster.png");
    await writeFile(recording, movingBoxBytes());
    await writeFile(poster, png(48, 27));

    const { body, pictures } = await verifyCardImages(demo(recording, poster), home.root);

    const media = pictures[0]?.demo;
    expect(media?.kind).toBe("mp4");
    expect(parseCardMediaFileName(`${media?.id}.mp4`)?.taskId).toBe(FIRSTMATE_PICTURE_OWNER);
    expect(body).toContain(`data-inf-demo="app-frame://media/${media?.id}.mp4"`);
    expect(media && "path" in media ? media.path : undefined).toBeUndefined();
  });

  it("keeps a recording over 16 MB where it is on the home, as a crewmate's card does", async () => {
    const home = await homeRoot();
    const recording = join(home.evidenceDir, "long.mp4");
    const poster = join(home.evidenceDir, "poster.png");
    const big = Buffer.concat([movingBoxBytes(), box("free", Buffer.alloc(17 * 1024 * 1024))]);
    await writeFile(recording, big);
    await writeFile(poster, png(48, 27));

    const { pictures } = await verifyCardImages(
      demo(recording, poster),
      home.root,
      undefined,
      "card",
    );

    const kept = pictures[0]?.demo;
    expect(kept?.path).toBeTruthy();
    expect((await readFile(kept?.path ?? "")).equals(big)).toBe(true);
  });

  it("checks a card naming a task's file before the first mate's folder exists", async () => {
    const home = await homeRoot();
    await rm(home.evidenceDir, { recursive: true, force: true });
    const shot = join(home.taskEvidence, "after.png");
    await writeFile(shot, png(5, 5));

    const { pictures } = await verifyCardImages(img(shot), home.root);

    expect(pictures).toHaveLength(1);
  });

  it("refuses a file in a task's folder other than its evidence folder", async () => {
    const home = await homeRoot();
    await mkdir(join(home.crewmatesDir, "abcd1234", "evidence-old"), { recursive: true });
    const near = join(home.crewmatesDir, "abcd1234", "evidence-old", "a.png");
    await writeFile(near, png(2, 2));

    await expect(verifyCardImages(img(near), home.root)).rejects.toThrow(
      /must stay inside an evidence folder/,
    );
  });
});
