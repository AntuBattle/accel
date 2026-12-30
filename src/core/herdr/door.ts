import { createHash, randomBytes } from "node:crypto";
import { chmodSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { formatNumber } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import type { ViewGrant } from "./port";
import { withoutControls } from "./transcriptText";

/** The header a pane's command sends, which its key file holds as one line. */
export const PANE_KEY_HEADER = "x-accel-pane-key";

/** What the agents behind the door answer, by the name of an agent's tab. */
export type PaneAgents = {
  /** The pane's title and the transcript's new words; `fresh` starts the pane's transcript again. Null when no such agent. */
  read: (name: string, fresh: boolean) => Promise<{ title: string; text: string } | null>;
  /** The most characters a line to this agent may hold: its channel's own limit; null when no such agent. */
  lineMax: (name: string) => number | null;
  /** A line typed in the pane: sent as the Crewmate tab's prompt does, or the first mate's message box does. */
  send: (name: string, text: string) => Promise<{ ok: true } | { ok: false; text: string }>;
};

/** How often an open stream reads its agent's transcript. */
const STREAM_POLL_MS = 2000;

/** The two ends of a loopback connection the door accepted. */
export type DoorEnds = { clientPort: number; serverPort: number };

/**
 * Why a request's caller may not use the door, in the person's words, or
 * undefined when it may: a program Accel started is the crew's and is
 * refused, as the door `accel-axi` enters by refuses it (`CommandDoor`).
 */
export type CallerCheck = (ends: DoorEnds) => Promise<string | undefined>;

// i18n-exempt: an HTTP header
const PLAIN = { "content-type": "text/plain; charset=utf-8" };

const digest = (key: string): string => createHash("sha256").update(key).digest("hex");

/**
 * The loopback door each Accel pane's command reaches its agent by
 * (docs/herdr.md, "The pane's view"), under the task-command channel's
 * rules (docs/axi-commands.md, "The channel"): it listens on this
 * computer's loopback only, an agent's key is 256 random bits in a file only
 * its owner can read, in a folder only its owner can open, the folder is
 * emptied when the door opens and closes, a request that names another host
 * or carries an origin is refused before its key is read, and the key names
 * the agent, so a pane reaches only its own. As `accel-axi` is never the
 * crew's (docs/axi-commands.md, "Never the crew's"), a request from a
 * program Accel started, which a crewmate could use to read a pane's key
 * file, is refused before the key is read.
 */
export class PaneDoor {
  private server: Server | undefined;
  private port = 0;
  /** Each agent's key by its digest, never the key itself. */
  private readonly byDigest = new Map<string, string>();
  private readonly granted = new Map<string, ViewGrant & { digest: string }>();
  /** Each agent's open streams, each a way to end it. */
  private readonly streams = new Map<string, Set<() => void>>();

  constructor(
    private readonly dir: string,
    private readonly agents: PaneAgents,
    private readonly caller: CallerCheck = async () => undefined,
    private readonly pollMs = STREAM_POLL_MS,
  ) {}

  /** Opens the door on a port of the loopback and empties the keys folder. */
  async open(): Promise<void> {
    this.empty();
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    chmodSync(this.dir, 0o700);
    const server = createServer((request, response) => void this.answer(request, response));
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => resolve());
    });
    this.server = server;
    this.port = (server.address() as AddressInfo).port;
  }

  private empty(): void {
    try {
      for (const name of readdirSync(this.dir)) rmSync(join(this.dir, name), { force: true });
    } catch {
      // No folder yet: nothing to empty.
    }
  }

  /** The key an agent's pane reads: made once, kept while the agent lives. */
  grant(name: string): ViewGrant {
    const kept = this.granted.get(name);
    if (kept) return { address: kept.address, keyFile: kept.keyFile };
    const key = randomBytes(32).toString("hex");
    const keyFile = join(
      this.dir,
      `${createHash("sha256").update(name).digest("hex").slice(0, 16)}.key`,
    );
    writeFileSync(keyFile, `${PANE_KEY_HEADER}: ${key}\n`, { mode: 0o600 });
    chmodSync(keyFile, 0o600);
    const grant = { address: `127.0.0.1:${this.port}`, keyFile, digest: digest(key) };
    this.granted.set(name, grant);
    this.byDigest.set(grant.digest, name);
    return { address: grant.address, keyFile };
  }

  /** The agent's pane is gone: its key stops working and its file goes. */
  revoke(name: string): void {
    const kept = this.granted.get(name);
    if (!kept) return;
    this.granted.delete(name);
    this.byDigest.delete(kept.digest);
    rmSync(kept.keyFile, { force: true });
    this.endStreams(name);
  }

  private endStreams(name: string): void {
    for (const end of [...(this.streams.get(name) ?? [])]) end();
  }

  /**
   * One held connection a pane reads its agent by: the caller was read once
   * when it connected, and the agent's transcript is read here every
   * `STREAM_POLL_MS` for as long as the pane stays. Every record is one line
   * led by its kind: `t ` the pane's title, `o ` a line of the transcript,
   * `e` the agent ended; a blank line keeps a quiet stream alive, so a reader that
   * is gone shows as a failed write. The first read starts the transcript again.
   */
  private async stream(
    name: string,
    request: IncomingMessage,
    response: ServerResponse,
  ): Promise<void> {
    response.writeHead(200, PLAIN);
    let over = false;
    let wake: (() => void) | undefined;
    const end = () => {
      over = true;
      wake?.();
    };
    const set = this.streams.get(name) ?? new Set();
    set.add(end);
    this.streams.set(name, set);
    request.once("close", end);
    response.once("close", end);
    const pause = () =>
      new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, this.pollMs);
        wake = () => {
          clearTimeout(timer);
          resolve();
        };
      });
    let fresh = true;
    let title = "";
    try {
      while (!over) {
        // A read that fails after the 200 has gone out cannot become a refusal: ask again at the next tick.
        const read = await this.agents.read(name, fresh).catch(() => undefined);
        if (over) break;
        if (read === undefined) {
          await pause();
          continue;
        }
        fresh = false;
        if (read === null) {
          response.write("e\n");
          break;
        }
        const heading = withoutControls(read.title).replaceAll("\n", " ");
        if (heading !== title) {
          title = heading;
          response.write(`t ${heading}\n`);
        }
        const text = withoutControls(read.text).replace(/\n$/, "");
        if (text !== "")
          response.write(
            `${text
              .split("\n")
              .map((line) => `o ${line}`)
              .join("\n")}\n`,
          );
        response.write("\n");
        await pause();
      }
    } finally {
      set.delete(end);
      response.end();
    }
  }

  close(): void {
    for (const name of [...this.streams.keys()]) this.endStreams(name);
    this.server?.close();
    this.server = undefined;
    this.granted.clear();
    this.byDigest.clear();
    this.empty();
  }

  private async answer(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const refuse = (status: number, text: string) => {
      response.writeHead(status, PLAIN);
      response.end(`${text}\n`);
    };
    // A web page can reach a loopback port: a name rebound to this computer
    // sends another host, and a page's own request carries an origin.
    if (request.headers.host !== `127.0.0.1:${this.port}` || request.headers.origin !== undefined)
      return refuse(403, m.herdrPaneCouldNotAnswer());
    const { remotePort, localPort } = request.socket;
    const crew = await this.caller({
      clientPort: Number(remotePort),
      serverPort: Number(localPort),
    }).catch(() => m.herdrPaneCallerUnread());
    if (crew !== undefined) {
      request.resume();
      return refuse(403, crew);
    }
    const key = request.headers[PANE_KEY_HEADER];
    const name = typeof key === "string" ? this.byDigest.get(digest(key)) : undefined;
    if (name === undefined) return refuse(401, m.herdrPaneNoPane());
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    try {
      if (request.method === "GET" && url.pathname === "/words") {
        // What the pane's command says in its own terminal, in the person's language.
        response.writeHead(200, PLAIN);
        response.end(`${m.herdrPanePrompt()}\n${m.herdrPaneClosed()}\n`);
        return;
      }
      if (request.method === "GET" && url.pathname === "/stream") {
        await this.stream(name, request, response);
        return;
      }
      if (request.method === "POST" && url.pathname === "/send") {
        const max = this.agents.lineMax(name);
        if (max === null) return refuse(410, m.herdrPaneAgentEnded());
        // A line's UTF-8 bytes are at most four to a character, so a longer body is too long whole.
        const text = await body(request, max);
        if (text === null) return refuse(413, m.herdrPaneLineTooLong({ max: formatNumber(max) }));
        const sent = await this.agents.send(name, text);
        response.writeHead(sent.ok ? 200 : 409, PLAIN);
        response.end(sent.ok ? "sent\n" : `${sent.text}\n`);
        return;
      }
      refuse(404, m.herdrPaneCouldNotAnswer());
    } catch {
      if (!response.headersSent) refuse(500, m.herdrPaneCouldNotAnswer());
      else response.end();
    }
  }
}

function body(request: IncomingMessage, max: number): Promise<string | null> {
  return new Promise((resolve, reject) => {
    const parts: Buffer[] = [];
    let size = 0;
    request.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > max * 4) {
        resolve(null);
        request.destroy();
        return;
      }
      parts.push(chunk);
    });
    request.on("end", () => {
      const text = Buffer.concat(parts).toString("utf8");
      resolve(text.length > max ? null : text);
    });
    request.on("error", reject);
  });
}
