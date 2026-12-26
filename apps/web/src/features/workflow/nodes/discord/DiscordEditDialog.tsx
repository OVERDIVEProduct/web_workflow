import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { usePreferences } from "../../../preferences/preferences";
import { t, type TranslationKey } from "../../../preferences/translations";

export type Member = { id: string; name: string; userId: string };
export type Connection = { id: string; name: string; revision: string; members: Member[] };
export type Editor =
  | { action: "create" }
  | { action: "update" | "addMember"; connection: Connection }
  | { action: "updateMember"; connection: Connection; member: Member };
export type Action = Editor["action"] | "test" | "delete" | "deleteMember";
export type EditFields = {
  name?: string;
  url?: string;
  confirmChange?: boolean;
  memberId?: string;
  userId?: string;
};

const titles = {
  create: "discordNewConnection", update: "discordEditConnection",
  addMember: "discordNewMember", updateMember: "discordEditMember",
} as const;

type Props = {
  editor: Editor;
  pending?: Action;
  error?: TranslationKey;
  verified: string;
  onInput: () => void;
  onClose: () => void;
  onSubmit: (action: Action, fields: EditFields) => void;
};

export default function DiscordEditDialog({ editor, pending, error, verified, onInput, onClose, onSubmit }: Props) {
  const { language } = usePreferences();
  const dialog = useRef<HTMLDialogElement>(null);
  const nameField = useRef<HTMLInputElement>(null);
  const valueField = useRef<HTMLInputElement>(null);
  const [invalid, setInvalid] = useState<TranslationKey>();
  const [replace, setReplace] = useState(false);
  const { action } = editor;
  const contact = action === "addMember" || action === "updateMember";
  const original = action === "updateMember" ? editor.member : undefined;
  const changingUrl = action === "create" || replace;
  const message = invalid ?? error;
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    nameField.current?.focus();
    return () => element.close();
  }, []);

  function clearFeedback() {
    setInvalid(undefined);
    onInput();
  }

  function submit(test = false) {
    const name = nameField.current?.value.trim() ?? "";
    const value = valueField.current?.value.trim() ?? "";
    if (contact) {
      if (!name || /[\p{Cc}\p{Cf}@<>]|https?:|:\/\/|www\.|webhooks\/|discord\.gg\//iu.test(name.normalize("NFKC")))
        return setInvalid("discordInvalidMemberName");
      if (!/^[1-9][0-9]{14,19}$/.test(value) ||
          (value.length === 20 && value > "18446744073709551615")) return setInvalid("discordInvalidMember");
      if (original && value !== original.userId &&
          !window.confirm(t(language, "discordMemberIdConfirm", { name: original.name }))) return;
      return onSubmit(action, { memberId: original?.id, name, userId: value });
    }
    if ((!test && !name) || /\p{Cc}|https?:|webhooks\//iu.test(name)) return setInvalid("discordInvalidName");
    if (changingUrl && !/^https:\/\/discord\.com\/api\/(?:v10\/)?webhooks\/[0-9]{15,22}\/[A-Za-z0-9._-]{32,200}$/.test(value))
      return setInvalid("discordInvalidUrl");
    if (test) return onSubmit("test", { name, url: value });
    if (action === "update" && replace &&
        !window.confirm(t(language, "discordUrlConfirm", { name: editor.connection.name }))) return;
    onSubmit(action, { name, ...(changingUrl && { url: value }), ...(replace && { confirmChange: true }) });
  }

  return (
    <dialog ref={dialog} className="discord-dialog" aria-labelledby="discord-dialog-title"
      onKeyDown={event => event.stopPropagation()}
      onCancel={event => { event.preventDefault(); if (!pending) onClose(); }}>
      <form autoComplete="off" onSubmit={event => { event.preventDefault(); submit(); }} onInput={clearFeedback}>
        <div className="discord-row">
          <h2 id="discord-dialog-title">{t(language, titles[action])}</h2>
          <button type="button" aria-label={t(language, "close")} disabled={!!pending} onClick={onClose}><X aria-hidden size={17} /></button>
        </div>
        <label className="discord-field">
          {t(language, contact ? "discordMemberName" : "discordConnectionName")}
          <input className="nce-field-control" ref={nameField} disabled={!!pending} maxLength={50}
            defaultValue={action === "update" ? editor.connection.name : original?.name}
            aria-invalid={message === "discordInvalidName" || message === "discordInvalidMemberName" ||
              message === "discordDuplicate" || message === "discordDuplicateMember" || undefined}
            placeholder={contact ? undefined : t(language, "discordNameExample")} />
        </label>
        {contact ? <>
          <label className="discord-field">
            {t(language, "discordMemberId")}
            <input className="nce-field-control" ref={valueField} disabled={!!pending}
              inputMode="numeric" spellCheck={false} defaultValue={original?.userId}
              aria-invalid={message === "discordInvalidMember" || message === "discordDuplicateMember" || undefined} />
          </label>
          <details>
            <summary>{t(language, "discordIdHelpTitle")}</summary>
            <p>{t(language, "discordIdHelp")}</p>
          </details>
          <p className="discord-notice">{t(language, "discordMemberPrivate")}</p>
        </> : <>
          <div className="discord-field">
            <div className="discord-row">
              <label htmlFor="discord-webhook-url">{t(language, "discordWebhookUrl")}</label>
              {action === "update" && <button type="button" disabled={!!pending} onClick={() => { clearFeedback(); setReplace(!replace); }}>
                {t(language, replace ? "discordKeepUrl" : "discordReplaceUrl")}
              </button>}
            </div>
            {/* The existing URL never reaches the browser. A replacement only lives in this dialog. */}
            {changingUrl
              ? <input type="password" id="discord-webhook-url" className="nce-field-control" ref={valueField} disabled={!!pending}
                  autoComplete="new-password" spellCheck={false} maxLength={300} placeholder="https://discord.com/api/webhooks/…"
                  aria-invalid={message === "discordInvalidUrl" || message === "discordVerifyFailed" || undefined} />
              : <input key="masked" id="discord-webhook-url" className="nce-field-control" readOnly value="••••••••••••••••" />}
          </div>
          {changingUrl && <p>{t(language, "discordUrlHelp")}</p>}
          {replace && <p className="discord-notice">{t(language, "discordUrlWarning")}</p>}
          {changingUrl && <p className="discord-notice">{t(language, "discordPrivate")}</p>}
          {verified && <p role="status" className="discord-success">{t(language, "discordVerified", { name: verified })}</p>}
        </>}
        {message && <p className="discord-error" role="alert">{t(language, message)}</p>}
        <div className="discord-row">
          {changingUrl && <button type="button" disabled={!!pending} onClick={() => submit(true)}>
            {t(language, pending === "test" ? "processing" : "discordTest")}
          </button>}
          <button type="button" disabled={!!pending} onClick={onClose}>{t(language, "cancel")}</button>
          <button type="submit" disabled={!!pending} className="discord-primary">
            {t(language, pending && pending !== "test" ? "processing"
              : action === "create" ? "discordSave" : action === "addMember" ? "save" : "saveChanges")}
          </button>
        </div>
      </form>
    </dialog>
  );
}
