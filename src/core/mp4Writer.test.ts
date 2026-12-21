import { describe, expect, it } from "vitest";
import { MOVING_BOX, movingBoxBytes, takeSamples } from "../../tests/helpers/mp4Fixture";
import { type DemoSample, writeDemoMp4 } from "./mp4Writer";
import { boxes, readDemoVideo } from "./videoFormat";

describe("writeDemoMp4", () => {
  const real = takeSamples(movingBoxBytes());

  it("writes the real recording's pictures as an MP4 a demo check accepts, with its index first", () => {
    const out = writeDemoMp4({ ...MOVING_BOX, fps: 24, ...real });
    expect(readDemoVideo(out)).toEqual({
      ok: true,
      video: { ...MOVING_BOX, profile: "High", sound: false },
    });
    const top = boxes(out, 0, out.length).map((box) => box.type);
    expect(top).toEqual(["ftyp", "moov", "mdat"]);
  });

  it("keeps every sample's bytes in order inside the media data", () => {
    const out = writeDemoMp4({ ...MOVING_BOX, fps: 24, ...real });
    const again = takeSamples(out);
    expect(again.samples.map((s) => Buffer.from(s.data).toString("hex"))).toEqual(
      real.samples.map((s) => Buffer.from(s.data).toString("hex")),
    );
    expect(again.samples.filter((s) => s.key).length).toBe(
      real.samples.filter((s) => s.key).length,
    );
  });

  it("states a duration of one frame for each picture, at any listed rate", () => {
    const three = real.samples.slice(0, 3);
    const out = writeDemoMp4({ width: 480, height: 270, fps: 30, avcC: real.avcC, samples: three });
    const read = readDemoVideo(out);
    expect(read.ok && read.video.frames).toBe(3);
    expect(read.ok && read.video.durationMs).toBe(100);
  });

  it("refuses a recording with no pictures, or one that does not begin on a key picture", () => {
    expect(() => writeDemoMp4({ ...MOVING_BOX, fps: 24, avcC: real.avcC, samples: [] })).toThrow(
      /at least one picture/,
    );
    const second = real.samples.find((s) => !s.key) as DemoSample;
    expect(() =>
      writeDemoMp4({ ...MOVING_BOX, fps: 24, avcC: real.avcC, samples: [second] }),
    ).toThrow(/key picture/);
  });

  it("writes a recording past a change story demo's 30 seconds that holds to a longer cap only when given one", () => {
    // 31 seconds at 24 a second from the real recording's pictures, repeated: structure, not picture, is read.
    const samples = Array.from(
      { length: 31 * 24 },
      (_, i) => real.samples[i % real.samples.length] as DemoSample,
    );
    const out = writeDemoMp4({ ...MOVING_BOX, fps: 24, avcC: real.avcC, samples });
    const refused = readDemoVideo(out);
    expect(!refused.ok && refused.reason).toMatch(/runs 31\.0 seconds: a demo runs at most 30/);
    const longer = readDemoVideo(out, { maxSeconds: 600 });
    expect(longer.ok && longer.video.durationMs).toBe(31_000);
  });
});
