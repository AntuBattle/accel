import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { RECORDING_FPS, RECORDING_MAX_MS } from "../../src/core/browser/pageRecorder";
import type { TaskBrowsers } from "../../src/core/browser/taskBrowsers";
import { readDemoVideo } from "../../src/core/videoFormat";
import { scratchDir } from "../helpers/scratchDirs";
import { launchApp } from "./launch";
import { closeSite } from "./taskBrowser";

// A crewmate records its browser's page (INA-28, part browser-recorder; docs/task-browser.md,
// "Recording a demo"): the real task browser on the real Electron host, the real WebCodecs
// encoder window and the real media probe, in the hermetic launcher. The page's own picture
// stream is sampled at 24 frames a second, encoded as H.264 and saved as a silent MP4 with a
// poster, which must pass the demo check and the probe before it lands.

type Probe = { browsers: TaskBrowsers; notes: string[]; pictures: { count: number } };

const PAGE = `<!doctype html><title>Moving</title><script>document.title = "Moving " + innerWidth + "x" + innerHeight;</script>
<body style="margin:0;background:#fff"><div id="box" style="position:absolute;top:120px;left:0;width:120px;height:120px;background:#d33"></div>
<script>let x = 0; setInterval(() => { x = (x + 6) % 380; document.getElementById("box").style.left = x + "px"; }, 16);</script>`;

test("record start and record stop save a silent H.264 MP4 and a poster that pass the demo check", async ({
  browserName,
}, info) => {
  void browserName;
  test.setTimeout(180_000);
  const dir = scratchDir("infinitary-browser-recording-");
  const evidence = join(dir, "evidence");
  mkdirSync(evidence, { recursive: true });
  const require = createRequire(import.meta.url);
  const fromVite = createRequire(require.resolve("vite"));
  const { build } = fromVite("esbuild") as { build: (options: unknown) => Promise<unknown> };
  const bundle = join(dir, "probe.cjs");
  await build({
    stdin: {
      contents: [
        "export { TaskBrowsers } from './src/core/browser/taskBrowsers';",
        "export { createTaskBrowserHost } from './src/main/host/taskBrowser';",
        "export { createDemoEncoder } from './src/main/demoEncoder';",
        "export { createMediaProbe } from './src/main/mediaProbe';",
      ].join("\n"),
      resolveDir: process.cwd(),
      loader: "ts",
    },
    bundle: true,
    platform: "node",
    format: "cjs",
    external: ["electron"],
    tsconfig: "tsconfig.node.json",
    outfile: bundle,
  });

  const seen: string[] = [];
  const server = createServer((req, res) => {
    seen.push(req.url ?? "/");
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    // The page itself heads for a private-network address; the browser refuses it as a top-level page.
    res.end(
      req.url === "/jump"
        ? `<script>setTimeout(() => { location.href = "http://169.254.169.254/latest/"; }, 300);</script>`
        : PAGE,
    );
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("no site address");
  const site = `http://127.0.0.1:${address.port}/`;

  const launched = await launchApp();
  const transcript: string[] = [];
  let startedAt = 0;
  let pageSize: number[] = [];
  try {
    await launched.app.evaluate(
      async ({ app }, input) => {
        const { createRequire } = process.getBuiltinModule("node:module");
        const require = createRequire(`${app.getAppPath()}/package.json`);
        const { TaskBrowsers, createTaskBrowserHost, createDemoEncoder, createMediaProbe } =
          require(input.bundle);
        const notes: string[] = [];
        const pictures = { count: 0 };
        const encoder = createDemoEncoder();
        // Counts the real session's pictures, so a wait is on work done, not on time passed.
        const counting = {
          start: async (size: unknown) => {
            // A size no H.264 profile answers for, so the real encoder window refuses on its own.
            const asked = (globalThis as typeof globalThis & { __oversize?: boolean }).__oversize
              ? { ...(size as object), width: 65534, height: 65534 }
              : size;
            const started = await encoder.start(asked);
            if (!started.ok) return started;
            const push = started.session.push;
            started.session.push = (jpeg?: Uint8Array) => {
              if (jpeg) pictures.count += 1;
              push(jpeg);
            };
            return started;
          },
        };
        (globalThis as typeof globalThis & { __recording: Probe }).__recording = {
          notes,
          pictures,
          browsers: new TaskBrowsers({
            host: createTaskBrowserHost(),
            evidenceDir: () => input.evidence,
            // Only the recording's own ten-minute cap runs on a short clock, when a step asks for it.
            timer: (ms: number, fn: () => void) => {
              if (ms === input.capMs) {
                // The recording's own cap callback is kept, never started on a real clock; a step fires it.
                const flags = globalThis as typeof globalThis & { __capFire?: () => void };
                flags.__capFire = fn;
                return () => {
                  if (flags.__capFire === fn) flags.__capFire = undefined;
                };
              }
              const handle = setTimeout(fn, ms);
              handle.unref?.();
              return () => clearTimeout(handle);
            },
            note: (_task: string, text: string) => notes.push(text),
            recorder: { encoder: counting, probe: createMediaProbe() },
          }),
        };
      },
      { bundle, evidence, capMs: RECORDING_MAX_MS },
    );
    const run = (
      step: "open" | "start" | "stop" | "take" | "return" | "notes" | "pictures" | "flag",
      arg = "",
    ) =>
      launched.app.evaluate(
        async (_electron, args) => {
          const { browsers, notes, pictures } = (
            globalThis as typeof globalThis & { __recording: Probe }
          ).__recording;
          const handle = { session: browsers.session, generation: 1 };
          if (args.step === "take") return JSON.stringify(await browsers.takeControl("t1", handle));
          if (args.step === "return")
            return JSON.stringify(await browsers.returnControl("t1", handle));
          if (args.step === "notes") return JSON.stringify(notes);
          if (args.step === "pictures") return String(pictures.count);
          if (args.step === "flag") {
            const flags = globalThis as typeof globalThis & {
              __capFire?: () => void;
              __oversize?: boolean;
            };
            const [name, value] = args.arg.split("=");
            if (name === "cap") flags.__capFire?.();
            else flags.__oversize = value === "on";
            return "";
          }
          const browser = browsers.forTask("t1");
          if (args.step === "open") return (await browser.navigate({ url: args.arg })).text;
          if (args.step === "start")
            return (
              await browser.record({ action: "start", ...(args.arg ? { reason: args.arg } : {}) })
            ).text;
          return (await browser.record({ action: "stop", name: args.arg })).text;
        },
        { step, arg },
      );

    // The browser was handed back above, so it counts as signed in and each start needs a reason.
    const why = "prove how a recording ends";
    const pictureCount = async (): Promise<number> => Number(await run("pictures"));

    await test.step("a page opens and a recording starts at its size", async () => {
      const opened = await run("open", site);
      transcript.push(opened);
      // The page reports its own size in its title, so the video is checked against the page, not against what the recorder said.
      const own = /Moving (\d+)x(\d+)/.exec(opened);
      if (!own) throw new Error(`the page gave no size in: ${opened}`);
      pageSize = [Number(own[1]), Number(own[2])];
      const started = await run("start");
      transcript.push(started);
      startedAt = Date.now();
      expect(started).toContain("24 frames a second");
      const size = /Recording the page at (\d+)×(\d+)/.exec(started);
      if (!size) throw new Error(`no size in: ${started}`);
      expect([Number(size[1]), Number(size[2])]).toEqual(pageSize);
    });

    await test.step("three seconds of the moving page are saved as an MP4 and a poster", async () => {
      // Work, not time: the moving page has delivered a second's worth of pictures.
      await expect
        .poll(async () => pictureCount(), { timeout: 60_000 })
        .toBeGreaterThanOrEqual(RECORDING_FPS);
      const picturesBeforeStop = await pictureCount();
      const saved = await run("stop", "demo");
      transcript.push(saved);
      expect(saved).toContain("Saved the recording as");
      expect(existsSync(join(evidence, "demo.mp4"))).toBe(true);
      expect(existsSync(join(evidence, "demo.png"))).toBe(true);
      const mp4 = readFileSync(join(evidence, "demo.mp4"));
      const read = readDemoVideo(mp4);
      if (!read.ok) throw new Error(read.reason);
      expect(read.video.sound).toBe(false);
      // The video is the size the page itself reports.
      expect([read.video.width, read.video.height]).toEqual(pageSize);
      // A constant 24 frames a second, and no more seconds in the video than passed while recording.
      const rate = read.video.frames / (read.video.durationMs / 1000);
      expect(rate).toBeCloseTo(RECORDING_FPS, 0);
      expect(read.video.durationMs).toBeLessThanOrEqual(Date.now() - startedAt);
      expect(read.video.frames).toBeGreaterThanOrEqual(picturesBeforeStop);
      const png = readFileSync(join(evidence, "demo.png"));
      expect(png.subarray(1, 4).toString()).toBe("PNG");
      copyFileSync(join(evidence, "demo.mp4"), info.outputPath("demo.mp4"));
      copyFileSync(join(evidence, "demo.png"), info.outputPath("demo.png"));
    });

    await test.step("a recording without a reason ends when the captain hands the browser back, and the next one needs a reason", async () => {
      await run("start");
      const before = await pictureCount();
      await expect.poll(pictureCount, { timeout: 60_000 }).toBeGreaterThan(before);
      await run("take");
      await run("return");
      // Asking to start again has no effect while a recording runs; it says so once this one has ended.
      await expect.poll(() => run("start"), { timeout: 60_000 }).toContain("waits to be saved");
      const midway = await run("stop", "midway");
      transcript.push(midway);
      expect(midway).toContain("Saved the recording as");
      expect(midway).toContain("the browser signed in while it recorded");
      expect(midway).toContain("start again with --reason");
      const refused = await run("start");
      transcript.push(refused);
      expect(refused).toContain("with --reason");
      expect(refused).not.toContain("Recording the page");
      const reason = "show the handed-back page";
      const started = await run("start", reason);
      transcript.push(started);
      expect(started).toContain("Recording the page");
      const taken = await pictureCount();
      await expect.poll(pictureCount, { timeout: 60_000 }).toBeGreaterThan(taken);
      const stopped = await run("stop", "signed-in");
      transcript.push(stopped);
      expect(stopped).toContain("Saved the recording as");
      const notes = (JSON.parse(await run("notes")) as string[]).filter((note) =>
        note.startsWith("recorded its browser's page"),
      );
      expect(notes).toHaveLength(1);
      expect(notes[0]).toContain(reason);
      expect(notes[0]).toContain("after you returned control");
    });

    await test.step("a recording ends when the browser refuses an address, keeping what it saw", async () => {
      await run("start", why);
      const before = await pictureCount();
      await expect.poll(pictureCount, { timeout: 60_000 }).toBeGreaterThan(before);
      transcript.push(await run("open", `${site}jump`));
      await expect
        .poll(() => run("start", why), { timeout: 60_000 })
        .toContain("waits to be saved");
      const ended = await run("stop", "refused");
      transcript.push(ended);
      expect(ended).toContain("Saved the recording as");
      expect(ended).toContain("the browser refused an address");
      await run("open", site);
    });

    await test.step("a recording stops itself at its time limit and says so", async () => {
      // The real cap callback and the real encoder; the journey fires the cap once a picture is in, instead of waiting ten minutes.
      await run("start", why);
      const before = await pictureCount();
      await expect.poll(pictureCount, { timeout: 60_000 }).toBeGreaterThan(before);
      await run("flag", "cap=fire");
      await expect
        .poll(() => run("start", why), { timeout: 60_000 })
        .toContain("waits to be saved");
      const capped = await run("stop", "capped");
      transcript.push(capped);
      expect(capped).toContain("Saved the recording as");
      expect(capped).toContain("10-minute limit and stopped itself");
    });

    await test.step("start refuses with the encoder's reason when no H.264 encoder answers", async () => {
      await run("flag", "oversize=on");
      const refused = await run("start", why);
      await run("flag", "oversize=off");
      transcript.push(refused);
      expect(refused).toContain("Did not start recording");
      expect(refused).toContain("no H.264 encoder (Baseline, Main or High) answers for a");
      expect(refused).not.toContain("Recording the page");
      // Nothing was left running: the next start works.
      const again = await run("start", why);
      expect(again).toContain("Recording the page");
      await run("stop", "after-refusal");
    });

    await test.step("the page asked the site only for itself", async () => {
      expect(seen.every((url) => url === "/" || url === "/jump")).toBe(true);
    });
  } finally {
    writeFileSync(info.outputPath("recording-transcript.txt"), transcript.join("\n\n"));
    await launched.app.evaluate(async () => {
      (globalThis as typeof globalThis & { __recording?: Probe }).__recording?.browsers.closeAll();
    });
    await launched.close();
    await closeSite(server);
  }
});
