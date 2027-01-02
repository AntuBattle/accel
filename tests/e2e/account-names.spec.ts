import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { appPathsFor } from "../../src/core/paths";
import * as m from "../../src/shared/i18n/messages.generated";
import { CLAUDE_PROVIDER_ID } from "../../src/shared/providers";
import { scratchDir } from "../helpers/scratchDirs";
import { seedAccountRegistry, seedAccountRoot, seedAccountStore } from "./accountFixtures";
import { NO_CLAUDE_LOGIN_USER } from "./claudeSeat";
import { panelBody } from "./frames";
import { launchApp } from "./launch";
import { claudeOwnFolderLogins } from "./mockClaudeClient";
import { seedQuotaFixture } from "./quotaFixtures";
import { pressKey, typeInto } from "./windowKeys";

/**
 * The ask: name each account with a pencil in Settings, have the panels show that
 * name instead of "Account 1" and "Account 2", and edit the same name there.
 * @journey-area src/core/pi/accountNames.ts
 * @journey-area src/renderer/src/design/core/AccountName.tsx
 */

const PANEL = "account-names";
const LOGINS = [
  {
    id: "acct_claude_home",
    email: "home@example.com",
    accountUuid: "11111111-1111-1111-1111-111111111111",
  },
  {
    id: "acct_claude_work",
    email: "work@example.com",
    accountUuid: "22222222-2222-2222-2222-222222222222",
  },
] as const;

const SOURCE = `import type { PanelProps, PanelQuotaSnapshot } from "@infinitary/contracts";
import { AccountName } from "@infinitary/ui";
import { useEffect, useState } from "react";

export default function Panel({ reads, settings }: PanelProps) {
  const [snapshot, setSnapshot] = useState<PanelQuotaSnapshot>(null);
  useEffect(() => reads.subscribe("quota.snapshot", setSnapshot), [reads]);
  return (
    <ul>
      {snapshot?.providers.map((provider, place) => (
        <li key={provider.accountId ?? place}>
          <AccountName
            name={provider.accountLabel ?? provider.label}
            accountId={provider.accountId}
            settings={settings}
          />
        </li>
      ))}
    </ul>
  );
}
`;

const [HOME_LOGIN, WORK_LOGIN] = LOGINS;

function seed() {
  const userDataDir = scratchDir("infinitary-account-names-");
  seedAccountRoot(userDataDir);
  for (const { id } of LOGINS) seedAccountStore(userDataDir, CLAUDE_PROVIDER_ID, id);
  seedAccountRegistry(
    userDataDir,
    LOGINS.map(({ id, email }, index) => ({
      id,
      providerId: CLAUDE_PROVIDER_ID,
      kind: "subscription_oauth",
      label: email,
      enabled: true,
      createdAt: index + 1,
    })),
  );
  const panel = join(appPathsFor(userDataDir).personalWorkspaceDir, PANEL);
  mkdirSync(panel, { recursive: true });
  writeFileSync(
    join(panel, "manifest.json"),
    JSON.stringify({
      api: 2,
      title: "Account names",
      size: "content",
      reads: ["quota.snapshot"],
      actions: ["account-rename"],
    }),
  );
  writeFileSync(join(panel, "panel.tsx"), SOURCE);
  const quota = seedQuotaFixture(join(userDataDir, "quota"), {
    generatedAt: new Date().toISOString(),
    providers: LOGINS.map(({ id, email }) => ({
      provider: CLAUDE_PROVIDER_ID,
      label: "Claude",
      accountId: id,
      accountLabel: email,
      status: "ok",
      stale: false,
      windows: [{ id: "session", label: "session", percentRemaining: 60 }],
    })),
  });
  return { userDataDir, quota };
}

const accountRow = (page: Page, id: string) => page.locator(`[data-account-row="${id}"]`);

async function openIntelligence(page: Page) {
  await pressKey(page.getByRole("button", { name: "Settings", exact: true }), "Enter");
  await pressKey(page.getByRole("tab", { name: "Intelligence", exact: true }), "Enter");
}

test("an account named in Settings or in a panel reads the same in both, after a restart too", async () => {
  const { userDataDir, quota } = seed();
  const launch = () =>
    launchApp({
      userDataDir,
      env: { INFINITARY_QUOTA_FIXTURE_DIR: quota, USER: NO_CLAUDE_LOGIN_USER },
      prepareHome: claudeOwnFolderLogins(
        userDataDir,
        LOGINS.map((login) => ({ ...login, plan: "max" })),
      ),
    });
  const place = (number: number) => m.accountsPanelPlace({ number: String(number) });
  const rename = (name: string) => m.settingsSubscriptionsRenameAccount({ name });

  const first = await launch();
  try {
    const { page } = first;
    const panel = panelBody(page, PANEL);
    await expect(panel.locator("li")).toHaveText([place(1), place(2)]);

    await openIntelligence(page);
    const home = accountRow(page, HOME_LOGIN.id);
    await pressKey(home.getByRole("button", { name: rename(place(1)), exact: true }), "Enter");
    await typeInto(home.getByPlaceholder(place(1)), "Home");
    await page.keyboard.press("Enter");
    await expect(home.locator("[data-account-name]")).toContainText("Home");
    await expect(home).toContainText(HOME_LOGIN.email);
    await page.keyboard.press("Escape");
    await expect(panel.locator("li")).toHaveText(["Home", place(2)]);

    await pressKey(panel.getByRole("button", { name: rename(place(2)), exact: true }), "Enter");
    await typeInto(panel.getByRole("textbox"), "home");
    await page.keyboard.press("Enter");
    await expect(panel.getByRole("alert")).toBeVisible();
    await panel.getByRole("textbox").fill("Work");
    await page.keyboard.press("Enter");
    await expect(panel.locator("li")).toHaveText(["Home", "Work"]);
    await expect(panel.locator("body")).not.toContainText("@");

    await openIntelligence(page);
    await expect(accountRow(page, WORK_LOGIN.id).locator("[data-account-name]")).toContainText(
      "Work",
    );
  } finally {
    await first.close();
  }

  const again = await launch();
  try {
    const { page } = again;
    await expect(panelBody(page, PANEL).locator("li")).toHaveText(["Home", "Work"]);
    await openIntelligence(page);
    await expect(page.locator("[data-account-row] [data-account-name]")).toContainText([
      "Home",
      "Work",
    ]);
  } finally {
    await again.close();
  }
});
