import { focusWithRing } from "@infinitary/ui";
import { type KeyboardEvent as ReactKeyboardEvent, type RefObject, useState } from "react";

/**
 * One Tab stop over a list with the arrows, Home and End inside it
 * (docs/keyboard.md). Each stop is an element marked `data-features-stop`.
 */
export function useRoving(root: RefObject<HTMLElement | null>, stops: readonly string[]) {
  const [stop, setStop] = useState<string | null>(null);
  const current = stops.includes(stop ?? "") ? stop : (stops[0] ?? null);
  function onKeyDown(event: ReactKeyboardEvent<HTMLElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const at = stops.indexOf(current ?? "");
    const next =
      event.key === "ArrowDown" || event.key === "ArrowRight"
        ? Math.min(stops.length - 1, at + 1)
        : event.key === "ArrowUp" || event.key === "ArrowLeft"
          ? Math.max(0, at - 1)
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? stops.length - 1
              : -1;
    const id = stops[next];
    if (!id) return;
    event.preventDefault();
    setStop(id);
    const target = root.current?.querySelector<HTMLElement>(
      `[data-features-stop="${CSS.escape(id)}"]`,
    );
    if (!target) return;
    // A Row draws its own button inside the list item that carries the stop.
    focusWithRing(
      target instanceof HTMLButtonElement ? target : (target.querySelector("button") ?? target),
    );
  }
  return (id: string) => ({
    tabIndex: id === current ? 0 : -1,
    onFocus: () => setStop(id),
    onKeyDown,
  });
}
