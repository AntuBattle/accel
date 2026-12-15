// Times the OpenVINO recognizer on a real WAV clip, through the real entry in
// an Electron utility process: cold start (runtime load, model compile,
// warm-up), then warm transcriptions. A measuring tool, never shipped.
//
//   node accel/openvino/build-bench.mjs
//   pnpm exec electron accel/openvino/out/bench.mjs -- \
//     --user-data <dir> --wav <clip.wav> [--seconds 11] [--download] [--runs 3]
//
// --download fetches the pinned runtime (and any missing model file) into
// <dir> first, checksum-verified, as turning the engine on does.

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { RecognizerClient, WHISPER_SAMPLE_RATE } from "@shared/voiceRecognizer";
import { app } from "electron";
import { downloadOpenVino, openVinoAbility, startOpenVinoRecognizer } from "../../src/main/voice/openvino";

function flag(name: string): string | undefined {
  const at = process.argv.indexOf(`--${name}`);
  return at === -1 ? undefined : process.argv[at + 1];
}

/** 16 kHz mono PCM from a 16-bit PCM WAV, resampled linearly as the window's PCM worker does. */
function readWav(path: string, seconds?: number): Float32Array {
  const bytes = readFileSync(path);
  let offset = 12;
  let rate = 0;
  let channels = 1;
  let data: Buffer | null = null;
  while (offset + 8 <= bytes.length) {
    const id = bytes.toString("ascii", offset, offset + 4);
    const size = bytes.readUInt32LE(offset + 4);
    const body = bytes.subarray(offset + 8, offset + 8 + size);
    if (id === "fmt ") {
      if (body.readUInt16LE(14) !== 16) throw new Error("Only 16-bit PCM WAV is read.");
      channels = body.readUInt16LE(2);
      rate = body.readUInt32LE(4);
    } else if (id === "data") {
      data = body;
    }
    offset += 8 + size + (size % 2);
  }
  if (!data || !rate) throw new Error("No PCM data in the WAV file.");
  const frames = Math.floor(data.length / 2 / channels);
  const mono = new Float32Array(frames);
  for (let i = 0; i < frames; i++) {
    let sum = 0;
    for (let c = 0; c < channels; c++) sum += data.readInt16LE((i * channels + c) * 2);
    mono[i] = sum / channels / 32768;
  }
  const outLength = Math.floor((frames * WHISPER_SAMPLE_RATE) / rate);
  const out = new Float32Array(outLength);
  const step = rate / WHISPER_SAMPLE_RATE;
  for (let i = 0; i < outLength; i++) {
    const at = i * step;
    const low = Math.floor(at);
    const high = Math.min(low + 1, frames - 1);
    out[i] = (mono[low] ?? 0) + ((mono[high] ?? 0) - (mono[low] ?? 0)) * (at - low);
  }
  return seconds ? out.subarray(0, Math.min(out.length, seconds * WHISPER_SAMPLE_RATE)) : out;
}

async function main(): Promise<void> {
  const userDataDir = flag("user-data");
  const wav = flag("wav");
  if (!userDataDir || !wav) throw new Error("Pass --user-data <dir> and --wav <clip.wav>.");
  const seconds = flag("seconds") ? Number(flag("seconds")) : undefined;
  const runs = Number(flag("runs") ?? 3);
  if (process.argv.includes("--download")) {
    const started = performance.now();
    let shown = -1;
    await downloadOpenVino({
      userDataDir,
      onProgress: (fraction) => {
        const percent = Math.floor(fraction * 10) * 10;
        if (percent !== shown) console.log(`download ${percent}%`);
        shown = percent;
      },
    });
    console.log(`download+verify+unpack ${((performance.now() - started) / 1000).toFixed(1)} s`);
  }
  console.log("ability", JSON.stringify(await openVinoAbility({ userDataDir })));

  const audio = readWav(wav, seconds);
  console.log(`clip ${(audio.length / WHISPER_SAMPLE_RATE).toFixed(2)} s`);
  const entryPath = join(dirname(fileURLToPath(import.meta.url)), "openVinoRecognizer.mjs");
  const client = new RecognizerClient(startOpenVinoRecognizer({ userDataDir, entryPath }));
  for (const start of ["first start", "second start (compiled-model cache)"]) {
    let began = performance.now();
    await client.warmUp();
    console.log(`${start}: load+compile+warm-up ${(performance.now() - began).toFixed(0)} ms`);
    for (let run = 1; run <= runs; run++) {
      began = performance.now();
      const text = await client.transcribe(audio.slice());
      console.log(`  transcribe #${run}: ${(performance.now() - began).toFixed(0)} ms  ${JSON.stringify(text)}`);
    }
    client.release(new Error("restart"));
  }
}

app.whenReady().then(
  () => main().then(() => app.exit(0)),
  (error: unknown) => {
    console.error(error);
    app.exit(1);
  },
);
process.on("unhandledRejection", (error) => {
  console.error(error);
  app.exit(1);
});
