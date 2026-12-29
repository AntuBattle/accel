import type { PanelFeature, PanelTaskRow } from "@infinitary/contracts";
import * as m from "./messages.generated";

/** The Features panel's words for a feature, from one owner for the rail and the card. */

export function stateWords(feature: PanelFeature): string {
  switch (feature.state) {
    case "interview":
      return m.featuresPanelInterview();
    case "spec_ready":
      return m.featuresPanelSpecReady();
    case "building":
      return m.featuresPanelBuilding({
        done: String(feature.done ?? 0),
        total: String(feature.total ?? 0),
      });
    case "built":
      return m.featuresPanelBuilt();
    case "kept":
      return m.featuresPanelKept();
  }
}

/** Whether a task waits on the captain: a card of theirs, a saved answer, or its crewmate's word. */
export function rowWaits(row: PanelTaskRow): boolean {
  return Boolean(
    row.waitingCardId || row.minimizedCardId || row.answerNoteId || row.captainWait,
  );
}

/** Whether a feature, or any task under it, waits on the captain. */
export function featureWaits(feature: PanelFeature, rows: PanelTaskRow[] | null): boolean {
  const ids = new Set([feature.id, ...feature.tasks.map((task) => task.id)]);
  return (rows ?? []).some((row) => ids.has(row.id) && rowWaits(row));
}

export function toneOf(feature: PanelFeature, waits: boolean) {
  if (waits) return "captain" as const;
  if (feature.state === "built") return "ok" as const;
  if (feature.state === "building") return "busy" as const;
  if (feature.state === "kept") return "idle" as const;
  return "ring" as const;
}
