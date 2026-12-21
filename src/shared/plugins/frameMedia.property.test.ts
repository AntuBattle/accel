import { describe, expect, it } from "vitest";
import { cardMediaUrl, cardPictureUrl } from "../cardPictures";
import { cardRecordingSources, frameCsp } from "./containment";

/**
 * The captain's INA-22 decision, as the in-card player's plan states it: a
 * card's frame plays its own recordings and nothing else, so no card's body
 * can make its frame load another card's recording, a picture as media, a
 * network address or a whole scheme. The rule: "a card frame loads only its
 * own body's recordings". Checked as a property over bodies built from the
 * shapes real bodies and hostile ones take, from a fixed seed.
 */

/** A small seeded generator, so a failure names the same body every run. */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

const hex = (next: () => number) =>
  Array.from({ length: 32 }, () => Math.floor(next() * 16).toString(16)).join("");
const task = (next: () => number) => `crew${Math.floor(next() * 90 + 10)}`;

/** The address of a recording in the form a verified body carries. */
const own = (next: () => number) => cardMediaUrl(`${task(next)}-${hex(next)}`, "mp4");

/** What a hostile body writes where a recording belongs: none is a minted MP4 address. */
function hostile(next: () => number): string {
  const id = `${task(next)}-${hex(next)}`;
  return [
    "https://example.com/a.mp4",
    "http://127.0.0.1:8080/a.mp4",
    "app-frame://media/",
    "app-frame://media/../images/x.mp4",
    "app-frame://media/a.mp4",
    "app-frame://*",
    "app-frame:",
    "*",
    "data:video/mp4;base64,AAAA",
    "blob:app-frame://media/x",
    `app-frame://images/${id}.png`,
    cardPictureUrl(id, "png"),
    cardMediaUrl(id, "gif"),
    cardMediaUrl(id, "m4a"),
    `${cardMediaUrl(id, "mp4")}?x=1`,
    `${cardMediaUrl(id, "mp4")} https://example.com`,
    `app-frame://media/${id}.mp4;`,
    `APP-FRAME://media/${id}.mp4`,
  ][Math.floor(next() * 18)] as string;
}

function bodyOf(next: () => number): { html: string; mine: string[] } {
  const mine: string[] = [];
  let html = "<h3>After</h3><p>It works.</p>";
  for (let part = Math.floor(next() * 5); part > 0; part--) {
    if (next() < 0.5) {
      const src = own(next);
      mine.push(src);
      html += `<figure data-inf-demo="${src}" data-inf-demo-duration="9000"><img src="${cardPictureUrl(`t-${hex(next)}`, "png")}" alt="a"><figcaption>c</figcaption></figure>`;
    } else {
      html += `<figure data-inf-demo="${hostile(next)}"><img alt="a"><figcaption>c</figcaption></figure>`;
    }
    if (next() < 0.3) html += `<img src="${hostile(next)}"><a href="${hostile(next)}">x</a>`;
    // Another card's real address written where no figure carries it: prose, a comment, a script, a quoted attribute of any element, or a text-only element (textarea, title).
    if (next() < 0.4) {
      const decoy = own(next);
      html += [
        `<p>data-inf-demo="${decoy}"</p>`,
        `<!-- <figure data-inf-demo="${decoy}"> -->`,
        `<script>var h = '<figure data-inf-demo="${decoy}">';</script>`,
        `<figure title='<figure data-inf-demo="${decoy}">'><img alt="a"></figure>`,
        `<div title="<figure data-inf-demo='${decoy}'>">x</div>`,
        `<a href="#" aria-label='<figure data-inf-demo="${decoy}"></figure>'>x</a>`,
        `<textarea><figure data-inf-demo="${decoy}"></figure></textarea>`,
        `<title><figure data-inf-demo="${decoy}"></figure></title>`,
      ][Math.floor(next() * 8)];
    }
  }
  return { html, mine };
}

/** The sources `media-src` names in a policy, or none when it has no such directive. */
function mediaSources(csp: string): string[] {
  const directive = csp.split(";").find((part) => part.trim().startsWith("media-src "));
  return directive ? directive.trim().split(/\s+/).slice(1) : [];
}

describe("a card frame's media sources", () => {
  it("name exactly the recordings its own body names, whatever else the body carries", () => {
    const next = seeded(20260918);
    for (let round = 0; round < 400; round++) {
      const { html, mine } = bodyOf(next);
      const sources = cardRecordingSources(html);
      expect([...sources].sort()).toEqual([...new Set(mine)].sort());
      const csp = frameCsp([], undefined, sources);
      expect(mediaSources(csp).sort()).toEqual([...new Set(mine)].sort());
      // Every source is one exact address: never a scheme, a host, a path or a pattern.
      for (const source of mediaSources(csp)) {
        expect(source).toMatch(/^app-frame:\/\/media\/[A-Za-z0-9_-]{1,64}-[0-9a-f]{32}\.mp4$/);
      }
      // Without a recording the policy has no media source at all, as a frame's always had none.
      expect(csp.includes("media-src")).toBe(mine.length > 0);
    }
  });

  it("never admit another card's recording", () => {
    const next = seeded(7);
    for (let round = 0; round < 200; round++) {
      const a = bodyOf(next);
      const b = bodyOf(next);
      const csp = frameCsp([], undefined, cardRecordingSources(a.html));
      const allowed = new Set(mediaSources(csp));
      for (const other of b.mine) {
        if (!a.mine.includes(other)) expect(allowed.has(other)).toBe(false);
      }
    }
  });

  it("are refused when a caller hands the policy anything but a minted MP4 address", () => {
    const next = seeded(11);
    for (let round = 0; round < 200; round++) {
      expect(() => frameCsp([], undefined, [hostile(next)])).toThrow(/exact address/);
    }
    expect(() => frameCsp([], undefined, [own(next), "https://example.com/a.mp4"])).toThrow();
  });
});
