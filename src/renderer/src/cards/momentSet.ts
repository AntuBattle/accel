import type { FramePicture } from "@shared/plugins/bridge";
import type { ViewerDemo, ViewerMoment } from "../design/cards/PictureViewer";
import { recordingFrame } from "./recordingFrame";

/** A picture of the viewer's set that is a frame of a recording, with the moment it shows. */
export type MomentPicture = FramePicture & { moment?: ViewerMoment | undefined };

/**
 * The set the viewer opens to note a moment of a recording (docs/card-threads.md, "Noting a
 * moment"): the one frame the recording shows at `atMs`, named by its part and which of the part's
 * pictures it is, as the card's poster was. Undefined where the window cannot draw the frame, so
 * the caller falls back to the recording itself.
 */
export async function momentSet(
  demo: ViewerDemo,
  poster: FramePicture,
  atMs: number,
): Promise<{ index: number; pictures: MomentPicture[] } | undefined> {
  const frame = await recordingFrame(demo.src, atMs);
  if (!frame) return undefined;
  return {
    index: 0,
    pictures: [
      {
        src: frame.src,
        alt: demo.caption || poster.alt,
        width: frame.width,
        height: frame.height,
        ...(demo.part !== undefined ? { part: demo.part } : {}),
        ...(demo.of !== undefined ? { of: demo.of } : {}),
        moment: { at: atMs, recording: demo.caption || poster.alt },
      },
    ],
  };
}
