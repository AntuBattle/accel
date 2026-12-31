import { z } from "zod";

/** The click on a newer version's card (docs/model-lists.md, "A newer version"). */
const newerModelAnswerSchema = z.object({
  key: z.string().min(1),
  choice: z.enum(["replace", "keep_both", "leave"]),
});
export type NewerModelAnswer = z.infer<typeof newerModelAnswerSchema>;
export type NewerModelChoice = NewerModelAnswer["choice"];

export function encodeNewerModelAnswer(answer: NewerModelAnswer): string {
  return JSON.stringify(answer);
}

export function decodeNewerModelAnswer(arg: string | undefined): NewerModelAnswer | undefined {
  if (!arg) return undefined;
  try {
    return newerModelAnswerSchema.safeParse(JSON.parse(arg)).data;
  } catch {
    return undefined;
  }
}
