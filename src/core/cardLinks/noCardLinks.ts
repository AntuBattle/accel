import type {
  CardLinkInput,
  CardLinkInputCounts,
  CardLinkNoteRemoved,
} from "@shared/cardLinkInput";
import {
  CARD_LINK_ALLOWANCE,
  type CardLinkEndResult,
  type CardLinkResult,
  type CardLinksView,
  type CardShareState,
  type SharePreviewResult,
} from "@shared/cardLinks";

/**
 * The answers to upstream's card-link channels. This build sends no card to a share service; the channels stay so an
 * Infinitary phone or computer that pairs with it is told so, and offers no Share.
 */
const refused = { ok: false, refusal: "disabled" } as const;

export const noCardLinks = {
  view: (): CardLinksView => ({
    disabled: true,
    links: [],
    allowance: { inUse: 0, ...CARD_LINK_ALLOWANCE },
  }),
  cardState: (): CardShareState => ({ shareable: false, closed: false }),
  preview: (): SharePreviewResult => refused,
  change: (): CardLinkResult => refused,
  end: (): CardLinkEndResult => refused,
  inputCounts: (): CardLinkInputCounts => ({ cards: [] }),
  input: (cardId: string): CardLinkInput => ({
    cardId,
    votes: 0,
    notes: 0,
    questions: [],
    buttons: [],
    earlierVotes: [],
    now: [],
    earlier: [],
  }),
  removeNote: (): CardLinkNoteRemoved => ({ ok: false, refusal: "unavailable" }),
};
