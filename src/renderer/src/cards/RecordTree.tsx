import * as m from "@shared/i18n/messages.generated";
import type { TaskDetail, TaskTree, TaskTreeNode } from "@shared/tasks";
import { type KeyboardEvent, useRef, useState } from "react";
import { TaskStatusMark } from "../design/core/TaskStatusMark";
import { focusWithRing } from "../design/focus";
import { openTaskFromKey } from "../plugins/point/openTask";
import { usePartRest } from "./partRest";

type Section = "now" | "later" | "done";

/** One place in the tree the keys can reach: a part, or the fold of the stopped ones. */
type Entry = {
  id: string;
  level: number;
  parent: string | null;
  node: TaskTreeNode | null;
  /** The ids of what opening it shows, in order. */
  children: string[];
};

const STOPPED = "stopped";
const isClosed = (node: TaskTreeNode) => node.status === "done" || node.status === "dropped";

/**
 * Where a direct part sits: closed work in Done, work that waits for the
 * captain's Start in Later, the rest in Now. A closed part with open work
 * under it stays in Now, so that work is not hidden behind Done.
 */
function sectionOf(node: TaskTreeNode, openUnder: ReadonlySet<string>): Section {
  if (isClosed(node)) return openUnder.has(node.id) ? "now" : "done";
  return node.group === "backlog" ? "later" : "now";
}

/** The tree's entries by id, and the ids of each section's top rows. */
export function treeLayout(rootId: string, tree: TaskTree) {
  const byParent = new Map<string, TaskTreeNode[]>();
  for (const node of tree.nodes)
    byParent.set(node.parentId, [...(byParent.get(node.parentId) ?? []), node]);
  const nodeById = new Map(tree.nodes.map((node) => [node.id, node]));
  const openUnder = new Set<string>();
  for (const node of tree.nodes) {
    if (isClosed(node)) continue;
    for (let up = nodeById.get(node.parentId); up; up = nodeById.get(up.parentId))
      openUnder.add(up.id);
  }
  const entries = new Map<string, Entry>();
  const add = (node: TaskTreeNode, level: number, parent: string | null) => {
    const kids = byParent.get(node.id) ?? [];
    entries.set(node.id, { id: node.id, level, parent, node, children: kids.map((kid) => kid.id) });
    for (const kid of kids) add(kid, level + 1, node.id);
  };
  const sections: Record<Section, string[]> = { now: [], later: [], done: [] };
  const stopped: TaskTreeNode[] = [];
  for (const node of byParent.get(rootId) ?? []) {
    const section = sectionOf(node, openUnder);
    if (section === "done" && node.status === "dropped") {
      stopped.push(node);
      continue;
    }
    add(node, 1, null);
    sections[section].push(node.id);
  }
  if (stopped.length > 0) {
    entries.set(STOPPED, {
      id: STOPPED,
      level: 1,
      parent: null,
      node: null,
      children: stopped.map((node) => node.id),
    });
    for (const node of stopped) add(node, 2, STOPPED);
    sections.done.push(STOPPED);
  }
  return { entries, sections, openUnder };
}

/**
 * A parent's whole tree under its goal (INA-29, the captain: "a proper
 * hierarchical task view"): its parts grouped Now, Later and Done, each
 * opening onto its own parts at any depth, then the captain's choices on
 * the cards of tasks in it. The tree is one Tab stop (`docs/keyboard.md`,
 * "A new feature"): Up and Down move, Right opens a part's parts, Left goes
 * to its parent, Enter opens the part's record. A row carries no button of
 * its own beyond that opening.
 */
export function RecordTree({
  detail,
  tree,
}: {
  detail: Pick<TaskDetail, "id" | "key">;
  tree: TaskTree;
}) {
  const { entries, sections, openUnder } = treeLayout(detail.id, tree);
  const [opened, setOpened] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [active, setActive] = useState<string | null>(null);
  const rows = useRef(new Map<string, HTMLElement>());
  const isOpen = (id: string) => {
    const set = opened.get(id);
    if (set !== undefined) return set;
    const node = entries.get(id)?.node;
    return node ? !isClosed(node) || openUnder.has(node.id) : false;
  };
  const visible: string[] = [];
  const walk = (id: string) => {
    visible.push(id);
    const entry = entries.get(id);
    if (entry && isOpen(id)) for (const child of entry.children) walk(child);
  };
  const order: [Section, string][] = [
    ["now", m.recordTreeNow()],
    ["later", m.recordTreeLater()],
    ["done", m.recordTreeDone()],
  ];
  for (const [section] of order) for (const id of sections[section]) walk(id);
  const current = active && visible.includes(active) ? active : (visible[0] ?? null);
  const toggle = (id: string, to: boolean) => setOpened(new Map(opened).set(id, to));
  const go = (id: string | undefined) => {
    if (!id) return;
    setActive(id);
    const element = rows.current.get(id);
    if (element) focusWithRing(element);
  };
  const keyOf = new Map([
    [detail.id, detail.key || detail.id],
    ...tree.nodes.map((node) => [node.id, node.key] as const),
  ]);

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !current) return;
    const at = visible.indexOf(current);
    const entry = entries.get(current);
    if (!entry) return;
    const move = () => {
      event.preventDefault();
      event.stopPropagation();
    };
    switch (event.key) {
      case "ArrowDown":
        move();
        go(visible[at + 1]);
        break;
      case "ArrowUp":
        move();
        go(visible[at - 1]);
        break;
      case "Home":
        move();
        go(visible[0]);
        break;
      case "End":
        move();
        go(visible.at(-1));
        break;
      case "ArrowRight":
        if (entry.children.length === 0) return;
        move();
        if (!isOpen(current)) toggle(current, true);
        else go(entry.children[0]);
        break;
      case "ArrowLeft":
        if (!entry.parent) return;
        move();
        go(entry.parent);
        break;
      case "Enter":
        move();
        if (entry.node) void openTaskFromKey(entry.node).catch(() => {});
        else toggle(current, !isOpen(current));
        break;
    }
  };

  const decisions = tree.choices;
  return (
    <>
      <div
        className="record-tree"
        role="tree"
        aria-label={m.recordTreeLabel()}
        data-record-tree=""
        onKeyDown={onKeyDown}
      >
        {order.map(([section, label]) =>
          sections[section].length === 0 ? null : (
            // biome-ignore lint/a11y/useSemanticElements: a tree's groups are role=group; a fieldset draws a frame
            <div key={section} role="group" aria-label={label} data-record-tree-section={section}>
              <div className="section-label" aria-hidden="true">
                {label}
              </div>
              {flat(sections[section], entries, isOpen).map((id) => (
                <TreeRow
                  key={id}
                  entry={entries.get(id) as Entry}
                  stoppedCount={entries.get(STOPPED)?.children.length ?? 0}
                  open={isOpen(id)}
                  tabbable={id === current}
                  register={(element) => {
                    if (element) rows.current.set(id, element);
                    else rows.current.delete(id);
                  }}
                  onActive={() => setActive(id)}
                  onToggle={(to) => toggle(id, to)}
                />
              ))}
            </div>
          ),
        )}
      </div>
      {decisions.length > 0 && (
        <section className="tree-decisions" data-record-tree-decisions="">
          <h3 className="label">{m.recordTreeDecisions()}</h3>
          <ul>
            {decisions.map((choice) => (
              <li key={choice.cardId} data-record-tree-choice={choice.cardId}>
                <span className="key">{keyOf.get(choice.taskId) ?? choice.taskId}</span>
                <span className="card">{choice.cardTitle}</span>
                {choice.chosen !== undefined && (
                  <span className="chose">{m.recordTreeChose({ label: choice.chosen })}</span>
                )}
                {choice.answers.map((answer) => (
                  <span className="answer" key={answer.question}>
                    {m.recordTreeAnswer({
                      question: answer.question,
                      labels: answer.labels.join(", "),
                    })}
                  </span>
                ))}
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

/** A section's rows in the order the eye reads them: each, then its parts while it is open. */
function flat(
  top: readonly string[],
  entries: ReadonlyMap<string, Entry>,
  isOpen: (id: string) => boolean,
) {
  const out: string[] = [];
  const walk = (id: string) => {
    out.push(id);
    const entry = entries.get(id);
    if (entry && isOpen(id)) for (const child of entry.children) walk(child);
  };
  for (const id of top) walk(id);
  return out;
}

function TreeRow({
  entry,
  stoppedCount,
  open,
  tabbable,
  register,
  onActive,
  onToggle,
}: {
  entry: Entry;
  stoppedCount: number;
  open: boolean;
  tabbable: boolean;
  register: (element: HTMLElement | null) => void;
  onActive: () => void;
  onToggle: (open: boolean) => void;
}) {
  const { node } = entry;
  const { restOn, handlers } = usePartRest(node?.id ?? STOPPED);
  const expandable = entry.children.length > 0;
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: the tree's own onKeyDown handles Enter for every row
    <div
      ref={register}
      role="treeitem"
      tabIndex={tabbable ? 0 : -1}
      aria-level={entry.level}
      aria-expanded={expandable ? open : undefined}
      className="tree-row"
      style={{ paddingInlineStart: `${(entry.level - 1) * 16 + 6}px` }}
      data-record-part={node?.key}
      data-record-tree-stopped={node ? undefined : ""}
      data-closed={node && isClosed(node) ? "" : undefined}
      {...(node ? handlers : {})}
      onFocus={(event) => {
        onActive();
        if (node) handlers.onFocus(event);
      }}
      onClick={(event) => {
        if (!event.nativeEvent.isTrusted) return;
        if (!node) return onToggle(!open);
        restOn(null);
        void openTaskFromKey(node).catch(() => {});
      }}
    >
      <span
        className="twist"
        aria-hidden="true"
        data-open={expandable && open ? "" : undefined}
        onClick={(event) => {
          if (!expandable || !event.nativeEvent.isTrusted) return;
          event.stopPropagation();
          onToggle(!open);
        }}
      >
        {expandable ? "▸" : ""}
      </span>
      {node ? (
        <>
          <TaskStatusMark
            reading={{ mark: node.mark, word: node.word, reason: node.wait ?? "" }}
            nativeTitle={false}
          />
          <span className="title">{node.title}</span>
          <span className="key">{node.key}</span>
          <span className="word">{node.word}</span>
          {node.wait && !isClosed(node) && <span className="wait">{node.wait}</span>}
        </>
      ) : (
        <span className="title">{m.recordTreeStopped({ count: stoppedCount })}</span>
      )}
    </div>
  );
}
