import { CLAUDE_CLIENT_MISSING_TEXT } from "@shared/claudeClient";
import { accessFlagSettings, readClaudeAccess } from "../claude/claudeAccess";
import { claudeClientVersion, resolveClaudeExecutable } from "../claude/claudeCli";
import {
  type ClaudeModelRow,
  claudeCatalogIsBuiltInPicker,
  claudeCatalogIsOutdated,
  claudeServedModels,
  readClaudeModelCatalog,
} from "../claude/claudeModelCatalog";
import { tryExclusiveStoreTask } from "../claude/claudeStoreLease";
import type { CatalogAccount, CatalogReader, CatalogReadResult } from "./servedModels";

/**
 * The runtime read for the one subscription served by its own client
 * (docs/model-lists.md). It asks the client the account runs under - the
 * only authority on what that subscription serves on this machine - and
 * reports a failure as a failure, never as an empty catalog.
 *
 * Claude: the installed client's own account-aware catalog
 * (`supportedModels()`), read in the account's own folder - never another
 * login's, which may serve another plan's models - under that folder's store lease as a one-shot that
 * DEFERS while a session holds the store - the same courtesy the idle
 * rejection request pays (claudeAuth.ts), unless `makeRoom` gets the holder
 * to let go first. A deferred read keeps what is in hand and is retried on
 * the next pass.
 */
export function claudeListReader(options: {
  configDir: (account: CatalogAccount) => string;
  read?: (configDir: string) => Promise<ClaudeModelRow[]>;
  clientVersion?: () => Promise<string | undefined>;
  /**
   * Asked when a session holds the store: a release when that session let
   * its client go for this read, undefined to leave the read deferred.
   */
  makeRoom?: (account: CatalogAccount, configDir: string) => Promise<(() => void) | undefined>;
}): CatalogReader {
  const read =
    options.read ??
    (async (configDir: string) =>
      readClaudeModelCatalog({
        configDir,
        utilityQos: true,
        settings: accessFlagSettings(await readClaudeAccess()),
      }));
  const version = options.clientVersion ?? installedClaudeVersion;
  return async (account) => {
    const configDir = options.configDir(account);
    const task = async (): Promise<
      { ok: true; rows: ClaudeModelRow[]; version?: string } | { ok: false; error: string }
    > => {
      try {
        return { ok: true, rows: await read(configDir), version: await version() };
      } catch (caught) {
        return { ok: false, error: caught instanceof Error ? caught.message : String(caught) };
      }
    };
    let claimed = await tryExclusiveStoreTask(configDir, task);
    if (!claimed.ran && claimed.refusal === "session_active") {
      const release = await options.makeRoom?.(account, configDir);
      if (release) {
        try {
          claimed = await tryExclusiveStoreTask(configDir, task);
        } finally {
          release();
        }
      }
    }
    if (!claimed.ran) return { status: "deferred" };
    const outcome = claimed.value;
    if (!outcome.ok) {
      if (outcome.error === CLAUDE_CLIENT_MISSING_TEXT)
        return { status: "failed", reason: "no_client" };
      if (/in time/i.test(outcome.error)) return { status: "failed", reason: "timeout" };
      return { status: "failed", reason: "error", detail: outcome.error };
    }
    return claudeListResult(outcome.rows, outcome.version);
  };
}

/** A client's rows as a read's answer, whichever client session they came from. */
export function claudeListResult(
  rows: readonly ClaudeModelRow[],
  version: string | undefined,
): CatalogReadResult {
  if (claudeCatalogIsOutdated(rows, version)) {
    return {
      status: "failed",
      reason: "unrecognised",
      detail: "client catalog predates Haiku 5.5",
    };
  }
  if (claudeCatalogIsBuiltInPicker(rows)) {
    return {
      status: "failed",
      reason: "unrecognised",
      detail: "client answered with aliases only, the shape of its built-in picker",
    };
  }
  return { status: "ok", models: claudeServedModels(rows) };
}

/** The installed client's version, for the outdated-catalog guard. */
export async function installedClaudeVersion(): Promise<string | undefined> {
  const executable = resolveClaudeExecutable();
  return executable ? claudeClientVersion(executable) : undefined;
}
