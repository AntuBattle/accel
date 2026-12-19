import type { TaskTree, TaskTreeNode } from "@shared/tasks";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { useShellStore } from "../../src/renderer/src/app/store";
import { RecordTree } from "../../src/renderer/src/cards/RecordTree";

/**
 * The captain (INA-29): "a proper hierarchical task view". Its keys follow
 * docs/keyboard.md, "A new feature": the tree is one Tab stop, Up and Down
 * move, Right opens a part's parts, Left goes to its parent and Enter opens
 * the part's record.
 *
 * Layer: the tree component in a page, since a key's focus and what it
 * opens are the page's own; the journey `tests/e2e/record-parts-tree.spec.ts`
 * drives the same keys through the real record.
 */

const node = (id: string, parentId: string, patch: Partial<TaskTreeNode> = {}): TaskTreeNode => ({
  id,
  parentId,
  key: `DEMO-${id.toUpperCase()}`,
  title: `Part ${id}`,
  status: "open",
  closedReason: null,
  group: "working",
  mark: "working",
  word: "Working",
  parts: 0,
  ...patch,
});

const TREE: TaskTree = {
  nodes: [
    node("a", "top", { parts: 1 }),
    node("a1", "a"),
    node("b", "top", { group: "backlog", mark: "backlog", word: "Backlog" }),
    node("c", "top", {
      status: "done",
      closedReason: "merged",
      group: "landed",
      mark: "done",
      word: "Merged",
    }),
    node("d", "top", {
      status: "dropped",
      closedReason: "superseded",
      group: null,
      mark: "dropped",
      word: "Superseded",
    }),
  ],
  choices: [
    {
      taskId: "a",
      cardId: "card-1",
      cardTitle: "Which format?",
      chosen: "Use JSON",
      answers: [{ question: "scope", labels: ["Every project"] }],
      at: 1,
    },
  ],
};

let root: Root | undefined;
let host: HTMLElement | undefined;
afterEach(() => {
  root?.unmount();
  host?.remove();
  root = undefined;
});

function draw() {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  flushSync(() => root?.render(<RecordTree detail={{ id: "top", key: "DEMO-TOP" }} tree={TREE} />));
}
const items = () => [...document.querySelectorAll<HTMLElement>('[role="treeitem"]')];
const focused = () =>
  document.activeElement?.getAttribute("data-record-part") ?? document.activeElement?.textContent;

test("the tree groups parts Now, Later and Done, folds stopped ones, and lists the captain's choices", () => {
  draw();
  expect(
    [...document.querySelectorAll("[data-record-tree-section]")].map((each) =>
      each.getAttribute("data-record-tree-section"),
    ),
  ).toEqual(["now", "later", "done"]);
  expect(document.querySelector('[role="tree"]')).not.toBeNull();
  // Open parts show their own parts; the stopped one waits behind its fold.
  expect(items().map((each) => each.getAttribute("data-record-part"))).toEqual([
    "DEMO-A",
    "DEMO-A1",
    "DEMO-B",
    "DEMO-C",
    null,
  ]);
  expect(document.querySelector("[data-record-tree-stopped]")?.textContent).toContain("1 stopped");
  expect(document.querySelector("[data-record-tree-choice]")?.textContent).toBe(
    "DEMO-AWhich format?Chose Use JSONscope: Every project",
  );
});

test("the tree is one Tab stop and the arrows, Enter and Left walk it", async () => {
  const openRecord = vi.fn();
  useShellStore.setState({ openRecord });
  draw();
  expect(items().filter((each) => each.tabIndex === 0)).toHaveLength(1);
  await userEvent.tab();
  expect(focused()).toBe("DEMO-A");
  await userEvent.keyboard("{ArrowDown}");
  expect(focused()).toBe("DEMO-A1");
  await userEvent.keyboard("{ArrowLeft}");
  expect(focused()).toBe("DEMO-A");
  await userEvent.keyboard("{ArrowRight}");
  expect(focused()).toBe("DEMO-A1");
  await userEvent.keyboard("{ArrowUp}{Enter}");
  expect(openRecord).toHaveBeenCalledWith("a", undefined);
  // Right on a closed part with parts opens them; on one with none it does nothing.
  await userEvent.keyboard("{End}");
  expect(document.activeElement?.hasAttribute("data-record-tree-stopped")).toBe(true);
  expect(document.activeElement?.getAttribute("aria-expanded")).toBe("false");
  await userEvent.keyboard("{ArrowRight}");
  expect(document.activeElement?.getAttribute("aria-expanded")).toBe("true");
  await userEvent.keyboard("{ArrowRight}");
  expect(focused()).toBe("DEMO-D");
  await userEvent.keyboard("{ArrowLeft}");
  expect(document.activeElement?.hasAttribute("data-record-tree-stopped")).toBe(true);
});
