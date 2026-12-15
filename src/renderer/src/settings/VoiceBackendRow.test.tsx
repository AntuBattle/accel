import * as m from "@shared/i18n/messages.generated";
import type { OpenVinoAbilityView, VoiceBackendKind } from "@shared/voiceBackend";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BackendDetail } from "./VoiceBackendRow";

/**
 * Settings → General → Voice transcription, under the choice: what each
 * OpenVINO answer shows, the recommendation, and the endpoint's fields
 * (docs/architecture.md section 8, "The transcription backend").
 */

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .replaceAll("&#x27;", "'")
    .replaceAll("&amp;", "&")
    .trim();

function detail(
  shown: VoiceBackendKind,
  ability: OpenVinoAbilityView | null,
  external: { baseUrl?: string; model?: string } = {},
): string {
  return renderToStaticMarkup(
    <BackendDetail
      shown={shown}
      ability={ability}
      download={null}
      startDownload={() => {}}
      saved={null}
      baseUrl={external.baseUrl ?? ""}
      model={external.model ?? ""}
      setBaseUrl={() => {}}
      setModel={() => {}}
      saving={false}
      write={() => {}}
    />,
  );
}

describe("the Voice transcription row's detail", () => {
  it("recommends OpenVINO only when the engine says so", () => {
    const ready = { kind: "ready", device: "GPU", recommended: true } as const;
    expect(text(detail("builtin", ready))).toBe(
      `${m.settingsGeneralVoiceBackendRecommended()} ${m.settingsGeneralVoiceBackendBuiltinLine()}`,
    );
    expect(detail("builtin", { ...ready, recommended: false })).not.toContain(
      "data-voice-backend-recommended",
    );
    expect(detail("builtin", { kind: "absent" })).not.toContain("data-voice-backend-recommended");
  });

  it("shows each thing the engine can say", () => {
    expect(text(detail("openvino", { kind: "ready", device: "CPU", recommended: false }))).toBe(
      m.settingsGeneralVoiceBackendOpenVinoCpu(),
    );
    const download = detail("openvino", {
      kind: "needs-download",
      recommended: false,
      bytes: 420_000_000,
    });
    expect(text(download)).toContain("420");
    expect(download).toMatch(/<button\b/);
    expect(text(download)).toContain(m.settingsGeneralVoiceBackendOpenVinoDownload());
    const hint = "sudo apt install intel-opencl-icd && reboot";
    expect(text(detail("openvino", { kind: "needs-system-runtime", installHint: hint }))).toBe(
      `${m.settingsGeneralVoiceBackendOpenVinoNeedsRuntime()} ${hint}`,
    );
    expect(text(detail("openvino", { kind: "unsupported", system: "linux arm64" }))).toBe(
      `${m.settingsGeneralVoiceBackendOpenVinoUnsupported()} linux arm64`,
    );
    expect(text(detail("openvino", { kind: "absent" }))).toBe(
      m.settingsGeneralVoiceBackendOpenVinoAbsent(),
    );
  });

  it("asks for the endpoint's address and model, and saves only a valid pair", () => {
    const empty = detail("external", null);
    expect(empty).toContain(`aria-label="${m.settingsGeneralVoiceBackendUrl()}"`);
    expect(empty).toContain(`aria-label="${m.settingsGeneralVoiceBackendModel()}"`);
    expect(empty).toMatch(/<button[^>]*disabled/);

    const badUrl = detail("external", null, { baseUrl: "localhost:8000", model: "whisper-1" });
    expect(text(badUrl)).toContain(m.settingsGeneralVoiceBackendUrlInvalid());
    expect(badUrl).toMatch(/<button[^>]*disabled/);

    const valid = detail("external", null, {
      baseUrl: "http://192.168.1.20:8000",
      model: "whisper-1",
    });
    expect(text(valid)).not.toContain(m.settingsGeneralVoiceBackendUrlInvalid());
    expect(valid).not.toMatch(/<button[^>]*disabled/);
    expect(valid).toContain('value="http://192.168.1.20:8000"');
  });
});
