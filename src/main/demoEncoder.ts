import { randomUUID } from "node:crypto";
import type { DemoEncodeFinished, DemoEncoder, DemoEncodeSession } from "@core/browser/demoEncoder";
import type { DemoSample } from "@core/mp4Writer";
import { APP_FRAME_SCHEME } from "@shared/csp";
import { BrowserWindow, type Session } from "electron";
import { closedSession, registerProbeWindow } from "./mediaProbe";

/**
 * The host's H.264 encoder for a crewmate's browser recording
 * (docs/task-browser.md, "Recording a demo"). The pictures of the page are
 * encoded by WebCodecs in a window of the app's own Chromium that is as
 * closed as the media probe's (`./mediaProbe.ts`): hidden, sandboxed, with
 * no preload and so no app bridge, in an in-memory session that refuses
 * every permission, download and request but its own page, whose policy
 * allows no request at all. Nothing it holds leaves the computer.
 *
 * The host takes the encoded samples out of the page every half second, so
 * a ten-minute recording never crosses the window as one answer. Chromium picks the
 * encoder: OpenH264 on Linux, the system's on a Mac and Windows; where none
 * answers `start` says so and nothing is recorded.
 */

const PARTITION = "fm-demo-encoder";
const HOST = "encoder";
/** The window's longest wait for the encoder to open, or to finish its last pictures. */
const OPEN_MS = 15_000;
const FINISH_MS = 60_000;
/** Distinct pictures waiting in the window past which a new one is dropped for the one before it. */
const BACKLOG = 48;
/** How often the window's encoded samples are taken out of it. */
const DRAIN_MS = 500;

/** The tokens of the windows that may load their page; the session answers nothing else. */
const sessions = new Set<string>();
let prepared: Session | undefined;

const PAGE = {
  html: "<!doctype html><meta charset=utf-8><canvas></canvas>",
  // i18n-exempt: a policy string or an error read by the host and the crewmate's model
  csp: "default-src 'none'",
};

function encoderSession(): Session {
  if (prepared) return prepared;
  prepared = closedSession(PARTITION, HOST, (request, url) => {
    const [, token, what] = url.pathname.split("/");
    if (!token || !sessions.has(token)) return new Response(null, { status: 404 });
    if (what === "page" && request.method === "GET") {
      return new Response(PAGE.html, {
        headers: {
          // i18n-exempt: a policy string or an error read by the host and the crewmate's model
          "content-type": "text/html; charset=utf-8",
          "content-security-policy": PAGE.csp,
          "x-content-type-options": "nosniff",
        },
      });
    }
    return new Response(null, { status: 404 });
  });
  return prepared;
}

/**
 * Runs in the encoder's page. `init` picks the first H.264 profile the
 * engine supports at this size and reports why when none is; `push` draws
 * one JPEG (or the last picture again) into a canvas of the recording's
 * size and encodes it; `finish` flushes and answers the poster.
 */
const SCRIPT = `(() => {
  const state = { encoder: null, canvas: null, context: null, index: 0, chain: Promise.resolve(), error: null, poster: null, fps: 24, width: 0, height: 0, avcC: null, out: [] };
  const CODECS = ["avc1.640028", "avc1.4d0028", "avc1.420028"];
  const b64 = (bytes) => {
    let text = "";
    for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(text);
  };
  const init = async (width, height, fps) => {
    if (typeof VideoEncoder !== "function" || typeof VideoFrame !== "function") return { ok: false, reason: "this engine has no WebCodecs encoder" };
    const bitrate = Math.round(width * height * fps * 0.1);
    let config = null;
    for (const codec of CODECS) {
      const candidate = { codec, width, height, framerate: fps, bitrate, avc: { format: "avc" }, latencyMode: "quality", hardwareAcceleration: "no-preference" };
      try {
        const support = await VideoEncoder.isConfigSupported(candidate);
        if (support.supported) { config = candidate; break; }
      } catch {}
    }
    if (!config) return { ok: false, reason: "no H.264 encoder (Baseline, Main or High) answers for a " + width + "×" + height + " picture" };
    state.width = width; state.height = height; state.fps = fps;
    state.canvas = new OffscreenCanvas(width, height);
    state.context = state.canvas.getContext("2d");
    state.encoder = new VideoEncoder({
      output: (chunk, meta) => {
        const bytes = new Uint8Array(chunk.byteLength);
        chunk.copyTo(bytes);
        const description = meta && meta.decoderConfig && meta.decoderConfig.description;
        if (description && !state.avcC) state.avcC = new Uint8Array(description instanceof ArrayBuffer ? description : description.buffer.slice(description.byteOffset, description.byteOffset + description.byteLength));
        state.out.push({ key: chunk.type === "key", bytes });
      },
      error: (error) => { state.error = String(error && error.message || error); },
    });
    state.encoder.configure(config);
    return { ok: true };
  };
  const draw = async (data) => {
    if (!data) return;
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/jpeg" }));
    const scale = Math.min(state.width / bitmap.width, state.height / bitmap.height);
    const w = Math.round(bitmap.width * scale), h = Math.round(bitmap.height * scale);
    state.context.fillStyle = "#000";
    state.context.fillRect(0, 0, state.width, state.height);
    state.context.drawImage(bitmap, Math.floor((state.width - w) / 2), Math.floor((state.height - h) / 2), w, h);
    bitmap.close();
  };
  const push = (data) => {
    state.chain = state.chain.then(async () => {
      if (state.error) return;
      await draw(data);
      while (state.encoder.encodeQueueSize > 8) await new Promise((r) => setTimeout(r, 5));
      const frame = new VideoFrame(state.canvas, { timestamp: Math.round(state.index * 1e6 / state.fps), duration: Math.round(1e6 / state.fps) });
      state.encoder.encode(frame, { keyFrame: state.index % (state.fps * 2) === 0 });
      frame.close();
      if (state.index === 12) state.poster = await state.canvas.convertToBlob({ type: "image/png" });
      state.index += 1;
    }).catch((error) => { state.error = String(error && error.message || error); });
    return state.chain;
  };
  const drain = () => {
    const taken = state.out.splice(0);
    return { error: state.error, avcC: state.avcC ? b64(state.avcC) : null, samples: taken.map((sample) => ({ key: sample.key, data: b64(sample.bytes) })) };
  };
  const finish = async () => {
    await state.chain;
    if (state.error) return { ok: false, reason: state.error };
    if (state.index === 0) return { ok: false, reason: "no picture reached the recording" };
    await state.encoder.flush();
    if (state.error) return { ok: false, reason: state.error };
    const poster = state.poster || await state.canvas.convertToBlob({ type: "image/png" });
    return { ok: true, poster: b64(new Uint8Array(await poster.arrayBuffer())) };
  };
  window.__demo = { init, push, drain, finish };
})()`;

type Failed = { ok: false; reason: string };

function within<T>(promise: Promise<T>, ms: number, reason: string): Promise<T | Failed> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<Failed>((resolve) => {
    timer = setTimeout(() => resolve({ ok: false, reason }), ms);
  });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

export function createDemoEncoder(): DemoEncoder {
  return {
    start: async ({ width, height, fps }) => {
      const token = randomUUID();
      sessions.add(token);
      const win = new BrowserWindow({
        show: false,
        width: 64,
        height: 64,
        frame: false,
        focusable: false,
        skipTaskbar: true,
        paintWhenInitiallyHidden: true,
        webPreferences: {
          session: encoderSession(),
          contextIsolation: true,
          nodeIntegration: false,
          nodeIntegrationInSubFrames: false,
          nodeIntegrationInWorker: false,
          sandbox: true,
          webSecurity: true,
          webviewTag: false,
          backgroundThrottling: false,
          spellcheck: false,
        },
      });
      registerProbeWindow(win);
      win.webContents.setAudioMuted(true);
      win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
      win.webContents.on("will-navigate", (event) => event.preventDefault());
      let over = false;
      const close = (): void => {
        over = true;
        sessions.delete(token);
        if (!win.isDestroyed()) win.destroy();
      };
      const run = <T>(source: string): Promise<T> => win.webContents.executeJavaScript(source);
      try {
        await win.loadURL(`${APP_FRAME_SCHEME}://${HOST}/${token}/page`);
        await run(SCRIPT);
        const opened = await within(
          run<{ ok: true } | Failed>(`window.__demo.init(${width}, ${height}, ${fps})`),
          OPEN_MS,
          // i18n-exempt: a policy string or an error read by the host and the crewmate's model
          "the encoder did not open in time",
        );
        if (!opened.ok) {
          close();
          return opened;
        }
      } catch (error) {
        close();
        return { ok: false, reason: error instanceof Error ? error.message : String(error) };
      }
      let avcC: Uint8Array | undefined;
      const samples: DemoSample[] = [];
      /** Takes what the page has encoded so far, so a long recording never waits in the window. */
      const drain = async (): Promise<string | undefined> => {
        const taken = await run<{
          error: string | null;
          avcC: string | null;
          samples: { key: boolean; data: string }[];
        }>("window.__demo.drain()");
        if (taken.avcC && !avcC) avcC = Buffer.from(taken.avcC, "base64");
        for (const sample of taken.samples) {
          samples.push({ data: Buffer.from(sample.data, "base64"), key: sample.key });
        }
        return taken.error ?? undefined;
      };
      let draining: Promise<unknown> = Promise.resolve();
      const pump = setInterval(() => {
        if (over || win.isDestroyed()) return;
        draining = draining.then(drain).catch(() => undefined);
      }, DRAIN_MS);
      const stopPump = (): void => clearInterval(pump);
      let waiting = 0;
      /** The newest picture the window had no room for, sent in place of the next repeat. */
      let skipped: Uint8Array | undefined;
      const session: DemoEncodeSession = {
        push: (jpeg) => {
          if (over || win.isDestroyed()) return;
          // A window that falls behind gets the last picture again instead of more to hold; the
          // picture it had no room for goes in place of a later repeat, so the video ends on the page.
          const room = waiting < BACKLOG;
          const picture = room ? (jpeg ?? skipped) : undefined;
          if (jpeg && !room) skipped = jpeg;
          else if (room && picture) skipped = undefined;
          waiting += 1;
          run(
            picture
              ? `window.__demo.push(${JSON.stringify(Buffer.from(picture).toString("base64"))}).then(() => 0)`
              : "window.__demo.push().then(() => 0)",
          )
            .catch(() => undefined)
            .finally(() => {
              waiting -= 1;
            });
        },
        finish: async (): Promise<DemoEncodeFinished> => {
          try {
            // i18n-exempt: a policy string or an error read by the host and the crewmate's model
            if (over || win.isDestroyed()) return { ok: false, reason: "the encoder is gone" };
            // The newest picture the window had no room for goes in before the end, so the video ends on the page.
            if (skipped) {
              await run(
                `window.__demo.push(${JSON.stringify(Buffer.from(skipped).toString("base64"))}).then(() => 0)`,
              ).catch(() => undefined);
              skipped = undefined;
            }
            const done = await within(
              run<{ ok: true; poster: string } | Failed>("window.__demo.finish()"),
              FINISH_MS,
              // i18n-exempt: a policy string or an error read by the host and the crewmate's model
              "the encoder did not finish in time",
            );
            stopPump();
            await draining;
            if (!done.ok) return done;
            const error = await drain();
            if (error) return { ok: false, reason: error };
            // i18n-exempt: a policy string or an error read by the host and the crewmate's model
            if (!avcC) return { ok: false, reason: "the encoder gave no H.264 settings" };
            return {
              ok: true,
              width,
              height,
              avcC,
              samples,
              poster: Buffer.from(done.poster, "base64"),
            };
          } catch (error) {
            return { ok: false, reason: error instanceof Error ? error.message : String(error) };
          } finally {
            stopPump();
            close();
          }
        },
        abort: () => {
          stopPump();
          close();
        },
      };
      return { ok: true, session };
    },
  };
}
