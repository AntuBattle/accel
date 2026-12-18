import * as m from "@shared/i18n/messages.generated";
import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { useContext, useEffect, useRef, useState } from "react";
import { useCommandKeys } from "../app/keyHints";
import { IconButton } from "../design";
import { CardSizeContext } from "../design/cards/CardSize";
import { CARD_MAX_HEIGHT, ResponseCard } from "../design/cards/ResponseCard";

/**
 * The Herdr terminal card (docs/herdr.md, "The card"): a real terminal
 * running `herdr` on the person's own session, drawn by xterm.js over the
 * pseudo-terminal the main process keeps. Its corner has Full screen, which
 * fills the window as a card's Maximize does, and Close, which ends only this
 * client: Herdr's server and every agent run on.
 *
 * While the terminal holds focus the main process leaves every key to it but
 * the two that toggle the card and fill the window with it (`inf:herdr:focus`).
 */
export function HerdrTerminalView({
  active,
  onClose,
  onDrawn,
}: {
  active: boolean;
  onClose: () => void;
  onDrawn: () => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const term = useRef<Terminal | null>(null);
  const [ended, setEnded] = useState<string | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const drawnRef = useRef(onDrawn);
  drawnRef.current = onDrawn;

  useEffect(() => {
    const node = host.current;
    if (!node) return;
    const style = getComputedStyle(node);
    const read = (name: string, fallback: string) =>
      style.getPropertyValue(name).trim() || fallback;
    const terminal = new Terminal({
      fontFamily: read("--font-mono", "monospace"),
      fontSize: 13,
      cursorBlink: true,
      allowProposedApi: false,
      theme: {
        background: read("--bg-0", "#000000"),
        foreground: read("--fg-1", "#dddddd"),
        cursor: read("--accent", "#dddddd"),
      },
    });
    const fit = new FitAddon();
    terminal.loadAddon(fit);
    terminal.open(node);
    term.current = terminal;
    const id = crypto.randomUUID();
    const api = window.infinitary.app.herdr;
    let live = true;
    const offData = api.onData((data) => {
      if (data.id === id) terminal.write(data.data);
    });
    const offExit = api.onExit((exit) => {
      if (exit.id !== id) return;
      live = false;
      closeRef.current();
    });
    const input = terminal.onData((data) => {
      if (live) void api.input(id, data).catch(() => {});
    });
    const size = () => {
      try {
        fit.fit();
      } catch {
        // The card is not laid out yet; the next resize fits it.
      }
      return { cols: Math.max(2, terminal.cols), rows: Math.max(1, terminal.rows) };
    };
    const resize = new ResizeObserver(() => {
      if (live) void api.resize(id, size()).catch(() => {});
    });
    resize.observe(node);
    const focus = () => void api.focus(true).catch(() => {});
    const blur = () => void api.focus(false).catch(() => {});
    terminal.textarea?.addEventListener("focus", focus);
    terminal.textarea?.addEventListener("blur", blur);
    void api
      .open(id, size())
      .then((answer) => {
        if (!answer.ok) {
          live = false;
          setEnded(answer.text);
        }
        drawnRef.current();
      })
      .catch((error: unknown) => {
        live = false;
        setEnded(error instanceof Error ? error.message : String(error));
        drawnRef.current();
      });
    return () => {
      live = false;
      resize.disconnect();
      offData();
      offExit();
      input.dispose();
      terminal.textarea?.removeEventListener("focus", focus);
      terminal.textarea?.removeEventListener("blur", blur);
      void api.close(id).catch(() => {});
      void api.focus(false).catch(() => {});
      terminal.dispose();
      term.current = null;
    };
  }, []);

  useEffect(() => {
    if (active) term.current?.focus();
  }, [active]);

  const size = useContext(CardSizeContext);
  const closeKeys = useCommandKeys("terminal.herdr");
  const fullScreenKeys = useCommandKeys("terminal.herdr-full-screen");
  return (
    <ResponseCard
      width="100%"
      minHeight={0}
      title={m.herdrTerminalTitle()}
      style={{ height: CARD_MAX_HEIGHT }}
      bodyStyle={{ marginTop: 0, padding: 0, overflow: "hidden", scrollbarGutter: "auto" }}
      chrome={
        <div
          data-herdr-terminal-chrome=""
          style={{
            display: "flex",
            alignItems: "center",
            gap: "var(--space-2)",
            padding: "var(--space-2) var(--space-2) var(--space-2) var(--space-4)",
            borderBottom: "1px solid var(--line-1)",
            flexShrink: 0,
            minWidth: 0,
          }}
        >
          <span
            style={{
              fontSize: "var(--text-md)",
              fontWeight: "var(--weight-medium)",
              color: "var(--fg-1)",
            }}
          >
            {m.herdrTerminalTitle()}
          </span>
          <span
            style={{ marginInlineStart: "auto", display: "inline-flex", gap: "var(--space-1)" }}
          >
            {size?.toggle && (
              <IconButton
                data-herdr-full-screen={size.maximized ? "restore" : "maximize"}
                label={
                  size.maximized ? m.herdrTerminalExitFullScreen() : m.herdrTerminalFullScreen()
                }
                keys={fullScreenKeys.keys}
                aria-keyshortcuts={fullScreenKeys["aria-keyshortcuts"]}
                data-key-command={fullScreenKeys["data-key-command"]}
                onClick={() => size.toggle?.()}
              >
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  {size.maximized ? (
                    <>
                      <path d="m14 10 7-7" />
                      <path d="M20 10h-6V4" />
                      <path d="m3 21 7-7" />
                      <path d="M4 14h6v6" />
                    </>
                  ) : (
                    <>
                      <path d="M15 3h6v6" />
                      <path d="m21 3-7 7" />
                      <path d="m3 21 7-7" />
                      <path d="M9 21H3v-6" />
                    </>
                  )}
                </svg>
              </IconButton>
            )}
            <IconButton
              data-herdr-close=""
              label={m.herdrTerminalClose()}
              restWords={m.herdrTerminalCloseWords()}
              keys={closeKeys.keys}
              aria-keyshortcuts={closeKeys["aria-keyshortcuts"]}
              data-key-command={closeKeys["data-key-command"]}
              onClick={() => closeRef.current()}
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M18 6 6 18" />
                <path d="m6 6 12 12" />
              </svg>
            </IconButton>
          </span>
        </div>
      }
    >
      <div
        data-herdr-terminal=""
        style={{ height: "100%", background: "var(--bg-0)", padding: "var(--space-2)" }}
      >
        {ended !== null && (
          <p role="alert" style={{ color: "var(--danger)", margin: "var(--space-3)" }}>
            {ended}
          </p>
        )}
        <div ref={host} style={{ height: "100%" }} />
      </div>
    </ResponseCard>
  );
}
