import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { RecognizerClient, RecognizerError } from "@shared/voiceRecognizer";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { endpointUrl, externalRecognizer } from "./externalRecognizer";

type Seen = { method: string; path: string; form: FormData | null };
type Answer = (seen: Seen, response: ServerResponse) => void;

let server: Server;
let origin: string;
let seen: Seen[];
let answer: Answer;

async function readForm(request: IncomingMessage): Promise<FormData | null> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  if (request.method !== "POST") return null;
  return new Request("http://stand-in", {
    method: "POST",
    headers: { "content-type": String(request.headers["content-type"]) },
    body: Buffer.concat(chunks),
  }).formData();
}

const json = (response: ServerResponse, status: number, body: unknown) => {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(body));
};

beforeEach(async () => {
  seen = [];
  answer = (request, response) =>
    request.path.endsWith("/v1/models")
      ? json(response, 200, { data: [{ id: "whisper-1" }] })
      : json(response, 200, { text: "  hello from the endpoint " });
  server = createServer((request, response) => {
    void readForm(request).then((form) => {
      const entry = { method: request.method ?? "", path: request.url ?? "", form };
      seen.push(entry);
      answer(entry, response);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterEach(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

const client = (baseUrl: string, model = "whisper-1") =>
  new RecognizerClient(externalRecognizer({ baseUrl, model }));

describe("the external endpoint", () => {
  it("checks the models list once, then uploads the clip as WAV with the model and no language", async () => {
    const recognizer = client(`${origin}/speech/`, "Systran/faster-whisper-small");
    await recognizer.warmUp();
    await recognizer.warmUp();
    const audio = new Float32Array(1600).fill(0.25);
    await expect(recognizer.transcribe(audio)).resolves.toBe("hello from the endpoint");
    recognizer.release();

    expect(seen.map(({ method, path }) => `${method} ${path}`)).toEqual([
      "GET /speech/v1/models",
      "POST /speech/v1/audio/transcriptions",
    ]);
    const form = seen[1]?.form;
    if (!form) throw new Error("No upload arrived.");
    expect([...form.keys()].sort()).toEqual(["file", "model", "response_format"]);
    expect(form.get("model")).toBe("Systran/faster-whisper-small");
    expect(form.get("response_format")).toBe("json");
    expect(form.has("language")).toBe(false);
    const file = form.get("file");
    if (!(file instanceof Blob)) throw new Error("The clip was not a file.");
    expect(file.type).toBe("audio/wav");
    const bytes = new Uint8Array(await file.arrayBuffer());
    expect(bytes.byteLength).toBe(44 + 1600 * 2);
    expect(String.fromCharCode(...bytes.subarray(0, 4))).toBe("RIFF");
    expect(new DataView(bytes.buffer).getUint32(24, true)).toBe(16_000);
  });

  it("keeps the base address as typed and joins only the path", () => {
    expect(endpointUrl("http://host:8000", "/v1/models")).toBe("http://host:8000/v1/models");
    expect(endpointUrl("http://host:8000/", "/v1/models")).toBe("http://host:8000/v1/models");
    expect(endpointUrl("https://host/a/b?x", "/v1/models")).toBe("https://host/a/b?x/v1/models");
  });

  it("says the endpoint refused with its status", async () => {
    answer = (_request, response) => json(response, 503, { error: "loading" });
    const failure = await client(origin)
      .transcribe(new Float32Array(16))
      .catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(RecognizerError);
    expect(failure).toMatchObject({ reason: "refused", status: 503 });
    expect((failure as Error).message).toContain("503");
  });

  it("says an answer without text is a bad answer", async () => {
    answer = (_request, response) => json(response, 200, { transcript: "wrong field" });
    await expect(client(origin).transcribe(new Float32Array(16))).rejects.toMatchObject({
      reason: "bad-answer",
    });
  });

  it("says an endpoint nobody answers at is unreachable, on warm-up and on a clip", async () => {
    const gone = client("http://127.0.0.1:1");
    await expect(gone.warmUp()).rejects.toMatchObject({ reason: "unreachable" });
    await expect(gone.transcribe(new Float32Array(16))).rejects.toMatchObject({
      reason: "unreachable",
    });
  });
});
