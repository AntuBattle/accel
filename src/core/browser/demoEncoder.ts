import type { DemoSample } from "../mp4Writer";

/**
 * The host's H.264 encoder for a browser recording
 * (docs/task-browser.md, "Recording a demo"): the pictures of a page go in
 * as JPEGs and come out as encoded samples, which the core writes as an MP4
 * (`../mp4Writer`). The core stays free of Electron, so the host hands this
 * in, as it does the media probe.
 */

export type DemoEncodeFinished =
  | {
      ok: true;
      width: number;
      height: number;
      /** The encoder's `AVCDecoderConfigurationRecord`. */
      avcC: Uint8Array;
      samples: DemoSample[];
      /** A PNG of one picture of the recording, at its size. */
      poster: Uint8Array;
    }
  | { ok: false; reason: string };

export type DemoEncodeSession = {
  /**
   * The next frame of the recording: this JPEG, or with none the one before
   * again. Frames are encoded in the order given; the session never reads
   * a clock.
   */
  push: (jpeg?: Uint8Array) => void;
  /** Ends the recording and answers its samples, or why none came out. */
  finish: () => Promise<DemoEncodeFinished>;
  /** Drops the recording without an answer. */
  abort: () => void;
};

export type DemoEncoder = {
  /**
   * Opens a session whose pictures are `width` × `height` (even numbers)
   * at `fps`, or says why this computer cannot encode H.264.
   */
  start: (input: {
    width: number;
    height: number;
    fps: number;
  }) => Promise<{ ok: true; session: DemoEncodeSession } | { ok: false; reason: string }>;
};
