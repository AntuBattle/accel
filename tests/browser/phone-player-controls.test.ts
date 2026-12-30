import { expect, test } from "vitest";
import { commands, page } from "vitest/browser";

/**
 * The captain, "I want to be able to play the video" in the card and "make notes at certain points of the video": on
 * every phone, a card's player shows each of its controls whole. With Note this moment beside them, a 320-point phone
 * drew Full screen past the player's edge and left the seek bar no width. The phone's own card page (`cardHost.ts`)
 * mounts a card with a recording in this page, as the phone's web view holds it, beside a stand-in for its native code.
 */

/**
 * The browser serves nothing at the phone's own recording address, and the player gives way to its Play button on that
 * error. The card's script holds the error back, so the player stands as it does while the phone serves the recording.
 */
const RECORDING_SERVED = `addEventListener("error", (event) => {
  if (event.target instanceof HTMLVideoElement) event.stopImmediatePropagation();
}, true);`;

const BODY = `
  <script>${RECORDING_SERVED}</script>
  <p>The checkout, recorded.</p>
  <figure data-inf-demo="app-frame://media/task-0123456789abcdef0123456789abcdef.mp4" data-inf-demo-duration="754000">
    <img src="app-frame://media/task-fedcba9876543210fedcba9876543210.png" width="480" height="270" alt="The checkout">
    <figcaption>Paying with a saved card.</figcaption>
  </figure>`;

/** The phone's answer to the page's ask for its scripts' hashes, as CardBody.kt gives it. */
async function scriptHash(script: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(script));
  return `sha256-${btoa(String.fromCharCode(...new Uint8Array(digest)))}`;
}

/** The names of the player's controls that have a width and stand wholly inside it. */
function wholeControls(): Promise<string[] | null> {
  return commands.evaluateInFrame(
    { title: "Card body" },
    (() => {
      const player = document.querySelector("[data-inf-player]");
      if (!player) return null;
      const room = player.getBoundingClientRect();
      return [...player.querySelectorAll("button, input")]
        .filter((control) => {
          const box = control.getBoundingClientRect();
          return box.width > 0 && box.left >= room.left && box.right <= room.right;
        })
        .map((control) => control.getAttribute("aria-label"));
    }).toString(),
  ) as Promise<string[] | null>;
}

// A card's page beside a 320-, a 360- and a 412-point phone's edges, then a tablet's; the phones' body size at the
// default text size and at the largest the card follows, over the Mac's 14.
for (const width of [256, 296, 348, 640]) {
  for (const body of [17, 23]) {
    test(`a player ${width} wide at a ${body}-point body shows every control whole`, async () => {
      await page.viewport(width, 700);
      window.webkit = {
        messageHandlers: {
          cardHost: {
            postMessage: async (message) => {
              const asked = message as { type: string; scripts?: string[] };
              return asked.type === "hash"
                ? Promise.all((asked.scripts ?? []).map(scriptHash))
                : null;
            },
          },
        },
      };
      await import("../../ios/Infinitary/CardRuntime/cardHost");
      await window.phoneCard.mount({
        body: BODY,
        theme: "dark",
        fill: [],
        readOnly: false,
        actions: [],
        width: "wide",
        textScale: body / 14,
        recordings: true,
        moments: true,
      });
      await expect
        .poll(wholeControls)
        .toEqual(["Play", "Seek", "Speed 1x", "Note this moment", "Full screen"]);
    });
  }
}
