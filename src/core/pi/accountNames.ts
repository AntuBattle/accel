import { ACCOUNT_LABEL_MAX, type AccountView } from "@shared/accounts";
import { formatNumber } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import { CLAUDE_PROVIDER_ID } from "@shared/providers";
import { cutText } from "@shared/textCut";
import type { AccountRecord } from "./accountRecord";

/**
 * The name a person gave a Claude account, with the sign-in email it was
 * given under, so it never labels another sign-in that takes the account
 * over. Other providers' names are their accounts' `label`, which nothing
 * rewrites.
 */
export type ChosenName = { text: string; email?: string };

export type NamedAccount = {
  id: string;
  providerId: string;
  label: string;
  name?: ChosenName;
  /** The email signed in now; absent while none has been read. */
  email?: string | undefined;
};

export type ShownName = {
  shown: string;
  /** What cards and records call it: a chosen name, else the account's own `label`. */
  label: string;
  /** The person's own name, when it is the one shown. */
  chosen?: string;
};

export function sameName(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/** "Account 2": what a Claude account is called until it is named. */
export function placeName(place: number): string {
  return m.accountsPanelPlace({ number: formatNumber(place + 1) });
}

/**
 * What each account is called, by id, in the order the vault lists them. No
 * two accounts of one provider get the same name: a chosen name is taken
 * before any default, and a default skips a name already taken. A Claude
 * account is named by its place, since its `label` is its sign-in email.
 */
export function shownAccountNames(accounts: readonly NamedAccount[]): Map<string, ShownName> {
  const names = new Map<string, ShownName>();
  const taken = new Map<string, Set<string>>();
  const free = (providerId: string, name: string) => {
    let held = taken.get(providerId);
    if (!held) {
      held = new Set();
      taken.set(providerId, held);
    }
    const key = name.trim().toLowerCase();
    if (held.has(key)) return false;
    held.add(key);
    return true;
  };
  const claude = accounts.filter((account) => account.providerId === CLAUDE_PROVIDER_ID);
  for (const { id, providerId, name, email } of claude) {
    if (!name) continue;
    if (name.email && email && !sameName(name.email, email)) continue;
    if (free(providerId, name.text))
      names.set(id, { shown: name.text, label: name.text, chosen: name.text });
  }
  claude.forEach((account, place) => {
    if (names.has(account.id)) return;
    let at = place;
    while (!free(account.providerId, placeName(at))) at++;
    names.set(account.id, { shown: placeName(at), label: account.label });
  });
  for (const account of accounts) {
    if (account.providerId === CLAUDE_PROVIDER_ID) continue;
    let shown = account.label;
    for (let copy = 2; !free(account.providerId, shown); copy++)
      shown = `${account.label} (${copy})`;
    names.set(account.id, { shown, label: account.label });
  }
  return new Map(
    accounts.flatMap(({ id }) => {
      const name = names.get(id);
      return name ? [[id, name] as const] : [];
    }),
  );
}

/** The names of the accounts a vault holds, which stays their only writer. */
export class AccountNames {
  constructor(
    private readonly accounts: () => readonly AccountRecord[],
    private readonly identity: (accountId: string) => string | undefined,
  ) {}

  /** What each account is called in Settings and in panels. */
  shown(): Map<string, ShownName> {
    return shownAccountNames(
      this.accounts().map((account) => ({ ...account, email: this.email(account) })),
    );
  }

  /**
   * Rows as the app reads them: a chosen name stands in for the label on
   * cards, activity and task records. An unnamed account keeps its label,
   * which says which sign-in it is.
   */
  records(accounts: readonly AccountRecord[]): AccountRecord[] {
    const names = this.shown();
    return accounts.map((account) => ({
      ...account,
      label: names.get(account.id)?.label ?? account.label,
    }));
  }

  /** A view with the names written over its stored label. */
  view(view: AccountView): AccountView {
    const name = this.shown().get(view.id);
    if (!name) return view;
    const { label, shown: shownName, chosen } = name;
    return { ...view, label, shownName, ...(chosen ? { chosenName: chosen } : {}) };
  }

  /** A Claude account's stored label and reported email, which a view writes its name over. */
  signIns(accountId: string): { label: string; identity: string | undefined } {
    const account = this.accounts().find((entry) => entry.id === accountId);
    return { label: account?.label ?? "", identity: this.identity(accountId) };
  }

  /**
   * Names the vault's own record. An empty name takes a Claude account back to
   * its default; another provider's account always has one. A name another
   * account of the provider shows is refused. One another account holds but
   * does not show, its sign-in having changed, moves to this account.
   */
  rename(account: AccountRecord, label: string): void {
    const text = cutText(label.trim(), ACCOUNT_LABEL_MAX);
    const claude = account.providerId === CLAUDE_PROVIDER_ID;
    if (!text && !claude) throw new Error(m.accountsNameEmpty());
    const siblings = this.accounts().filter(
      (entry) => entry.providerId === account.providerId && entry.id !== account.id,
    );
    const names = this.shown();
    if (text && siblings.some((entry) => sameName(names.get(entry.id)?.shown ?? "", text)))
      throw new Error(m.accountsNameTaken({ name: text }));
    if (!claude) account.label = text;
    else if (!text) delete account.name;
    else {
      for (const entry of siblings)
        if (entry.name && sameName(entry.name.text, text)) delete entry.name;
      const email = this.email(account);
      account.name = { text, ...(email ? { email } : {}) };
    }
  }

  /**
   * The email an account signs in with now, as far as it has been read. The
   * label comes first: every credential read writes a Claude account's email
   * into it, while the last status may still name the sign-in before.
   */
  private email(account: AccountRecord): string | undefined {
    if (account.label.includes("@")) return account.label;
    const identity = this.identity(account.id);
    return identity?.includes("@") ? identity : undefined;
  }
}
