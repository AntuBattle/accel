import { describe, expect, it } from "vitest";
import { ACCEL_RELEASES_PAGE, accelUpdateChecker } from "./accelUpdates";
import type { UpdateChecker } from "./updateChecker";

const refusingUpstream = (): UpdateChecker => {
  throw new Error("an installed Accel must not build upstream's checker");
};

describe("Accel's update checker", () => {
  it("offers an installed Accel no update and reads no release source", async () => {
    const opened: string[] = [];
    const updates = accelUpdateChecker(
      { packaged: true, version: "0.1.30" },
      refusingUpstream,
      (url) => {
        opened.push(url);
      },
    );
    for (const status of [await updates.getStatus(), await updates.checkNow()]) {
      expect(status).toEqual({
        currentVersion: "0.1.30",
        channel: "stable",
        latestVersion: null,
        updateAvailable: false,
        releaseUrl: ACCEL_RELEASES_PAGE,
        upgradeCommand: "",
      });
    }
    expect(await updates.install()).toMatchObject({ ok: false });
    await updates.openReleasePage();
    expect(opened).toEqual([ACCEL_RELEASES_PAGE]);
  });

  it("keeps upstream's checker for a run from source", () => {
    const upstream = { getStatus: async () => ({}) } as unknown as UpdateChecker;
    expect(
      accelUpdateChecker(
        { packaged: false, version: "0.1.30" },
        () => upstream,
        () => {},
      ),
    ).toBe(upstream);
  });
});
