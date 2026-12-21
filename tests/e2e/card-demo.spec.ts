import { copyFile, readdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { expect, type FrameLocator, type Page, test } from "@playwright/test";
import { readPicture } from "../../src/core/pictureFormat";
import { readDemoVideo } from "../../src/core/videoFormat";
import { RECORDING_UNPLAYABLE } from "../../src/renderer/src/design/cards/pictureViewerWords";
import { scratchDir } from "../helpers/scratchDirs";
import { DEMO_CARD_TITLE } from "./crewCards";
import { DEMO_TARGET, startDemo } from "./demo";
import { DEMO_CAPTION, DEMO_POSTER, DEMO_RECORDING } from "./demoFixtures";
import { bodyIn, cardBody } from "./frames";
import { type LaunchedApp, launchApp } from "./launch";
import { SPAWN_PROMPT_MARKER, startMockProvider } from "./mockProvider";
import { promptInput } from "./prompt";
import { DEMO_PROMPT_MARKER, DEMO_WITHDRAW_MARKER, demoCard } from "./scenarios/demoCard";
import {
  cardReply,
  clickInBody,
  closeEndedCard,
  expectCardSeen,
  SHOWN_ENTRY,
  showCard,
  shownCard,
} from "./stack";
import { pressKey } from "./windowKeys";

/**
 * A demo recording on a card (docs/card-authoring.md "Demo recordings"). A
 * crewmate writes a real H.264 recording and its poster into its working
 * copy and names them in its completion decision as
 * `<figure data-inf-demo="<recording>"><img src="<poster>">` - the real card
 * path. The host plays a recording in its own decoder before the card goes
 * up, so the crewmate's first recording, whose boxes are sound and whose
 * pictures are filler, is refused, and its second is kept and served. In
 * the card the person sees the poster and a Play button; the recording
 * plays only in the viewer, only on a press. This journey reads what the
 * person reaches and what the player does, never how either looks.
 */

const SERVED = /^app-frame:\/\/media\/[A-Za-z0-9_-]+-[0-9a-f]{32}\.mp4$/;

/** The window a recorded demo is made at: roomier than the demo target, so the recording is fitted to it. */
const WINDOW = { width: 1280, height: 800 };

let launched: LaunchedApp;

/**
 * A length as the viewer's player shows it, `m:ss`, from a recording's own
 * duration: the format is `clock` in `PictureViewer.tsx`, which exports nothing
 * a spec can load, so only the seconds come from their owner here.
 */
function clock(ms: number): string {
  const whole = Math.floor(ms / 1000);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

const LENGTH = clock(DEMO_RECORDING.durationMs);

function body(page: Page): FrameLocator {
  return cardBody(page, DEMO_CARD_TITLE);
}

function viewer(page: Page) {
  return page.getByRole("dialog", { name: `Demo from ${DEMO_CARD_TITLE}` });
}

function recording(page: Page) {
  return viewer(page).locator("video[data-demo-video]");
}

async function playerState(page: Page) {
  return recording(page).evaluate((video: HTMLVideoElement) => ({
    paused: video.paused,
    ended: video.ended,
    time: video.currentTime,
    duration: video.duration,
    loop: video.loop,
    error: video.error?.code ?? null,
  }));
}

/** The in-card player's video, read inside the card's frame. */
function inCard(frame: FrameLocator) {
  return frame.locator("[data-inf-player] video");
}

async function cardPlayerState(frame: FrameLocator) {
  return inCard(frame).evaluate((video: HTMLVideoElement) => ({
    paused: video.paused,
    ended: video.ended,
    time: video.currentTime,
    duration: video.duration,
    loop: video.loop,
    rate: video.playbackRate,
    error: video.error?.code ?? null,
  }));
}

test.beforeAll(async () => {
  launched = await launchApp({ withMockProvider: true, scenarios: [demoCard] });
  const input = promptInput(launched.page);
  await input.click();
  await input.fill(`${SPAWN_PROMPT_MARKER} ${DEMO_PROMPT_MARKER}`);
  await input.press("Enter");
  await expect(shownCard(launched.page, DEMO_CARD_TITLE)).toBeVisible({ timeout: 45_000 });
});

test.afterAll(async () => {
  await launched?.close();
});

test("the host keeps only a recording it could play, and the card draws its player, at rest on the poster", async () => {
  const { page, userDataDir } = launched;
  await showCard(page, DEMO_CARD_TITLE);
  const cards = await page.evaluate(() => window.infinitary.cards.list());
  const shown = cards.filter((card) => card.title === DEMO_CARD_TITLE);
  // One card: the first offer, whose recording did not play, never went up.
  expect(shown).toHaveLength(1);
  const card = shown[0];
  if (!card?.taskId) throw new Error("expected the demo card on a task");
  const poster = card.pictures?.find((picture) => picture.demo);
  expect(poster?.alt).toBe(DEMO_POSTER.alt);
  expect(poster?.demo).toMatchObject({
    kind: "mp4",
    width: DEMO_RECORDING.width,
    height: DEMO_RECORDING.height,
    durationMs: DEMO_RECORDING.durationMs,
    bytes: DEMO_RECORDING.bytes.length,
  });
  // The task keeps the very bytes the crewmate wrote, under its own folder.
  const dir = join(userDataDir, "crewmates", card.taskId, "cards");
  const kept = (await readdir(dir)).filter((name) => name.endsWith(".mp4"));
  expect(kept).toEqual([`${poster?.demo?.id}.mp4`]);
  expect(await readFile(join(dir, kept[0] ?? ""))).toEqual(DEMO_RECORDING.bytes);

  const frame = body(page);
  const figure = frame.locator("figure[data-inf-demo]");
  await expect(figure).toHaveAttribute("data-inf-demo", SERVED);
  const player = figure.locator("[data-inf-player]");
  await expect(player.getByRole("button", { name: "Play" })).toBeVisible();
  await expect(player.getByRole("slider", { name: "Seek" })).toBeVisible();
  await expect(player.getByRole("button", { name: "Speed 1x" })).toBeVisible();
  await expect(player.getByRole("button", { name: "Full screen" })).toBeVisible();
  await expect(player.locator("[data-inf-player-time]")).toHaveText(`0:00 / ${LENGTH}`);
  await expect(figure.locator("figcaption")).toHaveText(DEMO_CAPTION);
  // Nothing plays on arrival: the video waits on its poster until a press.
  await expect(inCard(frame)).toHaveAttribute("poster", /^app-frame:\/\/images\//);
  expect(await cardPlayerState(frame)).toMatchObject({ paused: true, time: 0, loop: false });
  await expect(page.locator("video")).toHaveCount(0);
});

test("the player plays the demo once in the card on a press, Replay plays it again, and its keys seek and step", async () => {
  const { page } = launched;
  await showCard(page, DEMO_CARD_TITLE);
  const frame = body(page);
  const player = frame.locator("[data-inf-player]");
  const control = player.locator("[data-inf-player-play]");
  await pressKey(control, "Enter");
  await expect.poll(async () => (await cardPlayerState(frame)).paused).toBe(false);
  await expect(control).toHaveAccessibleName("Pause");
  await expect
    .poll(async () => (await cardPlayerState(frame)).ended, { timeout: 15_000 })
    .toBe(true);
  const ended = await cardPlayerState(frame);
  expect(ended).toMatchObject({ loop: false, error: null });
  expect(ended.duration).toBeCloseTo(DEMO_RECORDING.durationMs / 1000, 0);
  await expect(control).toHaveAccessibleName("Replay");
  // The viewer stays closed: this is the card's own player.
  await expect(viewer(page)).toHaveCount(0);

  await pressKey(control, "Enter");
  await expect.poll(async () => (await cardPlayerState(frame)).paused).toBe(false);
  await pressKey(control, "Enter");
  await expect.poll(async () => (await cardPlayerState(frame)).paused).toBe(true);
  await expect(control).toHaveAccessibleName("Play");

  // Keys on the player itself, which is one Tab stop: End, Home, then one frame forward.
  await pressKey(player, "End");
  await expect.poll(async () => (await cardPlayerState(frame)).time).toBeCloseTo(ended.duration, 0);
  await pressKey(player, "Home");
  await expect.poll(async () => (await cardPlayerState(frame)).time).toBe(0);
  await pressKey(player, ".");
  await expect.poll(async () => (await cardPlayerState(frame)).time).toBeCloseTo(1 / 30, 2);
  await pressKey(player, "ArrowRight");
  await expect.poll(async () => (await cardPlayerState(frame)).time).toBeCloseTo(ended.duration, 0);
  await expect(player.locator("[data-inf-player-time]")).toHaveText(`${LENGTH} / ${LENGTH}`);

  // Speed steps through the four rates and wraps.
  const speed = player.locator("[data-inf-player-speed]");
  await pressKey(speed, "Enter");
  await expect.poll(async () => (await cardPlayerState(frame)).rate).toBe(1.5);
  await expect(speed).toHaveAccessibleName("Speed 1.5x");
  await pressKey(speed, "Enter");
  await pressKey(speed, "Enter");
  await expect.poll(async () => (await cardPlayerState(frame)).rate).toBe(0.5);
});

test("Full screen opens the picture viewer at the player's place, and Esc returns to the card", async () => {
  const { page } = launched;
  await showCard(page, DEMO_CARD_TITLE);
  const frame = body(page);
  const player = frame.locator("[data-inf-player]");
  await pressKey(player, "Home");
  await pressKey(player, "End");
  await expect(player.locator("[data-inf-player-time]")).toHaveText(`${LENGTH} / ${LENGTH}`);
  // Playing when Full screen is pressed, so the pause below is the press's, not the recording's own end.
  await pressKey(player, "Home");
  await pressKey(player, "k");
  await expect.poll(async () => (await cardPlayerState(frame)).paused).toBe(false);
  await pressKey(player.locator("[data-inf-player-full]"), "Enter");
  await expect(viewer(page)).toBeVisible();
  await expect(viewer(page).locator("[data-picture-caption]")).toHaveText(DEMO_CAPTION);
  await expect(viewer(page).locator("[data-picture-count]")).toHaveText(LENGTH);
  // The card's own player stops while the viewer has the recording.
  expect(await cardPlayerState(frame)).toMatchObject({ paused: true, ended: false });
  await page.keyboard.press("Escape");
  await expect(viewer(page)).toHaveCount(0);
  await expect(page.locator("video")).toHaveCount(0);

  // The F key does the same from the player.
  await pressKey(player, "f");
  await expect(viewer(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(viewer(page)).toHaveCount(0);
});

test("Full screen opens the viewer where the player stood, paused as it was", async () => {
  const { page } = launched;
  await showCard(page, DEMO_CARD_TITLE);
  const frame = body(page);
  const player = frame.locator("[data-inf-player]");
  await pressKey(player, "Home");
  for (let step = 0; step < 15; step++) await pressKey(player, ".");
  await expect.poll(async () => (await cardPlayerState(frame)).time).toBeCloseTo(0.5, 1);
  await pressKey(player.locator("[data-inf-player-full]"), "Enter");
  await expect(viewer(page)).toBeVisible();
  await expect.poll(async () => (await playerState(page)).time).toBeCloseTo(0.5, 1);
  expect((await playerState(page)).paused).toBe(true);
  await page.keyboard.press("Escape");
  await expect(viewer(page)).toHaveCount(0);
});

test("the player's other keys: Space and K play and pause, the arrows and J and L seek, comma steps back, and a key no person pressed does nothing", async () => {
  const { page } = launched;
  await showCard(page, DEMO_CARD_TITLE);
  const frame = body(page);
  const player = frame.locator("[data-inf-player]");
  const duration = DEMO_RECORDING.durationMs / 1000;
  await pressKey(player, "Home");
  await expect.poll(async () => (await cardPlayerState(frame)).time).toBe(0);
  for (const key of ["k", " "]) {
    await pressKey(player, key);
    await expect.poll(async () => (await cardPlayerState(frame)).paused).toBe(false);
    await pressKey(player, key);
    await expect.poll(async () => (await cardPlayerState(frame)).paused).toBe(true);
  }
  // Seeks clamp to the recording: 5 s and 10 s both pass its 3 s end.
  await pressKey(player, "l");
  await expect.poll(async () => (await cardPlayerState(frame)).time).toBeCloseTo(duration, 0);
  await pressKey(player, "ArrowLeft");
  await expect.poll(async () => (await cardPlayerState(frame)).time).toBe(0);
  await pressKey(player, "ArrowRight");
  await pressKey(player, "j");
  await expect.poll(async () => (await cardPlayerState(frame)).time).toBe(0);
  await pressKey(player, ".");
  await pressKey(player, ".");
  await pressKey(player, ",");
  await expect.poll(async () => (await cardPlayerState(frame)).time).toBeCloseTo(1 / 30, 2);

  // A script's own key and click on the player start nothing; only a person's do.
  // `play()` clears `paused` at once, so each event is read right after it: a second toggle
  // could not hide a first that started.
  const pausedAfter = await inCard(frame).evaluate((video: HTMLVideoElement) => {
    const root = video.closest("[data-inf-player]");
    root?.dispatchEvent(new KeyboardEvent("keydown", { key: "k", bubbles: true }));
    const afterKey = video.paused;
    root?.querySelector<HTMLButtonElement>("[data-inf-player-play]")?.click();
    return [afterKey, video.paused];
  });
  expect(pausedAfter).toEqual([true, true]);
  expect(await cardPlayerState(frame)).toMatchObject({ paused: true });

  // The window hidden pauses a playing player, and only a press plays it again. The handler
  // pauses at once, so each state is read in the same turn as its event: the 3 s recording's
  // own end can never stand in for the pause.
  await pressKey(player, "Home");
  await pressKey(player, "k");
  await expect.poll(async () => (await cardPlayerState(frame)).paused).toBe(false);
  const hidden = await inCard(frame).evaluate((video: HTMLVideoElement) => {
    const before = { paused: video.paused, ended: video.ended };
    Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
    document.dispatchEvent(new Event("visibilitychange"));
    const whileHidden = { paused: video.paused, ended: video.ended };
    Reflect.deleteProperty(document, "hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    return { before, whileHidden, shownAgain: video.paused };
  });
  expect(hidden).toEqual({
    before: { paused: false, ended: false },
    whileHidden: { paused: true, ended: false },
    shownAgain: true,
  });
});

test("a card frame loads only its own body's recording, and a script's own play never starts it", async () => {
  const { page } = launched;
  await showCard(page, DEMO_CARD_TITLE);
  const frame = body(page);
  const [own] = await Promise.all([
    inCard(frame).evaluate((video: HTMLVideoElement) => video.currentSrc),
  ]);
  expect(own).toMatch(SERVED);
  // A body's own script cannot start it: a play that no press began is paused at once.
  const played = await inCard(frame).evaluate(async (video: HTMLVideoElement) => {
    video.currentTime = 0;
    await video.play().catch(() => undefined);
    await new Promise((resolve) => setTimeout(resolve, 400));
    return { paused: video.paused, time: video.currentTime };
  });
  expect(played.paused).toBe(true);
  // Another recording of the same task - real, served by the host - is refused by the frame's
  // policy, while the body's own loads through the very same probe.
  const { userDataDir } = launched;
  const card = (await page.evaluate(() => window.infinitary.cards.list())).find(
    (open) => open.title === DEMO_CARD_TITLE,
  );
  const dir = join(userDataDir, "crewmates", card?.taskId ?? "", "cards");
  const ownName = (await readdir(dir)).find((name) => name.endsWith(".mp4")) ?? "";
  const otherName = `${card?.taskId ?? ""}-${"b".repeat(32)}.mp4`;
  // e2e-fixture: mutation -- a second recording under another minted name, to show the frame may load only its own body's
  await copyFile(join(dir, ownName), join(dir, otherName));
  const probe = (address: string) =>
    inCard(frame).evaluate(
      (_video: HTMLVideoElement, src: string) =>
        new Promise<string>((resolve) => {
          const element = document.createElement("video");
          element.addEventListener("error", () => resolve("refused"));
          element.addEventListener("loadedmetadata", () => resolve("loaded"));
          element.preload = "metadata";
          element.src = src;
          setTimeout(() => resolve("silent"), 8000);
        }),
      address,
    );
  expect(await probe(own)).toBe("loaded");
  expect(
    await probe(own.replace(ownName.replace(/\.mp4$/, ""), otherName.replace(/\.mp4$/, ""))),
  ).toBe("refused");
});

// biome-ignore lint/correctness/noEmptyPattern: Playwright requires a destructured fixture signature.
test("a demo of the in-card player journey, recorded by the demo helper, is one the card check accepts", async ({}, testInfo) => {
  test.setTimeout(180_000);
  // A recording of its own app: this journey owns its prerequisites.
  const demo = await startDemo({ withMockProvider: true, scenarios: [demoCard], size: WINDOW });
  const { page } = demo.launched;
  try {
    const input = promptInput(page);
    await input.click();
    await input.fill(`${SPAWN_PROMPT_MARKER} ${DEMO_PROMPT_MARKER}`);
    await input.press("Enter");
    await expect(shownCard(page, DEMO_CARD_TITLE)).toBeVisible({ timeout: 45_000 });
    await showCard(page, DEMO_CARD_TITLE);
    const frame = body(page);
    const play = frame.locator("[data-inf-player-play]");
    await play.scrollIntoViewIfNeeded();
    await demo.record(
      "Press Play on the demo and watch it play once in the card",
      "window",
      async () => {
        await pressKey(play, "Enter");
        await expect
          .poll(async () => (await cardPlayerState(frame)).ended, { timeout: 15_000 })
          .toBe(true);
      },
    );
  } catch (error) {
    await demo.launched.close();
    throw error;
  }
  const files = await demo.finish({ dir: testInfo.outputPath("demo"), name: "card-demo-play" });

  // The host's own reading of it: a silent H.264 MP4 within the demo limits.
  const read = readDemoVideo(await readFile(files.recording));
  if (!read.ok) throw new Error(read.reason);
  // The whole window, in its own shape, fitted to the demo target with one side at its edge.
  expect(read.video.width / read.video.height).toBeCloseTo(WINDOW.width / WINDOW.height, 1);
  expect(
    Math.max(read.video.width / DEMO_TARGET.width, read.video.height / DEMO_TARGET.height),
  ).toBeCloseTo(1, 2);
  // The action's own length - a 3-second recording played once - plus its lead and tail.
  expect(read.video.durationMs).toBeGreaterThan(3_000);
  expect(read.video.durationMs).toBeLessThan(15_000);
  expect(readPicture(await readFile(files.poster))?.size).toEqual({
    width: read.video.width,
    height: read.video.height,
  });
  const manifest = JSON.parse(await readFile(files.manifest, "utf8"));
  expect(manifest).toMatchObject({ format: "mp4", durationMs: read.video.durationMs });
});

test("the demo plays again after the app restarts and from the card once it is closed, and says so once its recording is gone", async () => {
  test.setTimeout(180_000);
  const userDataDir = scratchDir("infinitary-card-demo-restart-");
  const mockProvider = await startMockProvider({ scenarios: [demoCard] });
  let app: LaunchedApp | undefined;
  const playFrom = async (page: Page, frame: FrameLocator) => {
    // Full screen opens the viewer playing when the card's player was playing.
    await pressKey(frame.locator("[data-inf-player-play]"), "Enter");
    await pressKey(frame.locator("[data-inf-player-full]"), "Enter");
    await expect(viewer(page)).toBeVisible();
    await expect
      .poll(async () => (await playerState(page)).time, { timeout: 15_000 })
      .toBeGreaterThan(0);
    await page.keyboard.press("Escape");
    await expect(viewer(page)).toHaveCount(0);
  };
  try {
    app = await launchApp({ reuseMockProvider: mockProvider, userDataDir });
    const input = promptInput(app.page);
    await input.click();
    await input.fill(`${SPAWN_PROMPT_MARKER} ${DEMO_PROMPT_MARKER}`);
    await input.press("Enter");
    await expect(shownCard(app.page, DEMO_CARD_TITLE)).toBeVisible({ timeout: 45_000 });
    await app.close();
    app = undefined;

    // The card comes back with the app, and its recording still plays from the task's folder.
    app = await launchApp({ reuseMockProvider: mockProvider, userDataDir });
    const { page } = app;
    await expect(shownCard(page, DEMO_CARD_TITLE)).toBeVisible({ timeout: 30_000 });
    await showCard(page, DEMO_CARD_TITLE);
    const card = (await page.evaluate(() => window.infinitary.cards.list())).find(
      (open) => open.title === DEMO_CARD_TITLE,
    );
    if (!card) throw new Error("the demo card did not come back");
    await playFrom(page, body(page));

    // INF-1879: ask its author to withdraw the offer; putting it away would keep it open.
    await expectCardSeen(page, DEMO_CARD_TITLE);
    await cardReply(page).field.fill(DEMO_WITHDRAW_MARKER);
    await cardReply(page).send.click();
    // The captain had seen it, so it stays ended until they close it (INF-3071).
    await closeEndedCard(page, DEMO_CARD_TITLE, { timeout: 30_000 });
    await expect
      .poll(async () => (await page.evaluate(() => window.infinitary.cards.list())).length)
      .toBe(0);
    await page.evaluate((id) => window.infinitary.cards.showPast(id), card.id);
    const past = page.locator(`[data-past-card="${card.id}"]`);
    await expect(past).toBeVisible();
    await playFrom(page, bodyIn(past));

    await app.close();
    app = undefined;

    // A recording that is gone leaves its poster and says so, with nothing to press.
    const dir = join(userDataDir, "crewmates", card.taskId ?? "", "cards");
    // e2e-fixture: mutation -- remove the saved demo to prove a missing recording is reported
    for (const name of await readdir(dir)) if (name.endsWith(".mp4")) await rm(join(dir, name));
    app = await launchApp({ reuseMockProvider: mockProvider, userDataDir });
    await app.page.evaluate((id) => window.infinitary.cards.showPast(id), card.id);
    const again = app.page.locator(`[data-past-card="${card.id}"]`);
    await expect(again).toBeVisible({ timeout: 30_000 });
    // The player cannot load it, so the card falls back to its poster and Play button.
    await clickInBody(bodyIn(again).getByRole("img", { name: DEMO_POSTER.alt }));
    await expect(viewer(app.page)).toBeVisible();
    await expect(viewer(app.page).locator("[data-demo-time]")).toHaveText(RECORDING_UNPLAYABLE);
    await expect(viewer(app.page).getByRole("button", { name: "Play" })).toBeDisabled();
    await expect(recording(app.page)).toHaveAttribute("poster", /^app-frame:\/\/images\//);
  } finally {
    await app?.close();
    await mockProvider.close();
  }
});
