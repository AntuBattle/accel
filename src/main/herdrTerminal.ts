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
 * The environment a Herdr client starts in: the host's own, without the
 * variables Herdr sets inside its panes. Kept, they would make this client
 * believe it runs inside another Herdr and join that one's session.
 */
export function clientEnv(base: NodeJS.ProcessEnv): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(base))
    if (value !== undefined && !name.startsWith("HERDR_")) env[name] = value;
  env.TERM = "xterm-256color";
  env.COLORTERM = "truecolor";
  return env;
}

/**
 * The Herdr terminals the windows opened (docs/herdr.md, "The card"): each a
 * pseudo-terminal running the `herdr` client, owned by the window that asked.
 * Closing one ends only that client; Herdr's server and its agents run on.
 */
export class HerdrTerminals {
  private readonly open = new Map<string, Terminal>();

  constructor(private readonly program: () => HerdrTerminalProgram | null) {}

  installed(): boolean {
    return this.program() !== null;
  }

  start(
    owner: WebContents,
    id: string,
    size: HerdrSize,
  ): { ok: true } | { ok: false; text: string } {
    // i18n-exempt: a refusal never reached: the page names each terminal itself
    if (this.open.has(id)) return { ok: false, text: "That terminal is already open." };
    const found = this.program();
    if (!found) return { ok: false, text: m.refuseHerdrNotInstalled() };
    const args = found.session ? ["--session", found.session] : [];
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
