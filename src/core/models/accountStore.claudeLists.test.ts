import { join } from "node:path";
import { CLAUDE_PROVIDER_ID } from "@shared/providers";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { type AccountBackend, statusFromHealth } from "../accounts/accountBackend";
import { CLAUDE_HAIKU_CATALOG_VERSION, type ClaudeModelRow } from "../claude/claudeModelCatalog";
import { createAccountStore } from "./accountStore";

/**
 * INA-77, run over every case up to a bound on the real store: a session's
 * opening list is kept "through the same guards" as a read of the account's
 * own list.
 */

const healthy: AccountBackend = {
  id: "claude",
  authTypes: () => ["oauth"],
  login: async () => {},
  logout: async () => undefined,
  health: async () => ({ state: "healthy", authType: "oauth" }),
  renew: async () => ({ outcome: "renewed" }),
  status: async () => statusFromHealth({ state: "healthy", authType: "oauth" }),
  binding: () => ({ via: "default-login" }),
};
const bridge = { prompt: async () => "answer", notify: () => {}, openExternal: async () => {} };

const row = (id: string): ClaudeModelRow => ({ value: id, resolvedModel: id, displayName: id });
const ROWS = [
  row("claude-fable-5-2"),
  row("claude-opus-5-6"),
  row("claude-sonnet-5-6"),
  row("claude-haiku-5-5"),
  row("claude-opus-4-8"),
];

/** The store on a stand-in for the read of an account's own list. */
async function world(read: () => Promise<ClaudeModelRow[]>) {
  const dir = scratchDir("infinitary-claude-lists-");
  const store = createAccountStore(
    { accountsDir: join(dir, "accounts") },
    {
      backends: [healthy],
      packaged: false,
      claudeConfigDir: () => join(dir, "claude-config"),
      rail: { protectedIds: () => [] },
      claudeList: { read, clientVersion: async () => CLAUDE_HAIKU_CATALOG_VERSION },
    },
  );
  await store.vault.add(CLAUDE_PROVIDER_ID, "oauth", bridge);
  return store;
}

describe("a Claude account's list from a session's opening", () => {
  it("names no model after a session opens but one its own rows name or the last read named, for every list, asked model and earlier read", async () => {
    const UNLISTED = "claude-opus-9-9";
    const askedFor = [undefined, "claude-opus-5-6", UNLISTED];
    const earlier: (string[] | undefined)[] = [
      undefined,
      ["claude-opus-4-8", "claude-haiku-5-5"],
      ["claude-opus-4-8", "claude-haiku-5-5", UNLISTED],
    ];
    let next: ClaudeModelRow[] = [];
    const w = await world(async () => next);
    let account = "";
    for (let subset = 0; subset < 2 ** ROWS.length; subset++) {
      for (const asked of askedFor) {
        for (const before of earlier) {
          // A fresh account each case: what one holds never carries over.
          account = (await w.vault.add(CLAUDE_PROVIDER_ID, "oauth", bridge)).id;
          await w.vault.status(account, { refresh: true });
          if (before) {
            next = before.map(row);
            await w.served.refresh(account);
          }
          const listed = ROWS.filter((_, i) => subset & (1 << i));
          const appended = asked && !listed.some((entry) => entry.value === asked);
          await w.noteClaudeSessionModels(
            account,
            appended ? [...listed, row(asked)] : listed,
            asked,
          );
          const allowed = new Set([...listed.map((entry) => entry.value), ...(before ?? [])]);
          const served = w.served.read(account)?.models.map((model) => model.id) ?? [];
          expect(
            served.filter((id) => !allowed.has(id)),
            `subset ${subset}, asked ${asked}, before ${before}`,
          ).toEqual([]);
        }
      }
    }
  }, 240_000);
});
