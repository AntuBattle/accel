import { createHash } from "node:crypto";
import { rm } from "node:fs/promises";
import { FIRSTMATE_PICTURE_OWNER } from "@shared/cardPictures";
import { type AppPaths, crewmateCardPicturesDir } from "../paths";
import type { FirstmatePersonal } from "./firstmatePersonal";

/** The served sequences with the person's global personal text after them. */
export function withPersonal<Served extends { text: string; sha: string }>(
  served: Served,
  personal: FirstmatePersonal | undefined,
): Served {
  const added = personal?.text();
  if (!added) return served;
  const text = served.text ? `${served.text}\n\n${added}` : added;
  return { ...served, text, sha: createHash("sha256").update(text).digest("hex") };
}

/** Once a reset has forgotten the conversation, its evidence folder and kept pictures go too. */
export async function forgetFirstmateFiles<Refusals>(
  paths: AppPaths,
  forgotten: Promise<Refusals>,
): Promise<Refusals> {
  const refusals = await forgotten;
  await Promise.all([
    rm(paths.firstmateEvidenceDir, { recursive: true, force: true }),
    rm(crewmateCardPicturesDir(paths, FIRSTMATE_PICTURE_OWNER), { recursive: true, force: true }),
  ]);
  return refusals;
}
