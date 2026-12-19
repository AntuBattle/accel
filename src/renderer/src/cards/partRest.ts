import { type FocusEvent, type KeyboardEvent, type PointerEvent, useRef } from "react";
import { useKeyRest } from "./TaskKey";

/**
 * What a part's row does so resting on it, or focusing it with the keyboard,
 * opens the part's summary as a task key does, and Escape lets go (the
 * record's parts, `RecordHead`; its parts tree, `RecordTree`).
 */
export function usePartRest(taskId: string) {
  const rest = useKeyRest(taskId);
  const rested = useRef(false);
  const restOn = (anchor: HTMLElement | null) => {
    rested.current = anchor !== null;
    rest(anchor);
  };
  return {
    restOn,
    handlers: {
      onPointerEnter: (event: PointerEvent<HTMLElement>) => restOn(event.currentTarget),
      onPointerLeave: () => restOn(null),
      onPointerDown: () => restOn(null),
      onFocus: (event: FocusEvent<HTMLElement>) => {
        const row = event.currentTarget;
        if (!row.matches(":focus-visible")) return;
        // Once the window has brought the row into view, where its summary goes.
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            if (row.ownerDocument.activeElement === row) restOn(row);
          }),
        );
      },
      onBlur: () => restOn(null),
      onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
        if (event.key !== "Escape" || !rested.current) return;
        event.stopPropagation();
        restOn(null);
      },
    },
  };
}
