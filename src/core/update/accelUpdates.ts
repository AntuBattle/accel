import type { UpdateChecker } from "./updateChecker";

/**
 * Accel's releases page. Accel publishes no update targets or builds yet, so
 * an installed Accel reads no release source at all: Infinitary's would offer
 * Infinitary's builds, which install over Accel.
 */
export const ACCEL_RELEASES_PAGE = "https://github.com/AntuBattle/accel/releases";

/**
 * The update checker an installed Accel runs: it reports the running version
 * with no update and opens Accel's releases page. A run from source keeps
 * upstream's checker, whose stand-ins the development and end-to-end runs use.
 */
export function accelUpdateChecker(
  app: { packaged: boolean; version: string },
  upstream: () => UpdateChecker,
  openExternal: (url: string) => void | Promise<void>,
): UpdateChecker {
  if (!app.packaged) return upstream();
  const status = async () => ({
    currentVersion: app.version,
    channel: "stable" as const,
    latestVersion: null,
    updateAvailable: false,
    releaseUrl: ACCEL_RELEASES_PAGE,
    upgradeCommand: "",
  });
  return {
    getStatus: status,
    checkNow: status,
    openReleasePage: async () => {
      await openExternal(ACCEL_RELEASES_PAGE);
    },
    // i18n-exempt: never shown, since this checker offers no update to install
    install: async () => ({ ok: false, problem: "Accel publishes no updates yet." }),
  };
}
