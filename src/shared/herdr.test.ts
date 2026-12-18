import { describe, expect, it } from "vitest";
import { herdrPaneTitle, herdrStateOf, herdrSystemSupported } from "./herdr";

// The mapping the mirror reports (docs/herdr.md, "The mirror"), from the
// captain's brief: working, blocked with the card's title as the message, idle.
describe("the state a Herdr pane reports", () => {
  it("is working while the agent runs", () => {
    expect(herdrStateOf({ running: true, waitingCardTitle: null })).toEqual({ state: "working" });
  });
  it("is blocked, with the waiting card's title, when a card waits on the person", () => {
    expect(herdrStateOf({ running: false, waitingCardTitle: "Plan ready" })).toEqual({
      state: "blocked",
      message: "Plan ready",
    });
  });
  it("is idle otherwise", () => {
    expect(herdrStateOf({ running: false, waitingCardTitle: null })).toEqual({ state: "idle" });
  });
  it("titles a pane by its agent and task", () => {
    expect(herdrPaneTitle({ name: "INA-4", title: "Plan a card" })).toBe(
      "Accel · INA-4 · Plan a card",
    );
  });
  it("is supported on Linux and macOS only", () => {
    expect(["linux", "darwin", "win32"].map(herdrSystemSupported)).toEqual([true, true, false]);
  });
});
