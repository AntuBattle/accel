import { windowFrameText } from "@shared/browserFrames";

/**
 * The frame of a card's recording at a moment (docs/card-threads.md, "Noting a moment"): the
 * window plays the recording in a player of its own, seeks to the moment, and draws the frame at
 * the recording's own size. The frame scheme's media host answers the window with the access a
 * drawing surface needs (`readableByWindow`, `frameProtocol.ts`), so the frame is the window's to
 * read; the picture it makes is a `data:` address, the window's own, which a marked picture is
 * drawn from at the send as a picture's is (`markedPictures.ts`).
 */

/** How long the window waits on a recording to load and show a frame before it gives up. */
export const RECORDING_FRAME_WAIT_MS = 15_000;

export type RecordingFrame = { src: string; width: number; height: number };

/** The frame shown at `atMs` of the recording at `src`, or undefined where it cannot be drawn. */
export function recordingFrame(src: string, atMs: number): Promise<RecordingFrame | undefined> {
  return new Promise((resolve) => {
    const video = document.createElement("video");
    // Anonymous, so the answer's access header makes its pixels the window's to read.
    video.crossOrigin = "anonymous";
    video.muted = true;
    video.preload = "auto";
    const finish = (frame?: RecordingFrame) => {
      window.clearTimeout(timer);
      video.removeAttribute("src");
      video.load();
      resolve(frame);
    };
    const timer = window.setTimeout(() => finish(), RECORDING_FRAME_WAIT_MS);
    video.addEventListener("error", () => finish(), { once: true });
    video.addEventListener(
      "loadedmetadata",
      () => {
        const length = Number.isFinite(video.duration) ? video.duration : 0;
        video.addEventListener(
          "seeked",
          () => {
            const { videoWidth: width, videoHeight: height } = video;
            const canvas = document.createElement("canvas");
            canvas.width = width;
            canvas.height = height;
            const context = canvas.getContext("2d");
            if (!context || width === 0 || height === 0) return finish();
            try {
              context.drawImage(video, 0, 0, width, height);
              finish({ src: canvas.toDataURL("image/png"), width, height });
            } catch {
              finish();
            }
          },
          { once: true },
        );
        // A moment at the very end is the last frame the recording holds.
        video.currentTime = length > 0 ? Math.min(atMs / 1000, Math.max(0, length - 0.001)) : 0;
      },
      { once: true },
    );
    video.src = windowFrameText(src);
  });
}
