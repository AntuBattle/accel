import { createHash, randomBytes } from "node:crypto";
import { chmodSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import type { ViewGrant } from "./port";

/** The header a pane's command sends, which its key file holds as one line. */
export const PANE_KEY_HEADER = "x-accel-pane-key";

/** The longest line a pane may send; the Crewmate tab's own limit is larger, a typed line is shorter. */
export const PANE_LINE_MAX = 20_000;

/** What the agents behind the door answer, by the name of an agent's tab. */
export type PaneAgents = {
  /** The pane's title and the transcript's new words; `fresh` starts the pane's transcript again. Null when no such agent. */
  read: (name: string, fresh: boolean) => Promise<{ title: string; text: string } | null>;
  /** A line typed in the pane: sent as the Crewmate tab's prompt does, or the first mate's message box does. */
  send: (name: string, text: string) => Promise<{ ok: true } | { ok: false; text: string }>;
};

const digest = (key: string): string => createHash("sha256").update(key).digest("hex");

/**
 * The loopback door each Accel pane's command reaches its agent by
 * (docs/herdr.md, "The pane's command"), under the task-command channel's
 * rules (docs/axi-commands.md, "The channel"): it listens on this
 * computer's loopback only, an agent's key is 256 random bits in a file only
 * its owner can read, in a folder only its owner can open, the folder is
 * emptied when the door opens and closes, a request that names another host
 * or carries an origin is refused before its key is read, and the key names
 * the agent, so a pane reaches only its own.
 */
export class PaneDoor {
  private server: Server | undefined;
  private port = 0;
  /** Each agent's key by its digest, never the key itself. */
  private readonly byDigest = new Map<string, string>();
  private readonly granted = new Map<string, ViewGrant & { digest: string }>();

  constructor(
    private readonly dir: string,
    private readonly agents: PaneAgents,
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
  }

  close(): void {
    this.server?.close();
    this.server = undefined;
    this.granted.clear();
    this.byDigest.clear();
    this.empty();
  }

  private async answer(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const refuse = (status: number, text: string) => {
      // i18n-exempt: an HTTP header
      response.writeHead(status, { "content-type": "text/plain; charset=utf-8" });
      response.end(`${text}\n`);
    };
    // A web page can reach a loopback port: a name rebound to this computer
    // sends another host, and a page's own request carries an origin.
    if (request.headers.host !== `127.0.0.1:${this.port}` || request.headers.origin !== undefined)
      return refuse(403, "refused");
    const key = request.headers[PANE_KEY_HEADER];
    const name = typeof key === "string" ? this.byDigest.get(digest(key)) : undefined;
    // i18n-exempt: an answer the pane's curl command prints, in the English the task commands print
    if (name === undefined) return refuse(401, "no such pane");
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    try {
      if (request.method === "GET" && url.pathname === "/read") {
        const read = await this.agents.read(name, url.searchParams.get("fresh") === "1");
        // i18n-exempt: an answer the pane's command prints, in the English the task commands print
        if (read === null) return refuse(410, "this agent has ended");
        // i18n-exempt: an HTTP header
        response.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
        response.end(`${read.title.replaceAll("\n", " ")}\n${read.text}`);
        return;
      }
      if (request.method === "POST" && url.pathname === "/send") {
        const text = await body(request);
        // i18n-exempt: an answer the pane's command prints, in the English the task commands print
        if (text === null) return refuse(413, "that line is too long");
        const sent = await this.agents.send(name, text);
        // i18n-exempt: an HTTP header
        response.writeHead(sent.ok ? 200 : 409, { "content-type": "text/plain; charset=utf-8" });
        response.end(sent.ok ? "sent\n" : `${sent.text}\n`);
        return;
      }
      // i18n-exempt: an answer the pane's command prints, in the English the task commands print
      refuse(404, "no such request");
    } catch {
      // i18n-exempt: an answer the pane's command prints, in the English the task commands print
      refuse(500, "Accel could not answer");
    }
  }
}

function body(request: IncomingMessage): Promise<string | null> {
  return new Promise((resolve, reject) => {
    const parts: Buffer[] = [];
    let size = 0;
    request.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > PANE_LINE_MAX * 4) {
        resolve(null);
        request.destroy();
        return;
      }
      parts.push(chunk);
    });
    request.on("end", () => {
      const text = Buffer.concat(parts).toString("utf8");
      resolve(text.length > PANE_LINE_MAX ? null : text);
    });
    request.on("error", reject);
  });
}
