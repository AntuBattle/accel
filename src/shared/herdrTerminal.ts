import { z } from "zod";

/** The most one keystroke batch or paste may send the terminal in one request. */
export const HERDR_INPUT_MAX = 1 << 20;

/** A terminal's size in character cells. */
export const herdrSizeSchema = z.strictObject({
  cols: z.number().int().min(2).max(1000),
  rows: z.number().int().min(1).max(1000),
});
export type HerdrSize = z.infer<typeof herdrSizeSchema>;

/** What the terminal printed, for the card to draw. */
export const herdrDataSchema = z.strictObject({ id: z.string(), data: z.string() });
export type HerdrData = z.infer<typeof herdrDataSchema>;

/** The terminal's program ended: Close, or Herdr itself quitting. */
export const herdrExitSchema = z.strictObject({ id: z.string(), code: z.number().int() });
export type HerdrExit = z.infer<typeof herdrExitSchema>;
