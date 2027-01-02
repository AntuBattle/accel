import { SettingsStore } from "../../src/core/storage/settingsStore";

/**
 * For a home whose test is about single crewmates on the stage: by default a
 * project with many of them shows as one mark instead (docs/crew-orbits.md,
 * "A project as one mark").
 */
export function drawEveryCrewmate(db: ConstructorParameters<typeof SettingsStore>[0]): void {
  const settings = new SettingsStore(db);
  settings.setAppearance({ ...settings.getAppearance(), crewMarkLimit: "off" });
}
