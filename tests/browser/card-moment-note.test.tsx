import { cardNavigationParts } from "@shared/cardParts";
import { createRoot } from "react-dom/client";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { type CardNote, markNumbers, NOTE_COMMENT_LABEL } from "../../src/shared/cardNotes";
import { ANNOTATION_TITLE } from "../fixtures/cardAnnotations";
import { fakeBridge } from "./bridge";
import { seededHome } from "./freshHome";
import { bodyDrawn, stageAtRest } from "./stack";
import { openSize, openWindow } from "./window";

/**
 * Intent: the captain's ask to "make notes at certain points of the video". A frame of a
 * recording the viewer opens on for a note is marked by keys like any picture: N keeps the moment
 * alone, and the box tools keep it with a mark, both carrying the recording and the time in
 * milliseconds (docs/card-threads.md, "Noting a moment").
 */
const FRAME = { width: 1280, height: 720 };
const MOMENT = { at: 42_000, recording: "checkout demo" };

/** A real 1280 by 720 frame, drawn as a recording's frame is. */
function frameSource(): string {
  const canvas = document.createElement("canvas");
  canvas.width = FRAME.width;
  canvas.height = FRAME.height;
  const draw = canvas.getContext("2d");
  if (!draw) throw new Error("No canvas");
  draw.fillStyle = "#223";
  draw.fillRect(0, 0, FRAME.width, FRAME.height);
  draw.fillStyle = "#eee";
  draw.fillRect(40, 133, 47, 18);
  return canvas.toDataURL("image/png");
}

test("a frame of a recording is noted by keys: N keeps its moment alone, a box keeps it marked", async () => {
  const bridge = fakeBridge(await seededHome());
  await openSize();
  await openWindow(bridge);
  await bodyDrawn(ANNOTATION_TITLE);
  await stageAtRest();
  const { useShellStore } = await import("../../src/renderer/src/app/store");
  const { CardPictureViewer } = await import("../../src/renderer/src/cards/CardPictureViewer");
  await expect
    .poll(() => useShellStore.getState().cards.some((each) => each.title === ANNOTATION_TITLE))
    .toBe(true);
  const card = useShellStore.getState().cards.find((each) => each.title === ANNOTATION_TITLE);
  const part = card ? cardNavigationParts(card.body).at(-1) : undefined;
  if (!card || !part) throw new Error("missing saved annotation example");

  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  root.render(
    <CardPictureViewer
      title={ANNOTATION_TITLE}
      noteCardId={card.id}
      pointAt
      pictures={[
        {
          src: frameSource(),
          alt: MOMENT.recording,
          ...FRAME,
          part: part.start,
          moment: MOMENT,
        },
      ]}
      index={0}
      onClose={() => undefined}
    />,
  );
  const comment = page.getByRole("textbox", { name: NOTE_COMMENT_LABEL });
  const pressed = () =>
    document.querySelector("[data-viewer-point-at]")?.getAttribute("aria-pressed");
  await expect.poll(pressed).toBe("true");
  await expect
    .poll(() => document.querySelector<HTMLImageElement>("[data-picture-image]")?.complete)
    .toBe(true);

  // N notes the frame's moment with no mark: the whole frame's size and the time, nothing drawn.
  await userEvent.keyboard("n");
  await expect.element(comment).toBeVisible();
  const kept = useShellStore.getState().annotationPick?.note;
  expect(kept?.kind).toBe("recording");
  expect(kept?.place).toEqual({ ...FRAME, ...MOMENT, box: undefined });
  expect(kept?.place?.box).toBeUndefined();
  expect(kept?.place?.lines).toBeUndefined();

  // The words queue the note; its moment alone draws no mark on the frame.
  await userEvent.fill(comment, "Why this page?");
  await userEvent.keyboard("{Enter}");
  await expect.poll(() => useShellStore.getState().replyNotes[card.id]?.length).toBe(1);
  expect(document.querySelector("[data-picture-marks]")?.getAttribute("data-picture-marks")).toBe(
    "",
  );

  // The box tool marks the same frame: the keys move a box, Enter writes its note, and the
  // moment rides with the mark and takes the next number.
  await userEvent.click(
    document.querySelector<HTMLElement>("[data-viewer-point-at]") as HTMLElement,
  );
  await expect.poll(pressed).toBe("true");
  await userEvent.keyboard("{ArrowRight}{Enter}");
  await expect.element(comment).toBeVisible();
  const marked = useShellStore.getState().annotationPick?.note;
  expect(marked?.place).toMatchObject({ ...FRAME, ...MOMENT });
  expect(marked?.place?.box).toBeDefined();
  expect(
    markNumbers([...(useShellStore.getState().replyNotes[card.id] ?? []), marked as CardNote]),
  ).toEqual([1, 2]);

  await userEvent.keyboard("{Escape}");
  root.unmount();
  host.remove();
});
