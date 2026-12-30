import { open } from "node:fs/promises";
import { join } from "node:path";
import {
  CARD_FILE_PIECE_BYTES,
  type CardFile,
  type CardFilePiece,
  cardFileStoredName,
  cardFileTask,
} from "@shared/cardFiles";
import { parseCardMediaFileName } from "@shared/cardPictures";
import type { Card, CardDemo } from "@shared/cards";
import type { FileSnapshot } from "@shared/files";
import { pathRulesOf } from "../folderMove/pathRules";
import { type AppPaths, crewmateCardPicturesDir } from "../paths";
import type { FileRouter } from "./fileRouter";

/**
 * The home's side of handing over a card's file (docs/card-authoring.md,
 * "Files for the captain"): a window whose Save the captain clicked, or a
 * phone whose Open the captain pressed (docs/ios.md, "Files on a card"), asks
 * for the file a piece at a time (`inf:cards:file`), and this reads it from
 * wherever its kept copy is - the home's own card copies, or a computer that
 * runs work, where it is set aside and read by the file orders
 * (docs/files.md). A file's bytes are read only after that click or press,
 * and nothing is kept here once its last piece is served. A recording's
 * pieces (`mediaPiece`) are read when a card shows it, since the player
 * streams; its one set-aside copy is let go when no view has asked for 2 minutes.
 * A file may hold secrets: nothing here reads it into words or a log.
 */

/** How long a copy set aside on another computer waits for the next piece before it is let go. */
const IDLE_RELEASE_MS = 2 * 60 * 1000;

type Reading = {
  machine: string;
  snapshot: Promise<FileSnapshot>;
  /** The last piece read from that computer, which serves several smaller pieces. */
  held?: { offset: number; data: Buffer };
  timer?: ReturnType<typeof setTimeout>;
};

export type CardFileReadsOptions = {
  /** A card by id, open or closed. */
  card: (cardId: string) => Card | undefined;
  /** The recording a card names by its minted id (`CardDemo`), while a card of that task still shows it. */
  demo?: (id: string) => CardDemo | undefined;
  /** The home's own folder of a task's card copies. */
  localDir: (taskId: string) => string;
  /** Reads a file on a computer that runs work. */
  router: Pick<FileRouter, "setAsideThere" | "readThere" | "releaseThere">;
};

/** Why a Save found no kept copy: that task's card copies went with its folder. */
function goneWords(name: string): string {
  return `The app no longer keeps ${name}: its card copies were removed. Ask for the file again.`;
}

/** The home's reader, its card copies beside each task's card pictures (`createServices`). */
export function homeCardFileReads(
  card: CardFileReadsOptions["card"],
  paths: AppPaths,
  router: CardFileReadsOptions["router"],
  demo?: CardFileReadsOptions["demo"],
): CardFileReads {
  return new CardFileReads({
    card,
    ...(demo ? { demo } : {}),
    localDir: (taskId) => crewmateCardPicturesDir(paths, taskId),
    router,
  });
}

/**
 * The recording a task's card shows by its minted id, when it is kept on
 * the computer that made it: found among that task's cards, open or closed,
 * from the id alone (its first part is the task).
 */
export function demoKeptElsewhere(
  cards: {
    forTask(taskId: string): { id: string }[];
    get(id: string): Card | undefined;
  },
  id: string,
): CardDemo | undefined {
  const taskId = cardFileTask(id);
  if (!taskId) return undefined;
  for (const { id: cardId } of cards.forTask(taskId)) {
    const card = cards.get(cardId);
    const demo = card?.pictures?.find((picture) => picture.demo?.id === id)?.demo;
    if (demo?.path && demo.computer) return demo;
  }
  return undefined;
}

export class CardFileReads {
  private readonly readings = new Map<string, Reading>();

  constructor(private readonly options: CardFileReadsOptions) {}

  /** One piece of a card's file, from `offset`, with the whole file's size and sha256. */
  async piece(cardId: string, fileId: string, offset: number): Promise<CardFilePiece> {
    const file = this.options.card(cardId)?.files?.find((one) => one.id === fileId);
    if (!file) throw new Error("This card no longer carries that file.");
    if (offset > file.bytes) throw new Error("That piece is past the end of the file.");
    const data = file.computer
      ? await this.remotePiece(cardId, file, file.computer, offset)
      : await this.localPiece(file, offset);
    return {
      name: file.name,
      bytes: file.bytes,
      sha256: file.sha256,
      offset,
      data: data.toString("base64"),
    };
  }

  /** Lets every copy still set aside on another computer go. */
  async close(): Promise<void> {
    await Promise.all([...this.readings.keys()].map((key) => this.release(key)));
  }

  private async localPiece(file: CardFile, offset: number): Promise<Buffer> {
    const taskId = cardFileTask(file.id);
    if (!taskId) throw new Error("That is not a card file's name.");
    // Located from its id alone, as a picture is: the recorded path is never read here.
    const path = join(this.options.localDir(taskId), cardFileStoredName(file.id));
    const handle = await open(path, "r").catch(() => {
      throw new Error(goneWords(file.name));
    });
    try {
      const { size } = await handle.stat();
      if (size !== file.bytes)
        throw new Error(`The kept copy of ${file.name} changed. Ask for the file again.`);
      const piece = Buffer.alloc(Math.max(0, Math.min(CARD_FILE_PIECE_BYTES, size - offset)));
      if (piece.length > 0) await handle.read(piece, 0, piece.length, offset);
      return piece;
    } finally {
      await handle.close();
    }
  }

  private async remotePiece(
    cardId: string,
    file: CardFile,
    machine: string,
    offset: number,
  ): Promise<Buffer> {
    if (pathRulesOf(file.path).basename(file.path) !== cardFileStoredName(file.id))
      throw new Error("That is not a card file's kept copy.");
    const key = `${cardId}\u0000${file.id}`;
    return this.remoteRead(key, file, machine, offset, cardFileStoredName(file.id), false);
  }

  /**
   * A piece of a card's recording kept on the computer that made it
   * (`CardDemo.path`), for the frame's player to stream by range
   * (docs/card-authoring.md "Demo recordings"): the recording's size when
   * `length` is 0, else the bytes from `offset`, at most one piece. Located
   * from the minted name alone, as a card's file is.
   */
  async mediaPiece(
    name: string,
    offset: number,
    length: number,
  ): Promise<{ size: number; data: Buffer }> {
    const recording = parseCardMediaFileName(name);
    const id = recording ? name.slice(0, name.lastIndexOf(".")) : undefined;
    const demo = id ? this.options.demo?.(id) : undefined;
    if (!recording || !id || !demo?.path || !demo.computer) {
      throw new Error("No card recording has that name.");
    }
    if (offset >= demo.bytes || length === 0) return { size: demo.bytes, data: Buffer.alloc(0) };
    const file: CardFile = {
      id,
      name,
      bytes: demo.bytes,
      sha256: demo.sha256,
      path: demo.path,
      computer: demo.computer,
    };
    const piece = await this.remoteRead(
      `media\u0000${id}`,
      file,
      demo.computer,
      offset,
      name,
      true,
    );
    return { size: demo.bytes, data: piece.subarray(0, length) };
  }

  private async remoteRead(
    key: string,
    file: CardFile,
    machine: string,
    offset: number,
    storedName: string,
    streaming: boolean,
  ): Promise<Buffer> {
    if (pathRulesOf(file.path).basename(file.path) !== storedName)
      throw new Error("That is not a card's kept copy.");
    let reading = this.readings.get(key);
    // A save starts at the beginning: it gets a fresh copy set aside. A stream
    // of one recording shares one copy among its views, whatever offset each asks.
    if (reading && offset === 0 && !streaming) {
      await this.release(key);
      reading = undefined;
    }
    if (!reading) {
      const fresh: Reading = {
        machine,
        snapshot: this.options.router.setAsideThere(machine, file.path).catch((caught) => {
          // That computer's refusal names its own folder; the captain is told what it means.
          if (
            caught instanceof Error &&
            caught.message.includes(`There is nothing at ${file.path}.`)
          )
            throw new Error(goneWords(file.name));
          throw caught;
        }),
      };
      reading = fresh;
      this.readings.set(key, fresh);
      fresh.snapshot.catch(() => {
        if (this.readings.get(key) === fresh) this.readings.delete(key);
      });
    }
    this.keepAlive(key, reading);
    const snapshot = await reading.snapshot;
    if (snapshot.size !== file.bytes || snapshot.sha256 !== file.sha256) {
      await this.release(key);
      throw new Error(`The kept copy of ${file.name} changed. Ask for the file again.`);
    }
    const length = Math.min(CARD_FILE_PIECE_BYTES, file.bytes - offset);
    if (length <= 0) {
      if (!streaming) await this.release(key);
      return Buffer.alloc(0);
    }
    let held = reading.held;
    if (!held || offset < held.offset || offset + length > held.offset + held.data.length) {
      const data = await this.options.router.readThere(machine, snapshot.id, offset);
      if (data.length < length) {
        await this.release(key);
        throw new Error(`The copy of ${file.name} stopped short; save it again.`);
      }
      held = { offset, data };
      reading.held = held;
    }
    const from = offset - held.offset;
    const piece = Buffer.from(held.data.subarray(from, from + length));
    if (!streaming && offset + length >= file.bytes) await this.release(key);
    return piece;
  }

  private keepAlive(key: string, reading: Reading): void {
    if (reading.timer) clearTimeout(reading.timer);
    reading.timer = setTimeout(() => void this.release(key), IDLE_RELEASE_MS);
    reading.timer.unref?.();
  }

  private async release(key: string): Promise<void> {
    const reading = this.readings.get(key);
    if (!reading) return;
    this.readings.delete(key);
    if (reading.timer) clearTimeout(reading.timer);
    const snapshot = await reading.snapshot.catch(() => undefined);
    if (snapshot) await this.options.router.releaseThere(reading.machine, snapshot.id);
  }
}
