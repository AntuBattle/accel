import { expect, type FrameLocator, type Page, test } from "@playwright/test";
import { cardBody, cardBodyElement } from "./frames";
import { type LaunchedApp, launchApp } from "./launch";
import { SPAWN_PROMPT_MARKER } from "./mockProvider";
import { promptInput } from "./prompt";
import {
  SEND_ANSWERS_LABEL,
  SEND_ANSWERS_PROMPT_MARKER,
  sendAnswers,
  sendAnswersTitle,
} from "./scenarios/sendAnswers";
import { shownCard, shownEntry, stageAtRest } from "./stack";
import { focusOn, pressKey, pressWindowKey } from "./windowKeys";

/**
 * Send answers (the captain's ask to brainstorm with a crewmate before a big
 * feature is built): three rounds answered with the card's button leave one
 * card and three replies with their answers.
 *
 * Through the real path: a real crewmate session on the mock provider, the
 * real bridge in the card's frame, the real chrome and the real core, which
 * keeps each reply on the card's thread.
 */

async function startInterview(launched: LaunchedApp): Promise<void> {
  const input = promptInput(launched.page);
  await input.click();
  await input.fill(`${SPAWN_PROMPT_MARKER} ${SEND_ANSWERS_PROMPT_MARKER}`);
  await input.press("Enter");
  await expect(shownCard(launched.page, sendAnswersTitle(1))).toBeVisible({ timeout: 30_000 });
}

const sendButton = (page: Page) =>
  shownEntry(page).getByRole("button", { name: SEND_ANSWERS_LABEL });
const sentLine = (page: Page) => shownEntry(page).locator("[data-card-answers-sent]");
const captainRows = (page: Page) =>
  page.locator('[data-card-thread]:visible [data-thread-message="captain"]');

/** The card waits on its next round, then shows it, having taken one reply. */
async function sentThenRevised(launched: LaunchedApp, round: number): Promise<void> {
  const { page, mockProvider } = launched;
  if (!mockProvider) throw new Error("The interview needs the mock provider");
  await expect(sentLine(page)).toBeVisible();
  await expect(sendButton(page)).toBeDisabled();
  await expect(shownCard(page, sendAnswersTitle(round))).toBeVisible();
  await expect.poll(mockProvider.heldThreadAnswers, { timeout: 30_000 }).toBe(1);
  mockProvider.releaseThreadAnswer();
  await expect(shownCard(page, sendAnswersTitle(round + 1))).toBeVisible({ timeout: 30_000 });
  await stageAtRest(page);
  await expect(sentLine(page)).toHaveCount(0);
}

async function expectThreeReplies(page: Page): Promise<void> {
  const rows = captainRows(page);
  await expect(rows).toHaveCount(3);
  for (const [index, pick] of ["Once a year", "Never", "Once a year"].entries()) {
    const row = rows.nth(index);
    await row.locator("[data-thread-settings-toggle]").click();
    const settings = row.locator("[data-thread-settings-rows]");
    await expect(settings).toContainText(`round_${index + 1}`);
    await expect(settings).toContainText(pick);
  }
}

const PICKS = ["yearly", "never", "yearly"];

test("three rounds sent by pointer leave one card and three replies", async () => {
  const launched = await launchApp({ withMockProvider: true, scenarios: [sendAnswers] });
  try {
    const { page } = launched;
    await startInterview(launched);
    for (const [index, value] of PICKS.entries()) {
      const round = index + 1;
      await stageAtRest(page);
      const body: FrameLocator = cardBody(page, sendAnswersTitle(round));
      await body.locator(`input[value="${value}"]`).evaluate((control: HTMLInputElement) => {
        control.click();
      });
      await expect(sendButton(page)).toBeEnabled();
      // A second press while the first is on its way adds no reply.
      await sendButton(page).dblclick();
      await sentThenRevised(launched, round);
    }
    await expectThreeReplies(page);
  } finally {
    await launched.close();
  }
});

test("three rounds sent by keyboard leave one card and three replies", async () => {
  const launched = await launchApp({ withMockProvider: true, scenarios: [sendAnswers] });
  try {
    const { app, page } = launched;
    await startInterview(launched);
    for (const [index, value] of PICKS.entries()) {
      const round = index + 1;
      await stageAtRest(page);
      const title = sendAnswersTitle(round);
      const option = cardBody(page, title).locator(`input[value="${value}"]`);
      await focusOn(cardBodyElement(page, title));
      await focusOn(option);
      await page.keyboard.press("Space");
      await expect(option).toBeChecked();
      await expect(sendButton(page)).toBeEnabled();
      // The button itself on the first and last rounds, its ⌘1 on the second.
      if (round === 2) {
        await pressWindowKey(app, "1", ["meta"]);
      } else {
        await focusOn(sendButton(page));
        await pressKey(sendButton(page), "Enter");
      }
      await sentThenRevised(launched, round);
    }
    await expectThreeReplies(page);
  } finally {
    await launched.close();
  }
});
