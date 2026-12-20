import type { WebContents } from "electron";

/**
 * The windows whose Herdr terminal holds the keyboard. The window's key
 * commands step aside for these (./keyboard.ts) so Herdr hears every key but
 * the two that belong to the card.
 */
const focused = new WeakSet<WebContents>();

export function herdrTerminalFocused(contents: WebContents): boolean {
  return focused.has(contents);
}

export function setHerdrTerminalFocus(contents: WebContents, on: boolean): void {
  if (on) focused.add(contents);
  else focused.delete(contents);
}
