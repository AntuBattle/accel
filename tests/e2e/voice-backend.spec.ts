import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, type Page, test } from "@playwright/test";
import * as m from "../../src/shared/i18n/messages.generated";
import { scratchDir } from "../helpers/scratchDirs";
import { seedMockModelCatalog } from "./accountFixtures";
import { endCommands, run, runEnv } from "./commandRun";
import { DICTATION_KEY, holdPastTheHold, voiceSettled } from "./dictation";
import { launchApp } from "./launch";
import { mockModelsJson } from "./mockModels";
import { startMockProvider } from "./mockProvider";
import { promptInput } from "./prompt";
import { provideSpeech, waitForSpeechCapture } from "./speech";
import { focusOn } from "./windowKeys";

/**
 * The transcription backend (docs/architecture.md section 8, "The
 * transcription backend"): Settings → General's Voice transcription row
 * points dictation at an OpenAI-compatible endpoint, the next clip goes
 * there with no restart, an endpoint that stops answering offers Use
 * Built-in for this clip, and Built-in again takes the next clip. A window
 * opened beside a command's first mate (docs/run.md) transcribes its clips
 * by the backend that first mate keeps. Real keys, supplied PCM
 * (`speech.ts`), the stand-in voice helper as Built-in, and a stand-in
 * endpoint in this process; the command is the built app started as
 * `<app> run` (tests/e2e/commandRun.ts).
 */
const BUILTIN_WORDS = "words from built in";
const ENDPOINT_WORDS = "words from the endpoint";
const MODEL = "whisper-stand-in";

type Upload = { path: string; contentType: string; body: Buffer };

/** An OpenAI-compatible speech endpoint that keeps what it was sent. */
async function speechEndpoint(): Promise<{ url: string; uploads: Upload[]; server: Server }> {
  const uploads: Upload[] = [];
  const body = (request: IncomingMessage) =>
    new Promise<Buffer>((resolve) => {
      const parts: Buffer[] = [];
      request.on("data", (part: Buffer) => parts.push(part));
      request.on("end", () => resolve(Buffer.concat(parts)));
    });
  const server = createServer(async (request, response) => {
    const sent = await body(request);
    response.setHeader("content-type", "application/json");
    if (request.method === "GET" && request.url === "/v1/models") {
      response.end(JSON.stringify({ data: [{ id: MODEL }] }));
      return;
    }
    if (request.method === "POST" && request.url === "/v1/audio/transcriptions") {
      uploads.push({
        path: request.url,
        contentType: request.headers["content-type"] ?? "",
        body: sent,
      });
      response.end(JSON.stringify({ text: ENDPOINT_WORDS }));
      return;
    }
    response.statusCode = 404;
    response.end("{}");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}`, uploads, server };
}

/** Holds the dictation key over supplied speech and lets go. */
async function dictate(page: Page): Promise<void> {
  await page.keyboard.down(DICTATION_KEY);
  await waitForSpeechCapture(page);
  await holdPastTheHold(page);
  await page.keyboard.up(DICTATION_KEY);
}

/** Picks a backend in Settings → General, by its pill, as a person does. */
async function openBackendRow(page: Page) {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("tab", { name: "General", exact: true }).click();
  return page.getByRole("radiogroup", { name: m.settingsGeneralVoiceBackendName(), exact: true });
}

/** Saves an endpoint in Settings → General and closes Settings. */
async function chooseEndpoint(page: Page, url: string): Promise<void> {
  const row = await openBackendRow(page);
  await row.getByRole("radio", { name: m.settingsGeneralVoiceBackendExternal() }).check();
  await page.getByLabel(m.settingsGeneralVoiceBackendUrl(), { exact: true }).fill(url);
  await page.getByLabel(m.settingsGeneralVoiceBackendModel(), { exact: true }).fill(MODEL);
  await page.getByRole("button", { name: m.settingsGeneralVoiceBackendSave() }).click();
  await expect(
    page.getByRole("button", { name: m.settingsGeneralVoiceBackendSave() }),
  ).toBeDisabled();
  await page.keyboard.press("Escape");
}

test.afterEach(endCommands);

test("dictation goes to the chosen endpoint, falls back to Built-in per clip, and switches with no restart", async () => {
  const endpoint = await speechEndpoint();
  const a = await launchApp({ withMockProvider: true, voiceTranscript: BUILTIN_WORDS });
  try {
    const { page } = a;
    await provideSpeech(page);
    await voiceSettled(page);
    const prompt = promptInput(page);

    await test.step("an endpoint saved in Settings takes the next clip", async () => {
      await chooseEndpoint(page, endpoint.url);
      await focusOn(prompt);
      await dictate(page);
      await expect(prompt).toHaveValue(new RegExp(ENDPOINT_WORDS));
      expect(endpoint.uploads).toHaveLength(1);
      const [upload] = endpoint.uploads;
      expect(upload?.contentType).toMatch(/^multipart\/form-data; boundary=/);
      const form = upload?.body.toString("latin1") ?? "";
      expect(form).toContain('name="model"');
      expect(form).toContain(MODEL);
      expect(form).toContain('name="response_format"');
      expect(form, "no language is named, so Whisper detects it").not.toContain('name="language"');
      // The clip is a 16 kHz mono 16-bit WAV.
      const wav = upload?.body.subarray(upload.body.indexOf("RIFF")) ?? Buffer.alloc(0);
      expect(wav.toString("ascii", 8, 12)).toBe("WAVE");
      expect(wav.readUInt16LE(22)).toBe(1);
      expect(wav.readUInt32LE(24)).toBe(16_000);
      expect(wav.readUInt16LE(34)).toBe(16);
    });

    await test.step("an endpoint that stops answering offers Built-in for the clip", async () => {
      await prompt.fill("");
      await new Promise<void>((resolve) => endpoint.server.close(() => resolve()));
      endpoint.server.closeAllConnections();
      await dictate(page);
      const useBuiltin = page.getByRole("button", { name: m.shellVoiceUseBuiltin() });
      await expect(useBuiltin).toBeVisible();
      await expect(prompt).toHaveValue("");
      await useBuiltin.click();
      await expect(prompt).toHaveValue(new RegExp(BUILTIN_WORDS));
      await expect(useBuiltin).toHaveCount(0);
    });

    await test.step("Built-in chosen again takes the next clip with no restart", async () => {
      await prompt.fill("");
      const row = await openBackendRow(page);
      await row.getByRole("radio", { name: m.settingsGeneralVoiceBackendBuiltin() }).check();
      await expect(
        row.getByRole("radio", { name: m.settingsGeneralVoiceBackendBuiltin() }),
      ).toBeChecked();
      await page.keyboard.press("Escape");
      await focusOn(prompt);
      await dictate(page);
      await expect(prompt).toHaveValue(new RegExp(BUILTIN_WORDS));
    });
  } finally {
    await a.close();
    endpoint.server.close();
  }
});

/**
 * The window opened beside a command keeps no settings of its own, yet
 * transcribes its clips in its own program: it took no backend from the
 * command's first mate, and every clip went to Built-in whatever was chosen.
 * Promised result: the backend chosen in that window's Settings, which the
 * command's first mate keeps, takes the next clip. Completion: the
 * endpoint's words in the prompt and its one upload.
 */
test("a window opened beside a command sends its clips to the backend the first mate keeps", async () => {
  test.setTimeout(120_000);
  const endpoint = await speechEndpoint();
  const provider = await startMockProvider();
  try {
    const userDataDir = scratchDir("infinitary-voice-beside-");
    seedMockModelCatalog(userDataDir, mockModelsJson(provider.port));
    // The command's first mate answers for the voice model in its folder, which launches stand in.
    const ran = run(await runEnv(userDataDir, { INFINITARY_VOICE_MODEL_READY: "1" }));
    await ran.started();
    const a = await launchApp({ userDataDir, voiceTranscript: BUILTIN_WORDS });
    try {
      const { page } = a;
      expect(await page.evaluate(() => window.infinitary.devices.thisMac())).toMatchObject({
        byCommand: true,
      });
      await provideSpeech(page);
      await voiceSettled(page);
      const prompt = promptInput(page);
      await chooseEndpoint(page, endpoint.url);
      await focusOn(prompt);
      await dictate(page);
      await expect(prompt).toHaveValue(new RegExp(ENDPOINT_WORDS));
      expect(endpoint.uploads).toHaveLength(1);
    } finally {
      await a.close();
      // The command ends before its folder is taken away, so it writes nothing there after.
      ran.child.kill("SIGTERM");
      await ran.exited;
    }
  } finally {
    endpoint.server.close();
    await provider.close();
  }
});
