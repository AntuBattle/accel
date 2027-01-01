import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CLAUDE_PROVIDER_ID } from "@shared/providers";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { shownAccountNames } from "./accountNames";
import { AccountVault } from "./accountVault";

/**
 * The ask: every account shows one saved name, Account 1, Account 2 until the
 * person names it, the same in Settings and in panels; no two accounts of one
 * provider show the same name, and a name never labels another sign-in.
 */

const HOME = "home@example.com";
const WORK = "work@example.com";
const OTHER = "other@example.com";

/** A vault holding Claude accounts as a sign-in leaves them: each labeled by its email. */
function claudeVault(emails: readonly string[]) {
  const accountsDir = join(scratchDir("account-names"), "accounts");
  mkdirSync(accountsDir, { recursive: true });
  const ids = emails.map((_, place) => `acct-${place}`);
  writeFileSync(
    join(accountsDir, "registry.json"),
    JSON.stringify({
      version: 1,
      pins: {},
      accounts: emails.map((label, place) => ({
        id: ids[place],
        providerId: CLAUDE_PROVIDER_ID,
        kind: "subscription_oauth",
        label,
        enabled: true,
        createdAt: place,
      })),
    }),
  );
  const paths = { accountsDir };
  return { paths, ids, vault: AccountVault.create(paths) };
}

const shownBy = (vault: AccountVault) =>
  [...vault.names.shown().values()].map((name) => name.shown);

/** What the client reports on a credential read. */
const reads = (vault: AccountVault, id: string, email: string) =>
  vault.noteCredentialRead(id, undefined, { label: email });

describe("a chosen account name", () => {
  it("replaces the default for Settings, cards and a restarted app, and survives a sign-in read", () => {
    const { paths, ids, vault } = claudeVault([HOME, WORK]);
    const [home = "", work = ""] = ids;
    expect(shownBy(vault)).toEqual(["Account 1", "Account 2"]);
    // An unnamed account still says which sign-in it is on cards and records.
    expect(vault.list().map((account) => account.label)).toEqual([HOME, WORK]);

    vault.rename(work, "  Work ");
    reads(vault, home, HOME);
    reads(vault, work, WORK);

    for (const each of [vault, AccountVault.create(paths)]) {
      expect(shownBy(each)).toEqual(["Account 1", "Work"]);
      expect(each.list().map((account) => account.label)).toEqual([HOME, "Work"]);
      expect(each.viewsNow().map((view) => [view.shownName, view.chosenName])).toEqual([
        ["Account 1", undefined],
        ["Work", "Work"],
      ]);
      expect(each.names.signIns(work).label).toBe(WORK);
    }
  });

  it("gives way while another email is signed in, and returns with the first", () => {
    const { ids, vault } = claudeVault([HOME]);
    const [home = ""] = ids;
    vault.rename(home, "Home");
    reads(vault, home, OTHER);
    expect(shownBy(vault)).toEqual(["Account 1"]);
    expect(vault.get(home)?.label).toBe(OTHER);
    reads(vault, home, HOME);
    expect(shownBy(vault)).toEqual(["Home"]);
  });

  it("goes back to the default when emptied", () => {
    const { ids, vault } = claudeVault([HOME]);
    const [home = ""] = ids;
    vault.rename(home, "Home");
    vault.rename(home, "  ");
    expect(shownBy(vault)).toEqual(["Account 1"]);
    expect(vault.get(home)?.label).toBe(HOME);
  });

  it("is refused when another account of the provider shows it, chosen or default", () => {
    const { ids, vault } = claudeVault([HOME, WORK]);
    const [home = "", work = ""] = ids;
    expect(() => vault.rename(work, "account 1")).toThrow(/already called/);
    vault.rename(home, "Main");
    expect(() => vault.rename(work, "MAIN")).toThrow(/already called/);
    expect(shownBy(vault)).toEqual(["Main", "Account 2"]);
  });

  it("makes a default skip a number a chosen name took", () => {
    const { ids, vault } = claudeVault([HOME, WORK]);
    const [home = "", work = ""] = ids;
    vault.rename(home, "Main");
    vault.rename(work, "Account 1");
    vault.rename(home, "");
    expect(shownBy(vault)).toEqual(["Account 2", "Account 1"]);
  });

  it("numbers a second account that carries another's label", () => {
    const codex = (id: string, label: string) => ({ id, providerId: "openai-codex", label });
    const names = shownAccountNames([
      codex("a", "Personal"),
      codex("b", "Personal (2)"),
      codex("c", "personal"),
    ]);
    expect([...names.values()].map((name) => name.shown)).toEqual([
      "Personal",
      "Personal (2)",
      "personal (3)",
    ]);
  });
});

/**
 * Bounded check of both rules on the real vault: every run of up to three
 * steps over three Claude accounts, where a step names one account (or empties
 * its name) or signs it in under one of two emails.
 */
const NAMES = ["", "account 1", "Account 2", "Work"];
const EMAILS = [HOME, OTHER];
const STEPS = 3;

type Step = { place: number } & ({ name: string } | { email: string });

const STEP_CHOICES: Step[] = [0, 1, 2].flatMap((place) => [
  ...NAMES.map((name) => ({ place, name })),
  ...EMAILS.map((email) => ({ place, email })),
]);

function* runs(prefix: Step[] = []): Generator<Step[]> {
  if (prefix.length === STEPS) {
    yield prefix;
    return;
  }
  for (const step of STEP_CHOICES) yield* runs([...prefix, step]);
}

describe("every run of three renames and sign-ins", () => {
  it("never shows one name twice, nor a name under an email it was not given to", () => {
    const first = [HOME, WORK, HOME];
    const { paths, ids } = claudeVault(first);
    const registry = join(paths.accountsDir, "registry.json");
    const start = JSON.stringify(JSON.parse(readFileSync(registry, "utf8")));
    let cases = 0;
    for (const run of runs()) {
      cases++;
      writeFileSync(registry, start);
      const vault = AccountVault.create(paths);
      const signedIn = [...first];
      /** The email each name was last given to an account under. */
      const given = first.map(() => new Map<string, string>());
      for (const step of run) {
        const id = ids[step.place] ?? "";
        if ("email" in step) {
          reads(vault, id, step.email);
          signedIn[step.place] = step.email;
        } else {
          try {
            vault.rename(id, step.name);
            given[step.place]?.set(step.name.toLowerCase(), signedIn[step.place] ?? "");
          } catch (refused) {
            expect(String(refused)).toMatch(/already called/);
          }
        }
        const names = [...vault.names.shown().values()];
        const shown = names.map((name) => name.shown.toLowerCase());
        expect(new Set(shown).size, JSON.stringify(run)).toBe(shown.length);
        names.forEach((name, place) => {
          if (name.chosen === undefined) return;
          expect(given[place]?.get(name.chosen.toLowerCase()), JSON.stringify(run)).toBe(
            signedIn[place],
          );
        });
      }
    }
    expect(cases).toBe(STEP_CHOICES.length ** STEPS);
  }, 120_000);
});
