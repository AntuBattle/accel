import { join } from "node:path";
import { type ModelInfo, query } from "@anthropic-ai/claude-agent-sdk";
import { CLAUDE_PROVIDER_ID } from "@shared/providers";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MOCK_CLAUDE_OAUTH_TOKEN } from "../../../tests/e2e/mockClaudeClient";
import { answerText, type StubApi, startStubApi } from "../../../tests/helpers/anthropicDialect";
import { claudeSeatBox, seatBoxesFlushed } from "../../../tests/helpers/claudeSeatHarness";
import { codingSpec } from "../../../tests/helpers/codingSession";
import { seatSpec } from "../../../tests/helpers/seatSession";
import { type AccountBackend, statusFromHealth } from "../accounts/accountBackend";
import { createAccountStore } from "../models/accountStore";
import { appPathsFor } from "../paths";
import type { ModelSession, SessionSpec } from "../session/session";
import { withIdleClaudeQuery } from "./claudeIdleQuery";
import { CLAUDE_HAIKU_CATALOG_VERSION, claudeOpeningRows } from "./claudeModelCatalog";
import { hasActiveSession, resetStoreLeasesForTest } from "./claudeStoreLease";
import { createClaudeSessionFactory } from "./session";

/**
 * Intent (INA-77): "keep the list each Claude session already receives when
 * it opens ... Confirm on the stand-in client that a session's opening list
 * equals the catalog read's before relying on it", and "let that client go,
 * read, and let its next message reattach the same conversation".
 *
 * The SDK's co-released client runs boxed (`claudeSeatBox`: a throwaway
 * HOME and a dummy subscription token) against a local stub of the Anthropic
 * API. No real sign-in, credential or account is used.
 */

const INSTRUCTION = "Answer in one line.";
/** No client lists it, so the client appends its own row for it. */
const UNLISTED = "claude-opus-9-9";

let api: StubApi;
beforeEach(async () => {
  api = await startStubApi((body) => JSON.stringify(body.system ?? "").includes(INSTRUCTION));
  api.answer((request, res) => answerText(request, res, "Noted."));
});
afterEach(async () => {
  try {
    await seatBoxesFlushed();
  } finally {
    await api.close();
  }
  resetStoreLeasesForTest();
});

function boxed() {
  const box = claudeSeatBox(api);
  const opened: { rows: ModelInfo[]; asked: string | undefined }[] = [];
  const upkeep = new Set<(now: number) => void>();
  const factory = createClaudeSessionFactory({
    configDir: box.configDir,
    records: () => box.store,
    clock: {
      now: () => Date.now(),
      register: (_name, _period, tick) => {
        upkeep.add(tick);
        return () => upkeep.delete(tick);
      },
    },
    log: (line) => box.logs.push(line),
    env: () => box.env,
    onModels: (_accountId, rows, asked) => opened.push({ rows, asked }),
  });
  /** The model list read's own idle client, boxed the same way. */
  const catalogRead = () =>
    withIdleClaudeQuery(
      {
        cwd: box.cwd,
        timeoutMs: 30_000,
        timeoutText: "no list",
        env: {
          HOME: box.home,
          CLAUDE_CONFIG_DIR: box.configDir,
          CLAUDE_CODE_TMPDIR: box.home,
          ANTHROPIC_BASE_URL: api.url,
          CLAUDE_CODE_OAUTH_TOKEN: MOCK_CLAUDE_OAUTH_TOKEN,
        },
        // The co-released client, as the sessions run: never an installed one.
        factory: ({ prompt, options }) => {
          const { pathToClaudeCodeExecutable: _installed, ...rest } = options;
          return query({ prompt, options: rest });
        },
      },
      (client) => client.supportedModels(),
    );
  const close = async (session: ModelSession) => {
    session.dispose();
    for (const tick of upkeep) tick(Date.now() + 60_000);
    await session.closed();
  };
  return { box, factory, opened, catalogRead, close };
}

type Box = ReturnType<typeof boxed>;

const seat = (m: Box, model: string): SessionSpec =>
  seatSpec({
    cwd: m.box.cwd,
    sessionsDir: join(m.box.home, "firstmate", "sessions"),
    claudeDir: appPathsFor(m.box.home).firstmateClaudeDir,
    binding: { backend: "claude", accountId: "acct" },
    model: { provider: "anthropic-claude", id: model },
    tools: [],
    instructions: { text: INSTRUCTION, sha: "sha-instructions" },
  });

const crewmate = (m: Box, model: string): SessionSpec =>
  codingSpec({
    binding: { backend: "claude", accountId: "acct" },
    cwd: m.box.cwd,
    instructions: INSTRUCTION,
    model: { provider: "anthropic-claude", id: model },
    recordDir: join(m.box.home, "crewmates", "task", "sessions"),
  });

describe("the model list a Claude session opens with, on the real client", () => {
  it.each([
    ["the first mate's", seat],
    ["a crewmate's", crewmate],
  ])(
    "%s is the model read's list, plus a row for an unlisted model it asked for",
    async (_role, specOf) => {
      const m = boxed();
      const read = await m.catalogRead();
      const session = await m.factory.open(specOf(m, UNLISTED));
      await session.prompt("Hello.");
      await expect.poll(() => m.opened.length).toBeGreaterThan(0);

      const { rows, asked } = m.opened[0] as (typeof m.opened)[number];
      expect(asked).toBe(UNLISTED);
      const { own, asked: added } = claudeOpeningRows(rows, asked);
      expect(added?.value).toBe(UNLISTED);
      expect(own).toEqual(read);
      await m.close(session);
    },
    60_000,
  );

  it("lets the idle first mate go for Check for new models, and its next turn resumes the conversation", async () => {
    const m = boxed();
    const session = await m.factory.open(seat(m, "claude-opus-5-5"));
    await session.prompt("Remember the word cobalt.");
    const id = session.sessionId;
    const reads: number[] = [];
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
    let accountId = "";
    const store = createAccountStore(
      { accountsDir: join(m.box.home, "accounts") },
      {
        backends: [healthy],
        packaged: false,
        claudeConfigDir: () => m.box.configDir,
        rail: { protectedIds: () => [] },
        claudeList: {
          // A second real client in the same folder, under the store's lease.
          read: async () => {
            reads.push((await m.catalogRead()).length);
            return [
              { value: "claude-opus-5-5", displayName: "Opus 5.5" },
              { value: "claude-haiku-5-5", displayName: "Haiku 5.5" },
            ];
          },
          clientVersion: async () => CLAUDE_HAIKU_CATALOG_VERSION,
        },
        firstmateOnAccount: () => ({ accountId, turnRunning: session.isStreaming() }),
        holdSeat: async () => {
          await session.detach?.();
          return () => {};
        },
      },
    );
    accountId = (
      await store.vault.add(CLAUDE_PROVIDER_ID, "oauth", {
        prompt: async () => "answer",
        notify: () => {},
        openExternal: async () => {},
      })
    ).id;
    expect(hasActiveSession(m.box.configDir)).toBe(true);

    expect(await store.checkAccount(accountId)).toBe("checked");
    expect(reads).toHaveLength(1);

    await session.prompt("Which word?");
    expect(session.sessionId).toBe(id);
    const sent = JSON.stringify(api.requests.at(-1)?.body.messages);
    expect(sent).toContain("Remember the word cobalt.");
    expect(sent).toContain("Which word?");
    await m.close(session);
  }, 60_000);
});
