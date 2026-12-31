import type {
  PanelFeature,
  PanelFeatureSpec,
  PanelProps,
  PanelTaskRow,
} from "@infinitary/contracts";
import { Button, focusWithRing, StatusDot, TaskStatusMark, taskStatusOf } from "@infinitary/ui";
import { useEffect, useRef, useState } from "react";
import Markdown from "../markdown";
import * as m from "../messages.generated";
import styles from "../panel.css";
import { useRoving } from "../roving";
import { featureWaits, rowWaits, stateWords, toneOf } from "../words";

/**
 * The Features panel's card (docs/runbooks.md, "The Features panel"): one
 * feature's spec beside its tasks. The spec is the file on the default
 * branch; before it is there, a button opens the card that holds it. A task
 * opens as a Tasks row does, so one waiting on the captain brings its card
 * forward.
 */
export default function FeatureCard({ reads, point, view, card }: PanelProps) {
  const [features, setFeatures] = useState<PanelFeature[] | null>(null);
  const [rows, setRows] = useState<PanelTaskRow[] | null>(null);
  const [spec, setSpec] = useState<{ id: string; value: PanelFeatureSpec } | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(
    () => reads.subscribe("features.list", (value) => setFeatures(value.features)),
    [reads],
  );
  useEffect(
    () => reads.subscribe("tasks.board", { closed: false }, (value) => setRows(value.tasks)),
    [reads],
  );

  const asked = idOf(card?.data);
  const focused = view.focusedProjectId;
  // Put up by the header's button, the card names none: it opens on the first one in view
  // still being worked on, as the rail lists them.
  const inView = features?.filter((each) => focused === null || each.projectId === focused);
  const feature = asked
    ? features?.find((each) => each.id === asked)
    : (inView?.find((each) => each.state !== "built") ?? inView?.[0]);
  const id = feature?.id;
  useEffect(
    () => (id ? reads.subscribe("features.spec", { id }, (value) => setSpec({ id, value })) : undefined),
    [reads, id],
  );

  const stopProps = useRoving(rootRef, feature?.tasks.map((task) => task.id) ?? []);

  // F6 gives the card's page the keyboard with nothing focused in it: its roving stop takes it.
  useEffect(() => {
    let pressing = false;
    const down = () => {
      pressing = true;
    };
    const up = () => {
      pressing = false;
    };
    const land = () => {
      if (pressing) return;
      if (document.activeElement !== document.body && document.activeElement !== null) return;
      const target = rootRef.current?.querySelector<HTMLElement>('button[tabindex="0"]');
      if (target) focusWithRing(target, { preventScroll: true });
    };
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("pointerup", up, true);
    window.addEventListener("pointercancel", up, true);
    window.addEventListener("focus", land);
    return () => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("pointerup", up, true);
      window.removeEventListener("pointercancel", up, true);
      window.removeEventListener("focus", land);
    };
  }, []);

  if (!feature)
    return (
      <div className="fm-features-card">
        <style>{styles}</style>
        {features !== null && (
          <p className="fm-features-card-said">
            {asked ? m.featuresPanelGone() : m.featuresPanelEmpty()}
          </p>
        )}
      </div>
    );

  const waits = featureWaits(feature, rows);
  const shown = spec && spec.id === feature.id ? spec.value : null;
  return (
    <div ref={rootRef} className="fm-features-card" data-features-card={feature.id}>
      <style>{styles}</style>
      <h2 className="fm-features-card-title">{feature.title}</h2>
      <p className="fm-features-card-state" data-features-state={feature.state}>
        <StatusDot
          tone={toneOf(feature, waits)}
          label={waits ? m.featuresPanelWaiting() : stateWords(feature)}
        />{" "}
        {stateWords(feature)}
        {waits && <strong> · {m.featuresPanelWaiting()}</strong>}
      </p>
      <div className="fm-features-card-columns">
        {/* A long spec scrolls in place, so the keyboard reaches it to scroll. */}
        {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scroll region the arrows move */}
        <section className="fm-features-card-spec" aria-label={m.featuresPanelSpec()} tabIndex={0}>
          {shown?.source === "file" && <Markdown text={shown.text} />}
          {shown?.source === "card" && (
            <>
              <p>{m.featuresPanelOnCard()}</p>
              <Button
                size="sm"
                variant="primary"
                onClick={() => void point.showCard(shown.cardId).catch(() => false)}
              >
                {m.featuresPanelOpenSpecCard()}
              </Button>
            </>
          )}
          {shown?.source === "large" && <p>{m.featuresPanelTooLarge()}</p>}
          {shown?.source === "none" && <p>{m.featuresPanelNoSpec()}</p>}
          <p className="fm-features-card-path">
            <bdi>{feature.path}</bdi>
          </p>
        </section>
        <section className="fm-features-card-tasks" aria-label={m.featuresPanelTasks()}>
          <h3>{m.featuresPanelTasks()}</h3>
          {feature.tasks.length === 0 && (
            <p className="fm-features-card-said">{m.featuresPanelNoTasks()}</p>
          )}
          <ul>
            {feature.tasks.map((task) => {
              const row = rows?.find((each) => each.id === task.id);
              return (
                <li key={task.id}>
                  <button
                    type="button"
                    data-features-stop={task.id}
                    data-features-task={task.status}
                    {...stopProps(task.id)}
                    onClick={() => void point.openTask(task.id).catch(() => false)}
                  >
                    {row ? (
                      <TaskStatusMark reading={taskStatusOf(row)} />
                    ) : (
                      <StatusDot
                        tone={task.status === "done" ? "ok" : "ring"}
                        label={task.status === "done" ? m.featuresPanelTaskDone() : m.featuresPanelTaskOpen()}
                      />
                    )}
                    <span className="fm-features-card-key">{task.key}</span>
                    <span>{task.title}</span>
                    {row && rowWaits(row) && <strong>{m.featuresPanelWaiting()}</strong>}
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      </div>
    </div>
  );
}

function idOf(data: unknown): string | null {
  const id = typeof data === "object" && data !== null ? (data as { id?: unknown }).id : null;
  return typeof id === "string" ? id : null;
}
