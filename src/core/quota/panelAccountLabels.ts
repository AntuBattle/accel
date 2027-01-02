import type { PanelSignInName } from "@shared/panelSignIns";
import { CLAUDE_PROVIDER_ID } from "@shared/providers";
import { type QuotaProviderView, type QuotaSnapshotView, servedProviderOf } from "@shared/quota";
import { placeName, type ShownName, sameName } from "../pi/accountNames";

/**
 * What a panel and a card call each account
 * (`QuotaProviderView.panelAccountLabel`; docs/personal-panels.md, "The
 * app's own data: the reads a panel declares"): the name Settings shows it by
 * (`shownAccountNames`), so a Claude row never carries the sign-in email the
 * vault keeps as its label. A row of an account the vault does not list here
 * keeps its `accountLabel`, except a Claude one, which gets no name.
 */
export function stampPanelAccountLabels(
  snapshot: QuotaSnapshotView,
  names: ReadonlyMap<string, ShownName>,
): QuotaSnapshotView {
  return {
    ...snapshot,
    providers: snapshot.providers.map((row) => stampRow(row, names)),
  };
}

function stampRow(
  row: QuotaProviderView,
  names: ReadonlyMap<string, ShownName>,
): QuotaProviderView {
  const { panelAccountLabel: _was, ...rest } = row;
  const known = row.accountId === undefined ? undefined : names.get(row.accountId);
  // Cards and records read `accountLabel`, which a saved reading took before a rename.
  const renamed =
    known && rest.accountLabel !== undefined ? { ...rest, accountLabel: known.label } : rest;
  const panel =
    known?.shown ??
    (servedProviderOf(row.provider) === CLAUDE_PROVIDER_ID ? undefined : row.accountLabel);
  return panel === undefined ? renamed : { ...renamed, panelAccountLabel: panel };
}

/**
 * A Claude account as a vault lists it: its label, the email its client last
 * reported, and its name: the one shown here, or the one chosen for it on a
 * computer that runs work.
 */
type ClaudeSignIn = {
  label: string;
  identity?: string | undefined;
  shownName?: string | undefined;
  chosenName?: string | undefined;
};

/**
 * The name each Claude sign-in email goes by in the published views' lines
 * (`QuotaSnapshotView.panelSignInNames`): the vault's label and the email its
 * client reports both name an account, and a line says either. This computer's
 * accounts take the names their quota rows take; the accounts of computers
 * that run work their chosen names, and otherwise, with the sign-ins
 * `earlier` named that neither lists now (a removed account, a computer that
 * has not said its sign-ins since the home started), the places after them, so
 * an old line about an account no longer listed still names it, and no name
 * stands for two accounts. A sign-in is a string holding "@": the vault's own
 * words for a Claude account it has no email for ("Personal", "Account #2")
 * are no one's.
 */
export function panelSignInNames(
  here: readonly ClaudeSignIn[],
  there: readonly ClaudeSignIn[],
  earlier: readonly PanelSignInName[] = [],
): PanelSignInName[] {
  const named = new Map<string, PanelSignInName>();
  const nameOf = (signIn: string) => named.get(signIn.toLowerCase())?.name;
  const name = (signIns: readonly string[], as: string) => {
    for (const signIn of signIns)
      if (nameOf(signIn) === undefined) named.set(signIn.toLowerCase(), { signIn, name: as });
  };
  const used: string[] = [];
  here.forEach((account, place) => {
    const as = account.shownName ?? placeName(place);
    used.push(as);
    name(signInsOf(account), as);
  });
  const others: { signIns: string[]; chosen?: string | undefined }[] = there.map((account) => ({
    signIns: signInsOf(account),
    chosen: account.chosenName,
  }));
  const earlierAccounts = new Map<string, string[]>();
  for (const entry of earlier)
    earlierAccounts.set(entry.name, [...(earlierAccounts.get(entry.name) ?? []), entry.signIn]);
  for (const signIns of earlierAccounts.values()) others.push({ signIns });
  let next = here.length;
  const nextPlace = () => {
    let place = placeName(next++);
    while (used.some((taken) => sameName(taken, place))) place = placeName(next++);
    return place;
  };
  for (const { signIns, chosen } of others) {
    if (signIns.every((signIn) => nameOf(signIn) !== undefined)) continue;
    const known = signIns.map(nameOf).find((found) => found !== undefined);
    name(signIns, known ?? chosen ?? nextPlace());
  }
  return [...named.values()];
}

function signInsOf(account: ClaudeSignIn): string[] {
  return [account.label, account.identity ?? ""].filter((text) => text.includes("@"));
}
