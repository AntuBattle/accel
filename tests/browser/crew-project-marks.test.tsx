import type { Appearance } from "@shared/preferences";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { heldProjectFocus } from "../../src/renderer/src/app/projectFocus";
import { useShellStore } from "../../src/renderer/src/app/store";
import { railStore } from "../../src/renderer/src/plugins/railStore";
import { fakeBridge } from "./bridge";
import { seededHome, subscribed } from "./freshHome";
import { messageBox } from "./prompt";
import { openWindow } from "./window";

/**
 * INA-113: a project with more crewmates than the Appearance limit (5) shows
 * as one still mark in place of them; a click, or Enter on the focused mark,
 * focuses the project and opens Tasks, and a second shows all projects
 * (docs/crew-orbits.md, "A project as one mark").
 */

const mark = (name: string) =>
  [...document.querySelectorAll<HTMLButtonElement>("[data-crew-project-mark]")].find((button) =>
    button.getAttribute("aria-label")?.startsWith(`${name}:`),
  );
const marked = () =>
  [...document.querySelectorAll("[data-crew-project-mark]")]
    .map((button) => button.getAttribute("aria-label")?.split(":")[0])
    .sort();
const crewNames = () => document.querySelectorAll("[data-crew-model-name]").length;

test("a project past the limit is one mark that focuses it from a click or the keyboard", async () => {
  const marksAlone = [
    { name: "aurora", crew: 9 },
    { name: "harbor", crew: 6 },
  ];
  // The language sweep reads the first home a story asks for. This one draws
  // marks alone: a label on a crewmate drawn on its own overflows or not with
  // where its orbit stands at the read.
  await seededHome({ projects: marksAlone });
  const home = subscribed(
    await seededHome({ projects: [...marksAlone, { name: "beacon", crew: 5 }] }),
  );
  const bridge = fakeBridge(home);
  await page.viewport(1440, 900);
  await openWindow(bridge);
  await expect.poll(() => messageBox()?.disabled).toBe(false);

  await expect.poll(marked).toEqual(["aurora", "harbor"]);
  expect(mark("aurora")?.getAttribute("aria-label")).toContain("9 crewmates");
  // The five at the limit keep their crewmates and names; the fifteen marked keep none.
  await expect.poll(crewNames).toBe(5);

  if (!railStore.isCollapsed("now")) railStore.toggleCollapsed("now");
  await userEvent.click(mark("aurora") as HTMLButtonElement);
  await expect.poll(() => mark("aurora")?.getAttribute("aria-pressed")).toBe("true");
  expect(heldProjectFocus()).toBe("proj-repo-0");
  expect(railStore.isCollapsed("now")).toBe(false);

  mark("aurora")?.focus();
  await userEvent.keyboard("{Enter}");
  await expect.poll(heldProjectFocus).toBeNull();

  // The core pushes a saved look to every window; this is the one way a limit reaches it.
  const saved = home["inf:settings:appearance:get"] as Appearance;
  const limit = (crewMarkLimit: Appearance["crewMarkLimit"]) =>
    useShellStore.getState().applyAppearance({ ...saved, crewMarkLimit });
  limit("off");
  await expect.poll(marked).toEqual([]);
  await expect.poll(crewNames).toBe(20);
  limit(0);
  await expect.poll(marked).toEqual(["aurora", "beacon", "harbor"]);
  await expect.poll(crewNames).toBe(0);
}, 120_000);
