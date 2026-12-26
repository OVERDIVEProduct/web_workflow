import { useEffect, useRef, useState } from "react";
import { Plus, Trash2, X } from "lucide-react";
import { usePreferences } from "../../../preferences/preferences";
import { t, type TranslationKey } from "../../../preferences/translations";
import { CsrfOriginError } from "../../../security/csrf";
import { fetchExecution, readExecutionJson } from "../../api/executionApi";
import { discordErrorKey } from "./discordErrors";

type Connection = { id: string; name: string };
type Account = { accountId: string; connections: Connection[] };
type Action = "test" | "create" | "delete";
type Props = {
  apiBase: string;
  boardId: string;
  selectedId: string;
  onSelect: (id: string) => void;
  onConnection: (id?: string) => void;
};

async function request(base: string, path: string, signal: AbortSignal, body?: object) {
  const response = await fetchExecution(base, path, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]), cache: "no-store", redirect: "error",
    ...(body && {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  });
  const result = await readExecutionJson(response);
  if (!response.ok) throw new Error(result?.code);
  return result;
}

function errorKey(error: unknown) {
  if (error instanceof CsrfOriginError) return "csrfOriginDenied";
  if (error instanceof Error && error.message === "LOGIN_REQUIRED") return "loginRequiredBoard";
  return (error instanceof Error && discordErrorKey(error.message)) || "discordUnavailable";
}

export default function DiscordConnection({ apiBase, boardId, selectedId, onSelect, onConnection }: Props) {
  const { language } = usePreferences();
  const [account, setAccount] = useState<Account>();
  const [attempt, setAttempt] = useState(0);
  const [pending, setPending] = useState<Action>();
  const [error, setError] = useState<TranslationKey>();
  const [verified, setVerified] = useState("");
  const [adding, setAdding] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const nameField = useRef<HTMLInputElement>(null);
  const urlField = useRef<HTMLInputElement>(null);
  const active = useRef<AbortController | null>(null);
  const path = "/boards/" + encodeURIComponent(boardId) + "/discord-connections";
  const current = account?.connections.find(entry => entry.id === selectedId);

  useEffect(() => {
    if (adding) dialog.current?.showModal();
  }, [adding]);

  // A teammate's selection must survive opening the form, but can't authorize a test send.
  useEffect(() => {
    onConnection(current?.id);
    return () => onConnection(undefined);
  }, [current?.id, onConnection]);

  useEffect(() => {
    const controller = new AbortController();
    setError(undefined);
    setAccount(undefined);
    request(apiBase, path, controller.signal).then(result => {
      if (!result?.accountId || !Array.isArray(result.connections)) throw new Error();
      if (!controller.signal.aborted) setAccount(result);
    }).catch(cause => {
      if (!controller.signal.aborted) setError(errorKey(cause));
    });
    return () => {
      controller.abort();
      active.current?.abort();
    };
  }, [apiBase, path, attempt]);

  function clearFeedback() {
    setError(undefined);
    setVerified("");
  }

  function closeDialog() {
    // The URL lives only in this password field until submitted, never in the board draft.
    if (urlField.current) urlField.current.value = "";
    if (nameField.current) nameField.current.value = "";
    clearFeedback();
    dialog.current?.close();
    setAdding(false);
  }

  async function submit(action: Action) {
    if (!account || active.current) return;
    clearFeedback();
    const name = nameField.current?.value.trim() ?? "";
    const url = urlField.current?.value.trim() ?? "";
    if (action === "delete") {
      if (!current || !window.confirm(t(language, "discordDeleteConfirm", { name: current.name }))) return;
    } else {
      if ((action === "create" && !name) || /\p{Cc}|https?:|webhooks\//iu.test(name)) return setError("discordInvalidName");
      if (!/^https:\/\/discord\.com\/api\/(?:v10\/)?webhooks\/[0-9]{15,22}\/[A-Za-z0-9._-]{32,200}$/.test(url)) {
        return setError("discordInvalidUrl");
      }
    }
    const controller = new AbortController();
    active.current = controller;
    setPending(action);
    try {
      const result = await request(apiBase, path, controller.signal, {
        action, expectedAccountId: account.accountId,
        ...(action === "delete" ? { id: selectedId } : { name, url }),
      });
      if (controller.signal.aborted) return;
      if (action === "test" && result?.ok) {
        setVerified(result.webhookName || name || "Discord");
      } else if (action === "create" && result?.connection?.id) {
        setAccount({ ...account, connections: [...account.connections, result.connection] });
        onSelect(result.connection.id);
        closeDialog();
      } else if (action === "delete" && result?.ok) {
        setAccount({ ...account, connections: account.connections.filter(entry => entry.id !== selectedId) });
        onSelect("");
      } else throw new Error();
    } catch (cause) {
      if (!controller.signal.aborted) setError(errorKey(cause));
    } finally {
      active.current = null;
      if (!controller.signal.aborted) setPending(undefined);
    }
  }

  const feedback = error && <p className="discord-error" role="alert">{t(language, error)}</p>;
  return (
    <div className="discord-field">
      <div className="discord-row">
        <label htmlFor="discord-connection">{t(language, "discordSendTo")}</label>
        <button type="button" className="discord-add" disabled={!account || !!pending}
          onClick={() => { clearFeedback(); setAdding(true); }}>
          <Plus aria-hidden size={15} />{t(language, "discordAdd")}
        </button>
      </div>
      <div className="discord-row">
        <select id="discord-connection" className="nce-field-control" disabled={!account || !!pending}
          value={selectedId} onChange={event => { clearFeedback(); onSelect(event.target.value); }}>
          <option value="">{t(language, !account && !error ? "processing" : "discordChooseConnection")}</option>
          {selectedId && !current && <option value={selectedId} disabled>
            {t(language, account ? "discordOtherConnection" : "discordLinked")}
          </option>}
          {account?.connections.map(entry => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
        </select>
        {current && <button type="button" disabled={!!pending} aria-label={t(language, "discordDelete")}
          title={t(language, "discordDelete")} onClick={() => void submit("delete")}>
          <Trash2 aria-hidden size={16} />
        </button>}
      </div>
      {!adding && feedback}
      {!account && error && <button type="button" onClick={() => setAttempt(attempt + 1)}>{t(language, "retry")}</button>}
      {adding && <dialog ref={dialog} className="discord-dialog" aria-labelledby="discord-dialog-title"
        onCancel={event => { event.preventDefault(); if (!pending) closeDialog(); }}>
        <form autoComplete="off" onSubmit={event => { event.preventDefault(); void submit("create"); }}
          onInput={clearFeedback}>
          <div className="discord-row">
            <h2 id="discord-dialog-title">{t(language, "discordNewConnection")}</h2>
            <button type="button" aria-label={t(language, "close")} disabled={!!pending} onClick={closeDialog}><X aria-hidden size={17} /></button>
          </div>
          <label className="discord-field">
            {t(language, "discordConnectionName")}
            <input className="nce-field-control" ref={nameField} disabled={!!pending} maxLength={50}
              placeholder={t(language, "discordNameExample")} />
          </label>
          <label className="discord-field">
            {t(language, "discordWebhookUrl")}
            <input type="password" className="nce-field-control" ref={urlField} disabled={!!pending}
              autoComplete="new-password" spellCheck={false} maxLength={300} placeholder="https://discord.com/api/webhooks/…" />
          </label>
          <p>{t(language, "discordUrlHelp")}</p>
          <p className="discord-notice">{t(language, "discordPrivate")}</p>
          {verified && <p role="status" className="discord-success">{t(language, "discordVerified", { name: verified })}</p>}
          {feedback}
          <div className="discord-row">
            <button type="button" disabled={!!pending} onClick={() => void submit("test")}>{t(language, pending === "test" ? "processing" : "discordTest")}</button>
            <button type="button" disabled={!!pending} onClick={closeDialog}>{t(language, "cancel")}</button>
            <button type="submit" disabled={!!pending} className="discord-primary">{t(language, pending === "create" ? "processing" : "discordSave")}</button>
          </div>
        </form>
      </dialog>}
    </div>
  );
}
