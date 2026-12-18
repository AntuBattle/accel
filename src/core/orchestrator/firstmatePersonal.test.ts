import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { runAppRead } from "../pi/appReads";
import { personalSetFiles } from "../session/personalSet";
import {
  FIRSTMATE_PERSONAL_BYTES,
  FirstmatePersonal,
  PERSONAL_SKILL_READ,
} from "./firstmatePersonal";

function put(path: string, content: string) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

/**
 * INA-5's approved plan, part first-mate-personal-set, and the captain's
 * words: "AGENTS.md and CLAUDE.md as you described, for crewmates and agents".
 */
function homeWith() {
  const home = scratchDir("fm-first-mate-personal-");
  put(join(home, "AGENTS.md"), "Prefer short answers.");
  put(join(home, ".claude", "CLAUDE.md"), "Use glab for GitLab work.");
  put(
    join(home, ".claude", "skills", "release-notes", "SKILL.md"),
    "---\nname: release-notes\ndescription: Write release notes from merged work\n---\nThe whole skill body.",
  );
  return home;
}
const on = (home: string, enabled = true) =>
  new FirstmatePersonal({ enabled: () => enabled, noPluginSkills: () => false, home });

describe("the first mate's global instructions and skills", () => {
  it("serves both instruction files and a skill index once its conversation opens", async () => {
    const personal = on(homeWith());
    expect(personal.text()).toBe("");
    await personal.open();
    const text = personal.text();
    expect(text).toContain("Prefer short answers.");
    expect(text).toContain("Use glab for GitLab work.");
    expect(text).toContain("- release-notes: Write release notes from merged work");
    expect(text).toContain(PERSONAL_SKILL_READ);
  });

  it("reads one skill whole by name and refuses an unknown one, naming the skills", async () => {
    const personal = on(homeWith());
    await personal.open();
    expect(personal.skill("release-notes")).toEqual({
      skill: "release-notes",
      text: "---\nname: release-notes\ndescription: Write release notes from merged work\n---\nThe whole skill body.",
    });
    expect(() => personal.skill("deploy")).toThrow(/Personal skills: release-notes/);
  });

  it("serves nothing and answers no skill while the switch is off", async () => {
    const personal = on(homeWith(), false);
    await personal.open();
    expect(personal.text()).toBe("");
    expect(() => personal.skill("release-notes")).toThrow(/is off/);
  });

  it("keeps what it read when the person edits a file, until the next conversation opens", async () => {
    const home = homeWith();
    const personal = on(home);
    await personal.open();
    put(join(home, "AGENTS.md"), "Prefer long answers.");
    expect(personal.text()).toContain("Prefer short answers.");
    await personal.open();
    expect(personal.text()).toContain("Prefer long answers.");
  });

  it("says how much of an instruction file past the first mate's limit is left out", async () => {
    const home = homeWith();
    put(join(home, "AGENTS.md"), "x".repeat(FIRSTMATE_PERSONAL_BYTES + 100));
    const personal = on(home);
    await personal.open();
    expect(personal.text()).toMatch(/\[\d+ more bytes of this file/);
  });

  it("answers the first mate's app_state read with the skill, and refuses it while nothing is served", async () => {
    const personal = on(homeWith());
    await personal.open();
    const dispatch = (() => {
      throw new Error("a skill read asks the app nothing");
    }) as never;
    const answer = await runAppRead(
      dispatch,
      PERSONAL_SKILL_READ,
      { name: "release-notes" },
      { personal },
    );
    expect(JSON.parse(answer)).toMatchObject({
      read: PERSONAL_SKILL_READ,
      value: { skill: "release-notes", text: expect.stringContaining("The whole skill body.") },
    });
    expect(
      await runAppRead(dispatch, PERSONAL_SKILL_READ, { name: "release-notes" }, {}),
    ).toContain("Global instructions and skills is off");
  });

  it("travels to a computer that runs work with each instruction file by its own path", () => {
    const { files } = personalSetFiles(homeWith(), undefined);
    expect(
      files
        .map((file) => file.path)
        .filter((path) => path.endsWith(".md") && !path.includes("skills")),
    ).toEqual(["AGENTS.md", ".claude/CLAUDE.md"]);
  });
});
