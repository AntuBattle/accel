import * as m from "@shared/i18n/messages.generated";
import type { PanelSettingChanges } from "@shared/personal/contracts";
import type React from "react";
import { useEffect, useRef, useState } from "react";
import { Button } from "./Button";
import { IconButton } from "./IconButton";
import { Input } from "./Input";

export type AccountNameProps = {
  /** The row's `accountLabel` from `quota.snapshot`. */
  name: string;
  /**
   * The row's `accountId`, which only a panel whose manifest names
   * `account-rename` is handed; without it the name has no pencil.
   */
  accountId?: string | undefined;
  /** `PanelProps.settings`, which makes the change. */
  settings?: PanelSettingChanges | undefined;
};

// A heading's capitals and tracking stop at the field: a name is typed as it is.
const plain: React.CSSProperties = { textTransform: "none", letterSpacing: "normal" };

/** An account's name, with the pencil that renames it everywhere. */
export function AccountName({ name, accountId, settings }: AccountNameProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [refusal, setRefusal] = useState<string>();
  const pencil = useRef<HTMLButtonElement>(null);
  const editing = draft !== null;
  const wasEditing = useRef(editing);
  useEffect(() => {
    if (wasEditing.current && !editing) pencil.current?.focus();
    wasEditing.current = editing;
  }, [editing]);

  if (accountId === undefined || settings === undefined) return <span>{name}</span>;

  const close = () => {
    setDraft(null);
    setRefusal(undefined);
  };
  const save = async () => {
    if (draft === null || saving) return;
    // Saving the default as typed would make it a chosen name.
    if (draft.trim() === name) return close();
    setSaving(true);
    const result = await settings.change("account-rename", { accountId, label: draft.trim() });
    setSaving(false);
    if (result.ok) close();
    else setRefusal(result.text);
  };

  if (draft === null)
    return (
      <span style={{ display: "inline-flex", alignItems: "center", gap: 4, minWidth: 0 }}>
        <span style={{ minWidth: 0, overflowWrap: "anywhere" }}>{name}</span>
        <IconButton
          ref={pencil}
          tone="quiet"
          size={22}
          label={m.settingsSubscriptionsRenameAccount({ name })}
          onClick={() => setDraft(name)}
        >
          <svg
            width="12"
            height="12"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M17 3a2.8 2.8 0 0 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />
            <path d="m15 5 4 4" />
          </svg>
        </IconButton>
      </span>
    );

  return (
    <span style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center", ...plain }}>
      <Input
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        aria-label={m.settingsSubscriptionsRenamePlaceholder()}
        placeholder={m.settingsSubscriptionsRenamePlaceholder()}
        maxLength={64}
        autoFocus
        onFocus={(event) => event.target.select()}
        onSend={() => void save()}
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          event.preventDefault();
          event.stopPropagation();
          close();
        }}
        // The field gives way so Save and Cancel stay beside it in a rail's width.
        style={{ flex: "1 1 72px", width: 0, minWidth: 0, padding: "4px 8px" }}
      />
      <Button size="sm" disabled={saving} onClick={() => void save()}>
        {m.settingsSubscriptionsRenameSave()}
      </Button>
      <Button size="sm" variant="ghost" onClick={close}>
        {m.settingsSubscriptionsRenameCancel()}
      </Button>
      {refusal && (
        <span role="alert" style={{ flexBasis: "100%", color: "var(--warn)" }}>
          {refusal}
        </span>
      )}
    </span>
  );
}
