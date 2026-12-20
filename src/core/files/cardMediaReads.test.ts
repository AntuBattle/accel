import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Card, CardDemo } from "@shared/cards";
import type { FileSnapshot } from "@shared/files";
import { describe, expect, it } from "vitest";
import { box, mp4 } from "../../../tests/helpers/mp4Fixture";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { CardFileReads, demoKeptElsewhere } from "./cardFileReads";

// The captain's INA-28 words: a recording too large to go home streams by byte range through the home.

const sha256 = (data: Buffer) => createHash("sha256").update(data).digest("hex");
const TASK = "t1";

/** A 40 s recording padded past what goes home with a card, kept by the computer that made it. */
function keptRecording() {
  const data = Buffer.concat([mp4({ seconds: 40 }), box("free", Buffer.alloc(5 * 1024 * 1024))]);
  const digest = sha256(data);
  const id = `${TASK}-${digest.slice(0, 32)}`;
  const dir = scratchDir("card-media-reads-");
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `${id}.mp4`);
  writeFileSync(path, data);
  const demo: CardDemo = {
    id,
    kind: "mp4",
    width: 64,
    height: 36,
    durationMs: 40_000,
    bytes: data.length,
    sha256: digest,
    path,
    computer: "other-mac",
  };
  return { data, demo, id };
}

function otherComputer() {
  const asked: string[] = [];
  const aside = new Map<string, string>();
  const router = {
    setAsideThere: async (_machine: string, path: string): Promise<FileSnapshot> => {
      asked.push("set aside");
      const data = readFileSync(path);
      const id = `0000000${aside.size}-0000-4000-8000-000000000000`;
      aside.set(id, path);
      return { id, path, size: data.length, sha256: sha256(data) };
    },
    readThere: async (_machine: string, id: string, offset: number): Promise<Buffer> => {
      asked.push(`read ${offset}`);
      return readFileSync(aside.get(id) ?? "").subarray(offset, offset + 4 * 1024 * 1024);
    },
    releaseThere: async (_machine: string, id: string): Promise<void> => {
      asked.push("release");
      aside.delete(id);
    },
  };
  return { router, asked };
}

describe("a recording kept on another computer, read through the home", () => {
  it("returns the size and exactly the bytes asked for, from the middle and the end", async () => {
    const { data, demo, id } = keptRecording();
    const { router } = otherComputer();
    const reads = new CardFileReads({
      card: () => undefined,
      demo: (asked) => (asked === id ? demo : undefined),
      localDir: () => "/unused",
      router,
    });
    const middle = await reads.mediaPiece(`${id}.mp4`, 1000, 300);
    expect(middle.size).toBe(data.length);
    expect(middle.data.equals(data.subarray(1000, 1300))).toBe(true);
    const tail = await reads.mediaPiece(`${id}.mp4`, data.length - 50, 500);
    expect(tail.data.equals(data.subarray(data.length - 50))).toBe(true);
  });

  it("refuses a name no card recording has, and answers an empty range with the size", async () => {
    const { data, demo, id } = keptRecording();
    const { router } = otherComputer();
    const reads = new CardFileReads({
      card: () => undefined,
      demo: (asked) => (asked === id ? demo : undefined),
      localDir: () => "/unused",
      router,
    });
    await expect(reads.mediaPiece(`${TASK}-${"0".repeat(32)}.mp4`, 0, 10)).rejects.toThrow(
      /No card recording has that name/,
    );
    await expect(reads.mediaPiece("../../etc/passwd", 0, 10)).rejects.toThrow(
      /No card recording has that name/,
    );
    expect(await reads.mediaPiece(`${id}.mp4`, 0, 0)).toEqual({
      size: data.length,
      data: Buffer.alloc(0),
    });
  });

  it("keeps one copy set aside for every view of a recording until it is idle, whatever offset they ask", async () => {
    const { data, demo, id } = keptRecording();
    const { router, asked } = otherComputer();
    const reads = new CardFileReads({
      card: () => undefined,
      demo: () => demo,
      localDir: () => "/unused",
      router,
    });
    const name = `${id}.mp4`;
    // Display (offset 0), a second view's offset 0, the last piece and a replay from 0.
    await reads.mediaPiece(name, 0, 1000);
    await reads.mediaPiece(name, 0, 1000);
    await reads.mediaPiece(name, data.length - 100, 100);
    await reads.mediaPiece(name, 0, 1000);
    expect(asked.filter((step) => step === "set aside")).toHaveLength(1);
    expect(asked).not.toContain("release");
    await reads.close();
    expect(asked.filter((step) => step === "release")).toHaveLength(1);
  });

  it("refuses a copy that changed on the other computer since the card was made", async () => {
    const { demo, id } = keptRecording();
    writeFileSync(demo.path ?? "", Buffer.alloc(demo.bytes, 1));
    const { router } = otherComputer();
    const reads = new CardFileReads({
      card: () => undefined,
      demo: () => demo,
      localDir: () => "/unused",
      router,
    });
    await expect(reads.mediaPiece(`${id}.mp4`, 0, 10)).rejects.toThrow(/changed/);
  });
});

describe("demoKeptElsewhere", () => {
  const card = (id: string, demo: CardDemo): Card =>
    ({
      id,
      taskId: TASK,
      pictures: [{ id: "poster", alt: "x", width: 1, height: 1, group: 0, demo }],
    }) as unknown as Card;

  it("finds a recording by its minted id among the task's cards, only when kept on another computer", () => {
    const { demo, id } = keptRecording();
    const home = { ...demo, computer: undefined, path: undefined };
    const cards = new Map([
      ["c1", card("c1", home)],
      ["c2", card("c2", demo)],
    ]);
    const store = {
      forTask: () => [{ id: "c1" }, { id: "c2" }],
      get: (cardId: string) => cards.get(cardId),
    };
    expect(demoKeptElsewhere(store, id)).toEqual(demo);
    expect(demoKeptElsewhere(store, `other-${"a".repeat(32)}`)).toBeUndefined();
    expect(demoKeptElsewhere({ ...store, forTask: () => [{ id: "c1" }] }, id)).toBeUndefined();
  });
});
