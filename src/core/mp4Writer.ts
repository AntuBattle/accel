/**
 * Writes one silent H.264 demo as a plain, non-fragmented MP4 whose index
 * comes first (`+faststart`), in the shape `readDemoVideo` reads
 * (`./videoFormat`, docs/card-authoring.md "Demo recordings"): one video
 * track, one chunk holding every sample, no B-frames. Pure and
 * dependency-free: the encoder gives it the `avcC` record and the samples
 * in the length-prefixed form an `avc` configuration yields.
 */

export type DemoSample = {
  /** One picture in length-prefixed (AVCC) form. */
  data: Uint8Array;
  key: boolean;
};

export type DemoMp4Input = {
  width: number;
  height: number;
  /** The constant frame rate: every sample lasts one frame. */
  fps: number;
  /** The encoder's `AVCDecoderConfigurationRecord`. */
  avcC: Uint8Array;
  samples: readonly DemoSample[];
};

/** Ticks a second in the track; a multiple of 24, 25 and 30, so each frame lasts a whole count. */
const TIMESCALE = 6000;

function u32(value: number): Buffer {
  const out = Buffer.alloc(4);
  out.writeUInt32BE(value >>> 0);
  return out;
}

function u16(value: number): Buffer {
  const out = Buffer.alloc(2);
  out.writeUInt16BE(value);
  return out;
}

function box(type: string, ...parts: Buffer[]): Buffer {
  const body = Buffer.concat(parts);
  return Buffer.concat([u32(8 + body.length), Buffer.from(type, "latin1"), body]);
}

/** A full box: a version byte and 24 bits of flags before its fields. */
function full(type: string, flags: number, ...parts: Buffer[]): Buffer {
  return box(type, u32(flags), ...parts);
}

/** The unity transformation matrix every header holds. */
const MATRIX = Buffer.concat(
  [0x00010000, 0, 0, 0, 0x00010000, 0, 0, 0, 0x40000000].map((value) => u32(value)),
);

export function writeDemoMp4(input: DemoMp4Input): Buffer {
  const { width, height, samples } = input;
  if (samples.length < 1) throw new Error("a recording needs at least one picture");
  if (!Number.isInteger(input.fps) || input.fps < 1 || TIMESCALE % input.fps !== 0) {
    throw new Error("the frame rate must divide 6000 a second");
  }
  const frameTicks = TIMESCALE / input.fps;
  const mediaTicks = frameTicks * samples.length;
  const movieMs = Math.round((mediaTicks * 1000) / TIMESCALE);
  const keys = samples.flatMap((sample, index) => (sample.key ? [index + 1] : []));
  if (keys[0] !== 1) throw new Error("a recording must start on a key picture");

  const ftyp = box("ftyp", Buffer.from("isom"), u32(512), Buffer.from("isomiso2avc1mp41"));

  const mvhd = full(
    "mvhd",
    0,
    u32(0),
    u32(0),
    u32(1000),
    u32(movieMs),
    u32(0x00010000),
    u16(0x0100),
    Buffer.alloc(10),
    MATRIX,
    Buffer.alloc(24),
    u32(2),
  );
  const tkhd = full(
    "tkhd",
    3,
    u32(0),
    u32(0),
    u32(1),
    u32(0),
    u32(movieMs),
    Buffer.alloc(8),
    u16(0),
    u16(0),
    u16(0),
    u16(0),
    MATRIX,
    u32(width << 16),
    u32(height << 16),
  );
  const mdhd = full(
    "mdhd",
    0,
    u32(0),
    u32(0),
    u32(TIMESCALE),
    u32(mediaTicks),
    u16(0x55c4),
    u16(0),
  );
  const hdlr = full(
    "hdlr",
    0,
    u32(0),
    Buffer.from("vide"),
    Buffer.alloc(12),
    Buffer.from("VideoHandler\0"),
  );
  const vmhd = full("vmhd", 1, Buffer.alloc(8));
  const dinf = box("dinf", full("dref", 0, u32(1), full("url ", 1)));

  const avc1 = box(
    "avc1",
    Buffer.alloc(6),
    u16(1),
    Buffer.alloc(16),
    u16(width),
    u16(height),
    u32(0x00480000),
    u32(0x00480000),
    u32(0),
    u16(1),
    Buffer.alloc(32),
    u16(0x18),
    u16(0xffff),
    box("avcC", Buffer.from(input.avcC)),
  );
  const stsd = full("stsd", 0, u32(1), avc1);
  const stts = full("stts", 0, u32(1), u32(samples.length), u32(frameTicks));
  const stss = full("stss", 0, u32(keys.length), ...keys.map((key) => u32(key)));
  const stsc = full("stsc", 0, u32(1), u32(1), u32(samples.length), u32(1));
  const stsz = full(
    "stsz",
    0,
    u32(0),
    u32(samples.length),
    ...samples.map((s) => u32(s.data.length)),
  );

  /** The moov for a given offset of the media data; its size does not depend on that offset. */
  const moov = (offset: number): Buffer =>
    box(
      "moov",
      mvhd,
      box(
        "trak",
        tkhd,
        box(
          "mdia",
          mdhd,
          hdlr,
          box(
            "minf",
            vmhd,
            dinf,
            box("stbl", stsd, stts, stss, stsc, stsz, full("stco", 0, u32(1), u32(offset))),
          ),
        ),
      ),
    );

  const moovSize = moov(0).length;
  const dataSize = samples.reduce((sum, sample) => sum + sample.data.length, 0);
  // The one chunk starts after both boxes and the media box's own header.
  const offset = ftyp.length + moovSize + 8;
  if (offset + dataSize > 0xffffffff) throw new Error("the recording is too large for one MP4");
  const mdat = Buffer.concat([
    u32(8 + dataSize),
    Buffer.from("mdat"),
    ...samples.map((sample) => Buffer.from(sample.data)),
  ]);
  return Buffer.concat([ftyp, moov(offset), mdat]);
}
