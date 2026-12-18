import { useSyncExternalStore } from "react";

/**
 * Whether Herdr is installed on this computer (docs/herdr.md, "The card"):
 * asked of the main process once per page, since a Herdr put on the search
 * path later shows at the next start. `undefined` until it answers; the
 * button stays hidden and the command runs until then.
 */
let installed: boolean | undefined;
let asked = false;
const listeners = new Set<() => void>();

function ask(): void {
  if (asked) return;
  asked = true;
  void window.infinitary.app.herdr
    .available()
    .then((answer) => {
      installed = answer.installed;
      for (const listener of listeners) listener();
    })
    .catch(() => {
      asked = false;
    });
}

export function herdrInstalled(): boolean | undefined {
  ask();
  return installed;
}

export function useHerdrInstalled(): boolean | undefined {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      ask();
      return () => listeners.delete(listener);
    },
    () => installed,
    () => undefined,
  );
}
