import type { Slot } from "@shared/modelSlots";
import { offeringKey } from "@shared/modelSlots";
import { encodeNewerModelAnswer } from "@shared/newerModel";
import { describe, expect, it } from "vitest";
import { setup } from "../../../tests/helpers/cardServiceHarness";
import { freshDatabase } from "../../../tests/helpers/database";
import { startNewerModelCards } from "../orchestrator/newerModelCards";
import { SettingsStore } from "../storage/settingsStore";
import { type AccountModels, ModelSlots } from "./modelSlots";

// Intent (INA-76): "new models from claude came out ... they should be
// dynamically fetched"; the chosen answer for a newer version of a placed
// model is "ask me on a card: you decide each time, but it waits for you".

const P = "anthropic-claude";
const OLD = "claude-opus-5-5";
const NEW = "claude-opus-5-6";
const FABLE = "claude-fable-5-2";
const key = (id: string) => offeringKey({ provider: P, id });

// The names and reasoning levels a runtime catalog gives these models.
const NAMES: Record<string, string> = {
  [FABLE]: "Fable 5.2",
  [OLD]: "Opus 5.5",
  [NEW]: "Opus 5.6",
  "claude-opus-5-7": "Opus 5.7",
  "claude-fable-5": "Fable 5",
};

const account = (ids: readonly string[], accountId = "acct-a"): AccountModels => ({
  accountId,
  accountLabel: accountId,
  providerId: P,
  models: ids.map((id) => ({
    provider: P,
    id,
    name: NAMES[id],
    reasoningCapabilities: { levels: ["low", "medium", "high", "xhigh", "max"] },
  })),
});

const BEFORE = [FABLE, OLD];
const AFTER = [FABLE, OLD, NEW];

/** The real slot record over an in-memory database, with one read of BEFORE. */
function build(first: AccountModels[] = [account(BEFORE)]) {
  const db = freshDatabase();
  const settings = new SettingsStore(db);
  let rows = first;
  let landed = true;
  const slots = new ModelSlots({
    settings,
    accounts: () => rows,
    quotaModels: () => undefined,
    canAnnounce: () => landed,
  });
  slots.reconcile();
  const read = (next: AccountModels[], fromAccount = true) => {
    rows = next;
    landed = fromAccount;
    return slots.reconcile();
  };
  const at = (id: string) => slots.slotsOf({ provider: P, id });
  return { slots, settings, read, at, close: () => db.close() };
}

describe("a newer version of a placed model", () => {
  it("waits in no level and asks, while the older one keeps its place", () => {
    const { slots, read, at } = build();
    expect(read([account(AFTER)])).toEqual([
      { providerId: P, id: NEW, asks: { from: [OLD], slots: ["high"] } },
    ]);
    expect(at(OLD)).toEqual(["high"]);
    expect(at(NEW)).toEqual([]);
    expect(slots.offers()).toEqual([
      expect.objectContaining({ key: key(NEW), from: [OLD], slots: ["high"], onlyOlder: [] }),
    ]);
  });

  it("takes the older one's levels and reasoning on replace, and says so on the board", () => {
    const { slots, read, at, settings } = build();
    slots.setSlotMembership(key(OLD), "medium", true);
    slots.setReasoning(key(OLD), "high", "max");
    slots.setReasoning(key(OLD), "medium", "low");
    read([account(AFTER)]);
    expect(slots.answerOffer(key(NEW), "replace")).toEqual({
      ref: { provider: P, id: NEW },
      from: [OLD],
      removed: [OLD],
      slots: ["high", "medium"].sort(byBoard),
    });
    expect(at(NEW)).toEqual(["high", "medium"].sort(byBoard));
    expect(at(OLD)).toEqual([]);
    expect(settings.getModelSlots().reasoning?.[key(NEW)]).toEqual({ high: "max", medium: "low" });
    expect(slots.view().models.find((row) => row.id === NEW)).toMatchObject({
      isNew: true,
      took: { model: "Opus 5.5", replaced: true },
    });
    expect(slots.offers()).toEqual([]);
  });

  it("joins the older one on keep both", () => {
    const { slots, read, at } = build();
    read([account(AFTER)]);
    expect(slots.answerOffer(key(NEW), "keep_both")?.removed).toEqual([]);
    expect(at(NEW)).toEqual(["high"]);
    expect(at(OLD)).toEqual(["high"]);
    expect(slots.view().models.find((row) => row.id === NEW)?.took).toEqual({
      model: "Opus 5.5",
      replaced: false,
    });
  });

  it("moves nothing on leave, and does not ask again", () => {
    const { slots, read, at } = build();
    read([account(AFTER)]);
    slots.answerOffer(key(NEW), "leave");
    expect([at(OLD), at(NEW)]).toEqual([["high"], []]);
    expect(read([account(AFTER)])).toEqual([]);
    expect(slots.offers()).toEqual([]);
  });

  it("keeps an older one that another account serves without the newer", () => {
    const { slots, read, at } = build([account(BEFORE), account(BEFORE, "acct-b")]);
    read([account(AFTER), account(BEFORE, "acct-b")]);
    expect(slots.offers()[0]?.onlyOlder).toEqual([OLD]);
    expect(slots.answerOffer(key(NEW), "replace")?.removed).toEqual([]);
    expect([at(OLD), at(NEW)]).toEqual([["high"], ["high"]]);
  });

  // The upstream merge's finding: Persistent is saved beside the level, so the
  // newer version read plain Max after either answer.
  it.each(["replace", "keep_both"] as const)("keeps a Persistent level on %s", (choice) => {
    const persistent = (row: AccountModels): AccountModels => ({
      ...row,
      models: row.models.map((model) => ({
        ...model,
        reasoningCapabilities: { levels: ["high", "max"], persistent: true },
      })),
    });
    const { slots, read } = build([persistent(account(BEFORE))]);
    slots.setReasoning(key(OLD), "high", "persistent");
    read([persistent(account(AFTER))]);
    slots.answerOffer(key(NEW), choice);
    expect(slots.persistentChoice({ provider: P, id: NEW }, "high")).toBe(true);
  });

  it("waits for the account's own read before asking", () => {
    const { slots, read } = build();
    expect(read([account(AFTER)], false)).toEqual([]);
    expect(slots.offers()).toEqual([]);
    expect(read([account(AFTER)])).toEqual([
      { providerId: P, id: NEW, asks: { from: [OLD], slots: ["high"] } },
    ]);
  });

  it("asks nothing when the older one is turned off, or when an older one is listed again", () => {
    const { slots, read } = build();
    slots.setSlotMembership(key(OLD), "high", false);
    read([account(AFTER)]);
    expect(slots.offers()).toEqual([]);
    read([account([...AFTER, "claude-fable-5"])]);
    expect(slots.offers()).toEqual([]);
  });

  it("asks nothing when another account brings a version older than the placed one", () => {
    const { slots, read } = build([account([FABLE, NEW])]);
    slots.setSlotMembership(key(NEW), "high", true);
    read([account([FABLE, NEW]), account([OLD], "acct-b")]);
    expect(slots.offers()).toEqual([]);
  });

  it("drops the question when the person places the newer one themselves", () => {
    const { slots, read } = build();
    read([account(AFTER)]);
    expect(slots.offers()).toHaveLength(1);
    slots.setSlotMembership(key(NEW), "low", true);
    expect(slots.offers()).toEqual([]);
    slots.setSlotMembership(key(NEW), "low", false);
    expect(slots.offers()).toEqual([]);
  });

  it("asks only about the newest when a still newer version arrives unanswered", () => {
    const { slots, read } = build();
    read([account(AFTER)]);
    read([account([...AFTER, "claude-opus-5-7"])]);
    expect(slots.offers().map((offer) => offer.ref.id)).toEqual(["claude-opus-5-7"]);
  });
});

describe("the newer version's card", () => {
  function cardsFor(built: ReturnType<typeof build>) {
    const { make } = setup();
    const service = make();
    const notes: string[] = [];
    const cards = startNewerModelCards({
      slots: built.slots,
      cards: service.hostCards,
      note: (line) => notes.push(line.text),
    });
    const up = () => service.hostCards.hostCardsStarting("card-newer-model-");
    return { service, cards, notes, up };
  }

  it("goes up once per arrival with replace, keep both and leave, and a click answers it", () => {
    const built = build();
    const { cards, notes, up, service } = cardsFor(built);
    expect(up()).toEqual([]);
    built.read([account(AFTER)]);
    const [card] = up();
    expect(card?.title).toContain("Opus 5.6");
    expect(card?.actions.map((action) => action.id)).toEqual(["replace", "keep-both", "leave"]);
    built.read([account(AFTER)]);
    expect(up()).toHaveLength(1);
    cards.answer(encodeNewerModelAnswer({ key: key(NEW), choice: "replace" }));
    expect(built.at(NEW)).toEqual(["high"]);
    expect(up()).toEqual([]);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toContain("Opus 5.5");
    service.dispose();
  });

  it("offers no replace when another account still needs the older one", () => {
    const built = build([account(BEFORE), account(BEFORE, "acct-b")]);
    const { up, service } = cardsFor(built);
    built.read([account(AFTER), account(BEFORE, "acct-b")]);
    const [card] = up();
    expect(card?.title).toBe("Add Opus 5.6 beside Opus 5.5?");
    expect(card?.actions.map((action) => action.id)).toEqual(["keep-both", "leave"]);
    service.dispose();
  });

  it("is withdrawn when the question is answered in Settings", () => {
    const built = build();
    const { up, service } = cardsFor(built);
    built.read([account(AFTER)]);
    expect(up()).toHaveLength(1);
    built.slots.setSlotMembership(key(NEW), "high", true);
    expect(up()).toEqual([]);
    service.dispose();
  });

  it("is not raised again after the person puts it away", () => {
    const built = build();
    const { up, service } = cardsFor(built);
    built.read([account(AFTER)]);
    expect(up()).toHaveLength(1);
    service.hostCards.withdrawHostCard(up()[0]?.id ?? "", "put-away");
    built.read([account(AFTER)]);
    expect(up()).toEqual([]);
    service.dispose();
  });
});

// The rules that must hold whatever order reads, hand edits and clicks come
// in, checked over every sequence up to DEPTH events on the real slot record.
describe("every order of reads, edits and clicks", () => {
  const DEPTH = 4;
  const EVENTS = [
    "read",
    "read-shipped",
    "read-older-only-elsewhere",
    "older-off",
    "older-on",
    "newer-on",
    "newer-off",
    "replace",
    "keep-both",
    "leave",
  ] as const;

  function sequences(length: number): (typeof EVENTS)[number][][] {
    if (length === 0) return [[]];
    return sequences(length - 1).flatMap((rest) => EVENTS.map((event) => [...rest, event]));
  }

  it("only a click or the person's own edit moves a model", { timeout: 120_000 }, () => {
    const broken: string[] = [];
    let cases = 0;
    for (const sequence of sequences(DEPTH)) {
      cases++;
      const { slots, read, at, close } = build();
      let olderElsewhere = false;
      for (const [index, event] of sequence.entries()) {
        const before = { older: at(OLD), newer: at(NEW) };
        const open = slots.offers().length > 0;
        const fail = (rule: string) =>
          broken.push(`${rule}: ${sequence.slice(0, index + 1).join(", ")}`);
        if (event === "read" || event === "read-shipped") {
          olderElsewhere = false;
          read([account(AFTER)], event === "read");
          if (!same(at(OLD), before.older) || !same(at(NEW), before.newer)) fail("a read moved");
          if (event === "read-shipped" && !open && slots.offers().length > 0)
            fail("the shipped list asked");
        } else if (event === "read-older-only-elsewhere") {
          olderElsewhere = true;
          read([account(AFTER), account(BEFORE, "acct-b")]);
          if (!same(at(OLD), before.older) || !same(at(NEW), before.newer)) fail("a read moved");
        } else if (event === "older-off" || event === "older-on") {
          slots.setSlotMembership(key(OLD), "high", event === "older-on");
        } else if (event === "newer-on" || event === "newer-off") {
          slots.setSlotMembership(key(NEW), "high", event === "newer-on");
        } else {
          const choice = event === "keep-both" ? "keep_both" : event;
          slots.answerOffer(key(NEW), choice);
          if (!open || choice === "leave") {
            if (!same(at(OLD), before.older) || !same(at(NEW), before.newer))
              fail("a click with nothing to move moved");
            continue;
          }
          if (!before.older.every((slot) => at(NEW).includes(slot)))
            fail("the newer one missed a level");
          const stays = choice === "keep_both" || olderElsewhere;
          if (!same(at(OLD), stays ? before.older : [])) fail("the older one");
        }
      }
      // Each copy holds megabytes of native memory, which only close() frees.
      close();
    }
    expect(cases).toBe(EVENTS.length ** DEPTH);
    expect(broken.slice(0, 5)).toEqual([]);
  });
});

function byBoard(a: string, b: string): number {
  const order: readonly string[] = ["premium", "high", "medium", "low"] satisfies Slot[];
  return order.indexOf(a) - order.indexOf(b);
}

function same(a: readonly Slot[], b: readonly Slot[]): boolean {
  return a.join() === b.join();
}
