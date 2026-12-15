import type { RecognizerRequest, RecognizerResponse } from "@shared/voiceRecognizer";
import { openVinoHandler } from "./whisper";

/**
 * The OpenVINO recognizer's entry (docs/architecture.md section 8, "The
 * OpenVINO engine"): Whisper on OpenVINO in an Electron utility process the
 * main process starts on the first recording and ends after three idle
 * minutes (`startOpenVinoRecognizer`), speaking the voice helper's protocol.
 *
 * The app's data folder arrives as the one argument; the runtime and the
 * weights are read from disk there, and OpenVINO writes its compiled-model
 * cache there. Audio arrives in messages and leaves as words; nothing here
 * opens a connection or writes the audio anywhere (D-13).
 * Entry-point only - it runs on load, so nothing imports it.
 */

const userDataDir = process.argv.length > 2 ? (process.argv.at(-1) ?? "") : "";

// This process never needs the network: refuse it before anything loads.
globalThis.fetch = () => Promise.reject(new Error("The voice helper has no network."));

type ParentPort = {
  postMessage: (message: RecognizerResponse) => void;
  on: (event: "message", listener: (event: { data: RecognizerRequest }) => void) => void;
};

const handle = openVinoHandler(userDataDir);

const parentPort = (process as unknown as { parentPort?: ParentPort }).parentPort;
parentPort?.on("message", ({ data }) => {
  void handle(data).then((response) => parentPort.postMessage(response));
});
