import { formatNumber } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import {
  type ExternalVoiceBackend,
  type OpenVinoAbilityView,
  openVinoRecommended,
  type VoiceBackend,
  type VoiceBackendKind,
  voiceBackendSchema,
  voiceEndpointUrlSchema,
} from "@shared/voiceBackend";
import { useCallback, useEffect, useState } from "react";
import { Button, GroupedPills, Input } from "../design";
import { SETTINGS_QUIET_TEXT, SettingRow } from "./settingRows";
import { useSettingSave } from "./useSettingSave";

const QUIET = { fontSize: "var(--text-sm)", color: SETTINGS_QUIET_TEXT } as const;
const MONO = { fontFamily: "var(--font-mono)", color: "var(--fg-2)" } as const;

type Download = { kind: "running"; fraction: number } | { kind: "failed" } | null;

/**
 * Settings → General's Voice transcription row, beside Dictation
 * (docs/architecture.md section 8, "The transcription backend"): which
 * backend turns a clip into words. Built-in and OpenVINO save on the pick;
 * External endpoint saves once its address and model are typed.
 */
export function VoiceBackendRow() {
  const save = useSettingSave(() => window.infinitary.settings.getVoiceBackend());
  const saved = save.value;
  const [choice, setChoice] = useState<VoiceBackendKind | null>(null);
  const [baseUrl, setBaseUrl] = useState("");
  const [model, setModel] = useState("");
  const [ability, setAbility] = useState<OpenVinoAbilityView | null>(null);
  const [download, setDownload] = useState<Download>(null);

  useEffect(() => {
    void save.refresh();
    try {
      return window.infinitary.settings.onVoiceBackend(save.apply);
    } catch {
      return undefined;
    }
  }, [save.refresh, save.apply]);
  useEffect(() => {
    void window.infinitary.voice
      .openVinoAbility()
      .then(setAbility)
      .catch(() => setAbility({ kind: "absent" }));
  }, []);
  // The saved choice leads until the person picks another; an endpoint's saved fields fill the form.
  useEffect(() => {
    if (!saved) return;
    setChoice(saved.kind);
    if (saved.kind === "external") {
      setBaseUrl(saved.baseUrl);
      setModel(saved.model);
    }
  }, [saved]);

  const write = useCallback(
    (backend: VoiceBackend) => {
      void save.save(() => window.infinitary.settings.setVoiceBackend(backend));
    },
    [save.save],
  );

  const pick = (kind: VoiceBackendKind) => {
    setChoice(kind);
    if (kind !== "external") write({ kind });
  };

  const startDownload = () => {
    setDownload({ kind: "running", fraction: 0 });
    const stop = window.infinitary.voice.onOpenVinoProgress(({ fraction }) =>
      setDownload({ kind: "running", fraction }),
    );
    void window.infinitary.voice
      .downloadOpenVino()
      .then((next) => {
        setAbility(next);
        setDownload(null);
      })
      .catch(() => setDownload({ kind: "failed" }))
      .finally(stop);
  };

  const shown = choice ?? saved?.kind ?? "builtin";

  return (
    <SettingRow
      id="voice-backend"
      title={m.settingsGeneralVoiceBackend()}
      error={save.error}
      description={m.settingsGeneralVoiceBackendDescription()}
      control={
        <GroupedPills
          name={m.settingsGeneralVoiceBackendName()}
          htmlName="voice-backend"
          value={shown}
          disabled={!saved || save.saving}
          options={[
            { value: "builtin", label: m.settingsGeneralVoiceBackendBuiltin() },
            { value: "openvino", label: m.settingsGeneralVoiceBackendOpenVino() },
            { value: "external", label: m.settingsGeneralVoiceBackendExternal() },
          ]}
          onChange={pick}
        />
      }
      below={
        <BackendDetail
          shown={shown}
          ability={ability}
          download={download}
          startDownload={startDownload}
          saved={saved?.kind === "external" ? saved : null}
          baseUrl={baseUrl}
          model={model}
          setBaseUrl={setBaseUrl}
          setModel={setModel}
          saving={save.saving}
          write={write}
        />
      }
    />
  );
}

/** Under the choice: the recommendation, and what the shown backend needs. */
export function BackendDetail({
  shown,
  ability,
  download,
  startDownload,
  ...external
}: {
  shown: VoiceBackendKind;
  ability: OpenVinoAbilityView | null;
  download: Download;
  startDownload: () => void;
} & ExternalFieldsProps) {
  return (
    <div
      data-voice-backend-detail={shown}
      style={{
        flexBasis: "100%",
        display: "flex",
        flexDirection: "column",
        gap: "var(--space-2)",
        marginTop: "var(--space-3)",
      }}
    >
      {openVinoRecommended(ability) && (
        <div data-voice-backend-recommended="" style={{ ...QUIET, color: "var(--accent)" }}>
          {m.settingsGeneralVoiceBackendRecommended()}
        </div>
      )}
      {shown === "builtin" && <div style={QUIET}>{m.settingsGeneralVoiceBackendBuiltinLine()}</div>}
      {shown === "openvino" && (
        <OpenVinoLine ability={ability} download={download} startDownload={startDownload} />
      )}
      {shown === "external" && <ExternalFields {...external} />}
    </div>
  );
}

/** What OpenVINO can do here, with its download when it needs one. */
function OpenVinoLine({
  ability,
  download,
  startDownload,
}: {
  ability: OpenVinoAbilityView | null;
  download: Download;
  startDownload: () => void;
}) {
  if (!ability) return null;
  switch (ability.kind) {
    case "ready":
      return (
        <div data-openvino="ready" style={QUIET}>
          {ability.device === "GPU"
            ? m.settingsGeneralVoiceBackendOpenVinoGpu()
            : m.settingsGeneralVoiceBackendOpenVinoCpu()}
        </div>
      );
    case "needs-download": {
      const size = formatNumber(ability.bytes / 1_000_000, {
        style: "unit",
        unit: "megabyte",
        maximumFractionDigits: 0,
      });
      return (
        <div
          data-openvino="needs-download"
          style={{ display: "flex", alignItems: "center", gap: "var(--space-3)" }}
        >
          <span style={{ ...QUIET, flex: 1 }}>
            {download?.kind === "running"
              ? m.settingsGeneralVoiceBackendOpenVinoDownloading({
                  percent: formatNumber(download.fraction, { style: "percent" }),
                })
              : download?.kind === "failed"
                ? m.settingsGeneralVoiceBackendOpenVinoDownloadFailed()
                : m.settingsGeneralVoiceBackendOpenVinoNeedsDownload({ size })}
          </span>
          <Button
            variant="secondary"
            size="sm"
            onClick={startDownload}
            pending={download?.kind === "running"}
            pendingLabel={m.settingsGeneralVoiceBackendOpenVinoDownloadingShort()}
          >
            {m.settingsGeneralVoiceBackendOpenVinoDownload()}
          </Button>
        </div>
      );
    }
    case "needs-system-runtime":
      return (
        <div data-openvino="needs-system-runtime" style={QUIET}>
          {m.settingsGeneralVoiceBackendOpenVinoNeedsRuntime()}
          <div style={{ ...MONO, whiteSpace: "pre-wrap", userSelect: "text" }}>
            {ability.installHint}
          </div>
        </div>
      );
    case "unsupported":
      return (
        <div data-openvino="unsupported" style={QUIET}>
          {m.settingsGeneralVoiceBackendOpenVinoUnsupported()}
          <div style={{ ...MONO, whiteSpace: "pre-wrap" }}>{ability.system}</div>
        </div>
      );
    case "absent":
      return (
        <div data-openvino="absent" style={QUIET}>
          {m.settingsGeneralVoiceBackendOpenVinoAbsent()}
        </div>
      );
  }
}

type ExternalFieldsProps = {
  saved: ExternalVoiceBackend | null;
  baseUrl: string;
  model: string;
  setBaseUrl: (value: string) => void;
  setModel: (value: string) => void;
  saving: boolean;
  write: (backend: VoiceBackend) => void;
};

/** The endpoint's base address and model, saved together once both are valid. */
function ExternalFields({
  saved,
  baseUrl,
  model,
  setBaseUrl,
  setModel,
  saving,
  write,
}: ExternalFieldsProps) {
  const parsed = voiceBackendSchema.safeParse({ kind: "external", baseUrl, model });
  const urlInvalid = baseUrl !== "" && !voiceEndpointUrlSchema.safeParse(baseUrl).success;
  const unchanged = saved !== null && saved.baseUrl === baseUrl && saved.model === model;
  const submit = () => {
    if (parsed.success && !unchanged) write(parsed.data);
  };
  return (
    <>
      <div style={QUIET}>{m.settingsGeneralVoiceBackendExternalLine()}</div>
      <div style={{ display: "flex", gap: "var(--space-2)", alignItems: "center" }}>
        <Input
          mono
          size="md"
          aria-label={m.settingsGeneralVoiceBackendUrl()}
          aria-invalid={urlInvalid || undefined}
          // i18n-exempt: an example address, data rather than words
          placeholder="http://localhost:8000"
          value={baseUrl}
          spellCheck={false}
          onChange={(event) => setBaseUrl(event.target.value)}
          onSend={submit}
          style={{ flex: 2 }}
        />
        <Input
          mono
          size="md"
          aria-label={m.settingsGeneralVoiceBackendModel()}
          // i18n-exempt: an example model id, data rather than words
          placeholder="whisper-1"
          value={model}
          spellCheck={false}
          onChange={(event) => setModel(event.target.value)}
          onSend={submit}
          style={{ flex: 1 }}
        />
        <Button
          variant="secondary"
          size="sm"
          disabled={!parsed.success || unchanged || saving}
          onClick={submit}
          style={{ flexShrink: 0 }}
        >
          {m.settingsGeneralVoiceBackendSave()}
        </Button>
      </div>
      {urlInvalid && <div style={QUIET}>{m.settingsGeneralVoiceBackendUrlInvalid()}</div>}
    </>
  );
}
