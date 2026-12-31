import { formatList } from "@shared/i18n/format";
import { providerLabel } from "@shared/modelSlots";
import { decodeNewerModelAnswer } from "@shared/newerModel";
import { modelTookLine } from "../routing/modelNews";
import type { ModelSlots } from "../routing/modelSlots";
import type { HostCardStack } from "./hostCardStack";
import { NEWER_MODEL_CARD_PREFIX, newerModelCard } from "./hostCards";

/**
 * The cards asking whether a newer version of a model takes an older one's
 * levels (docs/model-lists.md, "A newer version"): one per open question,
 * following the slot record, and the click that answers one.
 */
export function startNewerModelCards(options: {
  slots: Pick<ModelSlots, "watchOffers" | "offers" | "markAsked" | "answerOffer" | "nameOf">;
  cards: Pick<HostCardStack, "raiseHostCard" | "withdrawHostCard" | "hostCardsStarting">;
  /** One note on the feed. */
  note: (line: ReturnType<typeof modelTookLine>) => void;
}): { answer: (arg: string | undefined) => void } {
  const { slots, cards, note } = options;
  const names = (provider: string, ids: readonly string[]) =>
    formatList(ids.map((id) => slots.nameOf({ provider, id })));

  slots.watchOffers(() => {
    const up = new Map(
      cards.hostCardsStarting(NEWER_MODEL_CARD_PREFIX).map((card) => [card.id, card]),
    );
    for (const offer of slots.offers()) {
      const { provider, id } = offer.ref;
      const card = newerModelCard({
        key: offer.key,
        provider: providerLabel(provider),
        model: slots.nameOf(offer.ref),
        older: names(provider, offer.from),
        levels: offer.slots,
        ...(offer.onlyOlder.length > 0 ? { onlyOlder: names(provider, offer.onlyOlder) } : {}),
        replaces: offer.onlyOlder.length < offer.from.length,
        ids: { model: id, older: offer.from },
      });
      const shown = up.get(card.id);
      up.delete(card.id);
      // One the person put away is not raised again; one still up follows its words.
      if (offer.asked && (!shown || (shown.title === card.title && shown.body === card.body)))
        continue;
      cards.raiseHostCard(card);
      if (!offer.asked) slots.markAsked(offer.key);
    }
    for (const id of up.keys()) cards.withdrawHostCard(id, "newer-model-answered");
  });

  return {
    answer: (arg) => {
      const answer = decodeNewerModelAnswer(arg);
      const taken = answer && slots.answerOffer(answer.key, answer.choice);
      if (!answer || !taken || answer.choice === "leave") return;
      const replaced = taken.removed.length > 0;
      const older = names(taken.ref.provider, replaced ? taken.removed : taken.from);
      note(modelTookLine(slots.nameOf(taken.ref), older, taken.slots, replaced));
    },
  };
}
