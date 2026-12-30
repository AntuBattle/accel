import { join } from "node:path";
import { CLAUDE_PROVIDER_ID } from "@shared/providers";
import { afterEach, describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { type AccountBackend, statusFromHealth } from "../accounts/accountBackend";
import { CLAUDE_HAIKU_CATALOG_VERSION, type ClaudeModelRow } from "../claude/claudeModelCatalog";
import {
  acquireSessionLease,
  resetStoreLeasesForTest,
  sessionCount,
} from "../claude/claudeStoreLease";
import { createAccountStore } from "./accountStore";

/**
 * INA-77's two rules, each run over every case up to a bound on the real
 * store and lease: "Never overlap two clients that could both renew the
 * single-use refresh token", and a session's opening list is kept "through
 * the same guards" as a read of the account's own list.
 */

afterEach(() => resetStoreLeasesForTest());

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

async function settled(): Promise<void> {
  for (let i = 0; i < 4; i++) await new Promise((resolve) => setImmediate(resolve));
}

/** The store beside a stand-in first mate and crewmate that hold real leases. */
async function world(read: (configDir: string) => Promise<ClaudeModelRow[]>) {
  const dir = scratchDir("infinitary-claude-lists-");
  const configDir = join(dir, "claude-config");
  const seat = {
    client: undefined as (() => void) | undefined,
    opening: false,
    turn: undefined as { done: Promise<void>; end: () => void } | undefined,
    holds: 0,
    accountId: "",
    started: () => {},
  };
  /** As the seat's own: no client starts while the store holds it. */
  const attach = async () => {
    if (seat.client || seat.opening || seat.holds > 0) return;
    seat.opening = true;
    seat.client = await acquireSessionLease(configDir);
    seat.opening = false;
    seat.started();
  };
  const detach = () => {
    seat.client?.();
    seat.client = undefined;
  };
  const store = createAccountStore(
    { accountsDir: join(dir, "accounts") },
    {
      backends: [healthy],
      packaged: false,
      claudeConfigDir: () => configDir,
      rail: { protectedIds: () => [] },
      claudeList: {
        read: () => read(configDir),
        clientVersion: async () => CLAUDE_HAIKU_CATALOG_VERSION,
      },
      firstmateOnAccount: () => ({
        accountId: seat.accountId,
        turnRunning: seat.turn !== undefined,
      }),
      holdSeat: async () => {
        seat.holds += 1;
        await seat.turn?.done;
        detach();
        return () => {
          seat.holds -= 1;
          // A turn kept in the inbox starts once the hold ends.
          if (seat.turn) void attach();
        };
      },
    },
  );
  seat.accountId = (await store.vault.add(CLAUDE_PROVIDER_ID, "oauth", bridge)).id;
  return { ...store, configDir, seat, attach, detach, accountId: seat.accountId };
}

describe("a Claude account's list beside live sessions", () => {
  const ACTIONS = ["press", "pass", "seat", "turn", "crew", "answer"] as const;
  const LENGTH = 5;

  it(`never has a read and a session client in the account's folder at once, in every order of ${LENGTH} steps`, async () => {
    const orders = ACTIONS.length ** LENGTH;
    let overlaps = 0;
    let reads = 0;
    for (let order = 0; order < orders; order++) {
      resetStoreLeasesForTest();
      const running: (() => void)[] = [];
      const broken: string[] = [];
      const w = await world(async (configDir) => {
        reads += 1;
        if (sessionCount(configDir) > 0) broken.push("a read started beside a session");
        await new Promise<void>((resolve) => running.push(resolve));
        return ROWS;
      });
      w.seat.started = () => {
        if (running.length > 0) broken.push("the first mate started during a read");
      };
      let crew: (() => void) | undefined;
      let crewOpening = false;
      const steps: string[] = [];
      const pressed: Promise<unknown>[] = [];
      let rest = order;
      for (let step = 0; step < LENGTH; step++) {
        const action = ACTIONS[rest % ACTIONS.length] as (typeof ACTIONS)[number];
        rest = Math.floor(rest / ACTIONS.length);
        steps.push(action);
        if (action === "press") pressed.push(w.checkAccount(w.accountId));
        else if (action === "pass") pressed.push(w.served.retryDeferred());
        else if (action === "seat") {
          if (w.seat.client && !w.seat.turn) w.detach();
          else void w.attach();
        } else if (action === "turn") {
          if (w.seat.turn) {
            w.seat.turn.end();
            w.seat.turn = undefined;
          } else {
            let end = () => {};
            const done = new Promise<void>((resolve) => {
              end = resolve;
            });
            w.seat.turn = { done, end };
            void w.attach();
          }
        } else if (action === "crew") {
          if (crew) {
            crew();
            crew = undefined;
          } else if (!crewOpening) {
            crewOpening = true;
            void acquireSessionLease(w.configDir).then((release) => {
              if (running.length > 0) broken.push("a crewmate started during a read");
              crew = release;
              crewOpening = false;
            });
          }
        } else running.shift()?.();
        await settled();
      }
      // Let everything started finish before the next order.
      w.seat.turn?.end();
      w.seat.turn = undefined;
      for (let i = 0; i < 4; i++) {
        for (const answer of running.splice(0)) answer();
        await settled();
      }
      await Promise.all(pressed);
      crew?.();
      w.detach();
      overlaps += broken.length;
      expect(broken, steps.join(", ")).toEqual([]);
    }
    expect(overlaps).toBe(0);
    // The orders reach the read at all, or the rule above says nothing.
    expect(reads).toBeGreaterThan(orders / 10);
  }, 240_000);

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
    let account = w.accountId;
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
