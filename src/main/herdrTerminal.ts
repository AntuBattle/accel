import { execFile, spawn } from "node:child_process";
import { homedir } from "node:os";
import * as pty from "@lydell/node-pty";
import type { HerdrSize } from "@shared/herdrTerminal";
import * as m from "@shared/i18n/messages.generated";
import type { WebContents } from "electron";
import { setHerdrTerminalFocus } from "./herdrFocus";

/** What a terminal runs: the Herdr program and the session it joins, as the app resolved them. */
export type HerdrTerminalProgram = {
  program: string;
  session?: string;
  env: NodeJS.ProcessEnv;
};

type Terminal = { id: string; owner: WebContents; child: pty.IPty; unwatch: () => void };

/**
 * The host's environment without the variables Herdr sets inside its panes.
 * Kept, a call would believe it runs inside another Herdr and join that
 * one's session; every call to the program takes this one environment.
 */
export function withoutHerdrVariables(base: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(base))
    if (value !== undefined && !name.startsWith("HERDR_")) env[name] = value;
  return env;
}

export function clientEnv(base: NodeJS.ProcessEnv): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(withoutHerdrVariables(base)))
    if (value !== undefined) env[name] = value;
  env.TERM = "xterm-256color";
  env.COLORTERM = "truecolor";
  return env;
}

/** How long a card waits for a server it started to answer. */
const SERVER_WAIT_MS = 8_000;
const SERVER_POLL_MS = 150;

function serverRuns(found: HerdrTerminalProgram, session: string[]): Promise<boolean> {
  return new Promise<boolean>((resolve) =>
    execFile(
      found.program,
      [...session, "status", "server", "--json"],
      { env: found.env, timeout: 10_000 },
      (_error, out) => {
        try {
          resolve((JSON.parse(String(out)) as { running?: unknown }).running === true);
        } catch {
          resolve(false);
        }
      },
    ),
  );
}

/**
 * Starts Herdr's server where this app is not its parent. A client that starts
 * the server itself leaves it a child of the card's client and so of this app,
 * and the door the panes' commands ask (docs/herdr.md, "The pane's view")
 * refuses a program the app started, which every pane would be until the card
 * closed. A shell that puts the server in the background, in a session of its
 * own, and ends leaves it to the system, out of this app's process group; a
 * server already running is left alone. Returns once Herdr answers or the wait
 * ends, when the client starts a server of its own as before.
 */
async function serverApart(found: HerdrTerminalProgram): Promise<void> {
  const session = found.session ? ["--session", found.session] : [];
  if (await serverRuns(found, session)) return;
  await new Promise<void>((resolve) => {
    // i18n-exempt: a shell command, never shown
    const shell = spawn(
      "sh",
      ["-c", 'nohup "$@" >/dev/null 2>&1 &', "sh", found.program, ...session, "server"],
      { env: found.env, cwd: homedir(), stdio: "ignore", detached: true },
    );
    shell.once("error", () => resolve());
    shell.once("exit", () => resolve());
    shell.unref();
  });
  const until = Date.now() + SERVER_WAIT_MS;
  while (Date.now() < until && !(await serverRuns(found, session)))
    await new Promise((resolve) => setTimeout(resolve, SERVER_POLL_MS));
}

/**
 * The Herdr terminals the windows opened (docs/herdr.md, "The card"): each a
 * pseudo-terminal running the `herdr` client, owned by the window that asked.
 * Closing one ends only that client; Herdr's server and its agents run on.
 */
export class HerdrTerminals {
  private readonly open = new Map<string, Terminal>();
  /** Cards waiting for the server: a close in that time stops the client from starting. */
  private readonly starting = new Set<string>();

  constructor(private readonly program: () => HerdrTerminalProgram | null) {}

  installed(): boolean {
    return this.program() !== null;
  }

  async start(
    owner: WebContents,
    id: string,
    size: HerdrSize,
  ): Promise<{ ok: true } | { ok: false; text: string }> {
    // i18n-exempt: a refusal never reached: the page names each terminal itself
    const already = { ok: false as const, text: "That terminal is already open." };
    // i18n-exempt: a refusal never reached: the card it answers is gone
    const closed = { ok: false as const, text: "That terminal was closed." };
    if (this.open.has(id) || this.starting.has(id)) return already;
    const found = this.program();
    if (!found) return { ok: false, text: m.refuseHerdrNotInstalled() };
    const args = found.session ? ["--session", found.session] : [];
    this.starting.add(id);
    await serverApart(found);
    // Closed meanwhile: close() took the id out, and no client starts for a card that is gone.
    if (!this.starting.delete(id) || owner.isDestroyed()) return closed;
    let child: pty.IPty;
    try {
      child = pty.spawn(found.program, args, {
        name: "xterm-256color",
        cols: size.cols,
        rows: size.rows,
        cwd: homedir(),
        env: clientEnv(found.env),
      });
    } catch (error) {
      return { ok: false, text: error instanceof Error ? error.message : String(error) };
    }
    const ownerGone = () => this.close(id);
    owner.once("destroyed", ownerGone);
    this.open.set(id, { id, owner, child, unwatch: () => owner.off("destroyed", ownerGone) });
    child.onData((data) => {
      if (!owner.isDestroyed()) owner.send("inf:herdr:data", { id, data });
    });
    child.onExit(({ exitCode }) => {
      this.open.get(id)?.unwatch();
      this.open.delete(id);
      if (!owner.isDestroyed()) owner.send("inf:herdr:exit", { id, code: exitCode });
    });
    return { ok: true };
  }

  input(id: string, data: string): void {
    this.open.get(id)?.child.write(data);
  }

  resize(id: string, size: HerdrSize): void {
    try {
      this.open.get(id)?.child.resize(size.cols, size.rows);
    } catch {
      // The client ended between the page's resize and this one.
    }
  }

  close(id: string): void {
    this.starting.delete(id);
    const terminal = this.open.get(id);
    if (!terminal) return;
    this.open.delete(id);
    terminal.unwatch();
    setHerdrTerminalFocus(terminal.owner, false);
    try {
      terminal.child.kill();
    } catch {
      // Already gone.
    }
  }

  focus(owner: WebContents, on: boolean): void {
    setHerdrTerminalFocus(owner, on);
  }

  closeAll(): void {
    for (const id of [...this.open.keys()]) this.close(id);
  }
}
