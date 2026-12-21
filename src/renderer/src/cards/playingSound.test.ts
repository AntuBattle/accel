import { beforeEach, describe, expect, it } from "vitest";
import { setDemoSounding, useCardSound } from "./playingSound";

// The review of INA-31: one player stopping must not bring the hushed music back under another.
describe("the music hushed for a recording with sound", () => {
  beforeEach(() => {
    useCardSound.setState({ demo: false });
  });

  it("stays hushed until the last player with sound stops", () => {
    const first = {};
    const second = {};
    setDemoSounding(first, true);
    setDemoSounding(second, true);
    setDemoSounding(first, false);
    expect(useCardSound.getState().demo).toBe(true);
    setDemoSounding(second, false);
    expect(useCardSound.getState().demo).toBe(false);
  });
});
