import type { StartRecognizer } from "@shared/voiceRecognizer";
import { recognizerProcessStarter } from "../voiceHelper";

export { type OpenVinoAbility, openVinoAbility } from "./ability";
export { downloadOpenVino } from "./install";

/**
 * Starts the OpenVINO recognizer (`./openVinoEntry.ts`, built as
 * out/main/openVinoRecognizer.js) in a utility process, speaking the same
 * protocol as the voice helper; hold it in a `RecognizerClient`.
 */
export function startOpenVinoRecognizer(options: {
  userDataDir: string;
  entryPath: string;
}): StartRecognizer {
  return recognizerProcessStarter(options.entryPath, [options.userDataDir]);
}
