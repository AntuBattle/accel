import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { FileReach, protectedPlaces } from "./fileReach";

/**
 * Infinitary installs beside Accel, and neither reads the other's work
 * (accel/README.md, "What Accel changes"), so Accel's files command refuses
 * the sign-ins and keys in every app data folder on the computer
 * (docs/files.md, "What is refused").
 *
 * The folder names are the ones on people's disks, written out rather than
 * read from src/shared/userDataFolders.ts, so a name that leaves that list
 * fails here instead of leaving the guard unnoticed.
 */
const APP_FOLDERS = [
  "accel",
  "accel-dev",
  "infinitary",
  "infinitary-dev",
  "firstmate-3000",
  "firstmate-3000-dev",
];

/** One file in each place docs/files.md names, in the app's folder and in the folder it runs work from. */
const SIGN_INS_AND_KEYS = [
  "auth/auth.json",
  "accounts/registry.json",
  "forges/github.com.json",
  "integrations/secrets.json",
  "devices/home-key.pem",
  "sign-in/ssh-key/id_ed25519",
  "web-sign-ins/docs.example.com.json",
  "task-channel/9f2c41d7.key",
  "phone-door/key",
  "pi-agent/auth.json",
  "joined/home.json",
  "decisions/auth.json",
  "work/home.json",
  "work/accounts/registry.json",
  "work/claude-login.json",
  "work/claude-accounts/a1/login.json",
  "work/forges/github.com.json",
  "work/pi-agent/auth.json",
  "work/task-channel/9f2c41d7.key",
  "work/display.auth",
  "work/chromium/Default/Cookies",
];

const REPORT = "crewmates/t1/evidence/report.txt";

describe("the files command with upstream's app installed beside this one", () => {
  it.each(["accel", "accel-dev"])(
    "copies no sign-in or key from any app's data folder while %s runs, and still copies a task's file",
    async (running) => {
      const home = realpathSync(scratchDir("accel-files-beside-home-"));
      const appData = join(home, ".config");
      for (const name of APP_FOLDERS.flatMap((app) =>
        [...SIGN_INS_AND_KEYS, REPORT].map((file) => join(app, file)),
      )) {
        mkdirSync(dirname(join(appData, name)), { recursive: true });
        writeFileSync(join(appData, name), "report");
      }
      const reach = new FileReach({
        home,
        protectedPlaces: protectedPlaces({ userData: join(appData, running), home }),
        stagingDir: join(scratchDir("accel-files-beside-staging-"), "set-aside"),
      });
      const answerFor = (app: string, file: string) =>
        reach.answer("inf:files:snapshot", [{ path: `~/.config/${app}/${file}` }]);

      const notRefused: string[] = [];
      for (const app of APP_FOLDERS)
        for (const file of SIGN_INS_AND_KEYS) {
          const said = await answerFor(app, file).then(
            () => "copied",
            (error: Error) => error.message,
          );
          if (!/files command never copies/.test(said)) notRefused.push(`${app}/${file}: ${said}`);
        }
      expect(notRefused).toEqual([]);

      for (const app of APP_FOLDERS) expect((await answerFor(app, REPORT)).size, app).toBe(6);
    },
  );
});
