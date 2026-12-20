import { createHmac, randomBytes } from "node:crypto";
import { fencedAnswer } from "@shared/outsideData";

/**
 * The label a command's output carries when it reaches the first mate: what
 * a command prints, such as a merge request's text, is words anyone can
 * write (docs/integrations.md, "Data from outside").
 */
export const SHELL_OUTPUT_LABEL = "shell-output";

const FENCE_BYTES = 8;

/** Drawn once per process, so a fence value cannot be known by whoever wrote the words. */
const SECRET = randomBytes(32);
/** When this process started fencing output: the marks' read time, the same on every render. */
const READ_AT = Date.now();

/**
 * A command's output as one answer between the outside-data marks. The fence
 * value is a keyed digest of the words and the call or job they came from,
 * so the tool's answer, a job's receipt and its exit wake that carry the same
 * words render them the same each time they are served.
 */
export function shellOutputAnswer(words: string, key: string): string {
  const value = createHmac("sha256", SECRET)
    .update(key)
    .update("\0")
    .update(words)
    .digest("hex")
    .slice(0, FENCE_BYTES * 2);
  return fencedAnswer(words, { label: SHELL_OUTPUT_LABEL, value, at: READ_AT });
}
