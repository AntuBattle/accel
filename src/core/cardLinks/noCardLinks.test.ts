import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { fakeHost } from "../../../tests/helpers/bootedCore";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { type Core, startCore } from "../index";
import { catalogRefreshesSettled } from "../pi/modelRuntime";

// Boots the whole core once, on the same budget as the other whole-core boots.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

let core: Core;

beforeAll(async () => {
  vi.stubEnv("PI_OFFLINE", "1");
  core = await startCore(fakeHost(scratchDir("accel-card-links-")).host);
  core.services.ticker.stop();
});

afterAll(async () => {
  await core.dispose();
  await catalogRefreshesSettled();
  vi.unstubAllEnvs();
});

// The captain's answer on the card for the Infinitary merge: "Leave it out: no
// card goes to their server". A paired Infinitary phone or computer still asks.
describe("card links, which Accel does not offer", () => {
  const choices = { show: [], hide: [], leaveOut: [], days: 1 };
  const look = { style: "", language: "en" };
  const refused = { ok: false, refusal: "disabled" };

  it("answers that sharing is off and no card can be shared", async () => {
    const view = await core.dispatch("inf:card-links:get", []);
    expect([view.disabled, view.links]).toEqual([true, []]);
    expect(await core.dispatch("inf:card-links:card", ["card-1"])).toEqual({
      shareable: false,
      closed: false,
    });
  });

  it("refuses every request that would build, send or change a link", async () => {
    expect([
      await core.dispatch("inf:card-links:preview", ["card-1", null, look]),
      await core.dispatch("inf:card-links:create", ["card-1", choices, look]),
      await core.dispatch("inf:card-links:update", ["link-1", choices, look]),
      await core.dispatch("inf:card-links:end", ["link-1"]),
      await core.dispatch("inf:card-links:show-decision", ["link-1", true]),
    ]).toEqual([refused, refused, refused, refused, refused]);
  });
});
