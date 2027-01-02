import type { CrewMarks } from "@shared/crewMarks";
import { formatNumber } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import { memo } from "react";
import { idleMark, workingMark } from "../../app/projectMarks";
import { CREW_WING, type CrewWings } from "./sceneFrame";
import "./crewMarks.css";

export type CrewProjectMarksProps = {
  marks: CrewMarks;
  /** The focused project, whose mark reads pressed; null is All projects. */
  focus: string | null;
  interactive: boolean;
  onPick: (projectId: string) => void;
  onMore: () => void;
};

/** The sides that hold a mark: the first stands right of the first mate, the next left. */
export function crewWingsOf({ marks, more }: CrewMarks): CrewWings {
  const count = marks.length + (more ? 1 : 0);
  return { left: count > 1, right: count > 0 };
}

/**
 * One still mark for each project past the limit, in two columns beside the
 * scene (docs/crew-orbits.md, "A project as one mark"). Memoized, and drawn
 * with no animation: it changes only with a count, a name or the focus, and
 * the stylesheet alone follows the window.
 */
export const CrewProjectMarks = memo(function CrewProjectMarks({
  marks,
  focus,
  interactive,
  onPick,
  onMore,
}: CrewProjectMarksProps) {
  const items = marks.marks.map((mark) => {
    const count = mark.crew.length;
    return (
      <button
        key={mark.id}
        type="button"
        className="fm-crew-project-mark"
        data-crew-project-mark={mark.id}
        data-working={mark.working > 0 ? "" : undefined}
        data-dimmed={focus !== null && focus !== mark.id ? "" : undefined}
        aria-pressed={focus === mark.id}
        aria-label={m.crewProjectMarkWords({
          name: mark.name,
          count,
          working: formatNumber(mark.working),
          idle: formatNumber(mark.idle),
        })}
        title={mark.name}
        tabIndex={interactive ? 0 : -1}
        onClick={() => onPick(mark.id)}
      >
        <span className="fm-crew-project-mark-count">{formatNumber(count)}</span>
        <span className="fm-crew-project-mark-text">
          <span className="fm-crew-project-mark-name" data-crew-project-mark-name>
            {mark.name}
          </span>
          <span className="fm-crew-project-mark-states">
            {mark.working > 0 && (
              <span>
                {workingMark}
                {formatNumber(mark.working)}
              </span>
            )}
            {mark.idle > 0 && (
              <span>
                {idleMark}
                {formatNumber(mark.idle)}
              </span>
            )}
          </span>
        </span>
      </button>
    );
  });
  if (marks.more)
    items.push(
      <button
        key=""
        type="button"
        className="fm-crew-project-mark fm-crew-project-mark-more"
        data-crew-project-mark=""
        tabIndex={interactive ? 0 : -1}
        onClick={onMore}
      >
        {m.crewProjectMarksMore({ count: marks.more.projects })}
      </button>,
    );
  const column = (side: "right" | "left", first: number) => {
    const held = items.filter((_, i) => i % 2 === first);
    if (held.length === 0) return null;
    return (
      <fieldset
        className="fm-crew-project-marks"
        data-side={side}
        aria-label={m.crewProjectMarks()}
        style={
          {
            width: CREW_WING.widthPx,
            "--crew-wing-gap": `${CREW_WING.gapPx}px`,
          } as React.CSSProperties
        }
      >
        {held}
      </fieldset>
    );
  };
  return (
    <>
      {column("right", 0)}
      {column("left", 1)}
    </>
  );
});
