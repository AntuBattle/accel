import type { PanelFeature, PanelProps, PanelTaskRow } from "@infinitary/contracts";
import { Disclosure, focusWithRing, Row } from "@infinitary/ui";
import { useEffect, useRef, useState } from "react";
import * as m from "./messages.generated";
import styles from "./panel.css";
import { useRoving } from "./roving";
import { featureWaits, stateWords, toneOf } from "./words";

/**
 * The Features panel (docs/runbooks.md, "The Features panel"): the panel the
 * Features runbook shows while it is on. It reads `features.list` - each
 * feature's state, derived from its tasks and cards at each read - and puts
 * itself on the rail only while the project the window is focused on has one.
 * Pressing a feature puts up the card with its spec beside its tasks; built
 * features fold under one line. Nothing here changes a task.
 */
export default function FeaturesPanel({ reads, rail, asks, cards, view }: PanelProps) {
  const [features, setFeatures] = useState<PanelFeature[] | null>(null);
  const [rows, setRows] = useState<PanelTaskRow[] | null>(null);
  const [projects, setProjects] = useState<{ id: string; name: string }[]>([]);
  const [builtOpen, setBuiltOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(
    () => reads.subscribe("features.list", (value) => setFeatures(value.features)),
    [reads],
  );
  useEffect(
    () =>
      reads.subscribe("tasks.board", { closed: false }, (value) => {
        setRows(value.tasks);
        setProjects(value.projects);
      }),
    [reads],
  );

  const focused = view.focusedProjectId;
  const shown = (features ?? []).filter(
    (feature) => focused === null || feature.projectId === focused,
  );
  const live = shown.filter((feature) => feature.state !== "built");
  const built = shown.filter((feature) => feature.state === "built");
  const groups = [...new Set(live.map((feature) => feature.projectId))].map((projectId) => ({
    projectId,
    name: projects.find((project) => project.id === projectId)?.name ?? "",
    features: live.filter((feature) => feature.projectId === projectId),
  }));
  const several = new Set(shown.map((feature) => feature.projectId)).size > 1;
  const stopProps = useRoving(rootRef, [
    ...groups.flatMap((group) => group.features.map((feature) => feature.id)),
    ...(builtOpen ? built.map((feature) => feature.id) : []),
  ]);

  useEffect(() => {
    if (!rail || features === null) return;
    if (shown.length === 0) {
      rail.show(false, m.featuresPanelEmpty());
      rail.summarize(null);
      return;
    }
    rail.show(true);
    const waiting = shown.filter((feature) => featureWaits(feature, rows)).length;
    rail.summarize([
      ...(waiting > 0
        ? [{ text: m.featuresPanelWaitingCount({ count: waiting }), strong: true }]
        : []),
      { text: m.featuresPanelCount({ count: shown.length }) },
    ]);
  });

  // F6 lands on the panel's stop.
  useEffect(
    () =>
      asks.onFocus(() => {
        const row = rootRef.current?.querySelector<HTMLElement>('button[tabindex="0"]');
        if (row) focusWithRing(row);
      }),
    [asks],
  );

  const open = (id: string) =>
    void cards
      .emit({
        id: "details",
        view: "details",
        title: m.featuresPanelTitle(),
        width: "full",
        data: { id },
      })
      .catch(() => "");

  const item = (feature: PanelFeature) => {
    const waits = featureWaits(feature, rows);
    const state = stateWords(feature);
    const label = [feature.title, state, ...(waits ? [m.featuresPanelWaiting()] : [])].join(" · ");
    return (
      <li key={feature.id} data-features-stop={feature.id} data-features-state={feature.state}>
        <Row
          title={feature.title}
          tone={toneOf(feature, waits)}
          toneLabel={waits ? m.featuresPanelWaiting() : state}
          trailing={state}
          ariaLabel={label}
          onClick={() => open(feature.id)}
          {...stopProps(feature.id)}
        />
      </li>
    );
  };

  return (
    <div ref={rootRef} className="fm-features-panel" data-features-panel="">
      <style>{styles}</style>
      {groups.map((group) => (
        <section key={group.projectId} aria-label={group.name}>
          {several && <h3 className="fm-features-panel-heading">{group.name}</h3>}
          <ul className="fm-features-panel-list">{group.features.map(item)}</ul>
        </section>
      ))}
      {built.length > 0 && (
        <Disclosure
          label={m.featuresPanelBuilt()}
          count={built.length}
          open={builtOpen}
          onToggle={setBuiltOpen}
        >
          <ul className="fm-features-panel-list">{built.map(item)}</ul>
        </Disclosure>
      )}
    </div>
  );
}
