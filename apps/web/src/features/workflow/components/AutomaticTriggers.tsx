import { Copy, Eye, EyeOff, Zap } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { usePreferences } from "../../preferences/preferences";
import { t, type TranslationKey } from "../../preferences/translations";
import { CsrfOriginError } from "../../security/csrf";
import { fetchExecution, readExecutionJson } from "../api/executionApi";
import { submitConfirmedExecution, type ExecutionVersion } from "../api/executionSnapshot";
import { discordErrorKey } from "../nodes/discord/discordErrors";
import type { WorkflowNode } from "../types/workflow";

const statusKeys = {
  queued: "runStatusQueued", running: "runStatusRunning", success: "runStatusSuccess",
  failed: "runStatusFailed", cancelled: "runStatusCancelled", busy: "autoBusy",
} as const;
const managementErrors: Record<string, TranslationKey> = {
  WEBHOOK_INVALID_PATH: "autoPathInvalid",
  WEBHOOK_PATH_TAKEN: "autoPathTaken",
  WEBHOOK_INVALID_CREDENTIAL: "autoCredentialInvalid",
  WEBHOOK_CREDENTIAL_LIMIT: "autoCredentialLimit",
  WEBHOOK_CREDENTIAL_IN_USE: "autoCredentialInUse",
  WEBHOOK_CREDENTIAL_EXISTS: "autoCredentialExists",
};
type Action = "refresh" | "enable" | "disable" | "createCredential" | "rotateCredential" | "deleteCredential";
type Credential = { id: string; name: string };
type TriggerStatus = {
  enabled: boolean;
  activationId?: string;
  method?: string;
  webhookPath?: string;
  path?: string;
  credentials?: Credential[];
  credentialId?: string;
  issuedCredentialId?: string;
  token?: string;
  events?: { runId: string; at: string; status: keyof typeof statusKeys }[];
};
type Props = {
  boardId: string;
  apiBase: string;
  node: WorkflowNode;
  getExecutionVersion: (signal: AbortSignal) => Promise<ExecutionVersion>;
};

function CopyField({ label, value, secret = false }: { label: string; value: string; secret?: boolean }) {
  const { language } = usePreferences();
  const [shown, setShown] = useState(false);
  const [notice, setNotice] = useState<TranslationKey>();
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setNotice("autoCopied");
    } catch {
      setNotice("autoManualCopy");
    }
  }
  return <div>
    <div>{label}</div>
    <div className="auto-trigger-row">
      <input className="field-control" readOnly aria-label={label} autoComplete="off"
        type={secret && !shown ? "password" : "text"} value={value} onFocus={e => e.target.select()} />
      {secret && <button type="button" className="icon-control" aria-label={t(language, shown ? "autoHide" : "autoReveal")}
        onClick={() => setShown(!shown)}>{shown ? <EyeOff size={18} /> : <Eye size={18} />}</button>}
      <button type="button" className="icon-control" aria-label={t(language, "autoCopy", { label })} onClick={copy}>
        <Copy size={18} />
      </button>
    </div>
    {notice && <small role="status">{t(language, notice)}</small>}
  </div>;
}

function TriggerDialog({ boardId, apiBase, node, getExecutionVersion, onClose }: Props & { onClose: () => void }) {
  const { language } = usePreferences();
  const dialog = useRef<HTMLDialogElement>(null);
  const request = useRef<AbortController | null>(null);
  const [status, setStatus] = useState<TriggerStatus>();
  const [error, setError] = useState<TranslationKey>();
  const [pending, setPending] = useState(false);
  const [draftPath, setDraftPath] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const [newName, setNewName] = useState("");
  const path = "/boards/" + encodeURIComponent(boardId) + "/trigger";
  const credentials = status?.credentials ?? [];
  const issuedName = credentials.find(entry => entry.id === status?.issuedCredentialId)?.name;
  const paused = !status?.enabled && !!status?.webhookPath;
  const configuredMethod = node.data.config?.method;
  const method = !status?.enabled && (configuredMethod === "POST" || configuredMethod === "GET")
    ? configuredMethod : status?.method;

  async function update(action: Action, credential?: Credential) {
    if (request.current) return;
    if (action === "enable" && draftPath && !/^[a-z0-9](?:[a-z0-9_-]{0,62}[a-z0-9])?$/.test(draftPath))
      return setError("autoPathInvalid");
    if (credential && !window.confirm(t(language, action === "rotateCredential"
      ? "autoCredentialRotateConfirm" : "autoCredentialDeleteConfirm", { name: credential.name }))) return;
    const controller = new AbortController();
    request.current = controller;
    const { signal } = controller;
    setPending(true);
    setError(undefined);
    try {
      let expectedVersion: ExecutionVersion | undefined;
      if (action === "enable") {
        try { expectedVersion = await getExecutionVersion(signal); }
        catch {
          if (!signal.aborted) setError("autoSavedRequired");
          return;
        }
      }
      const activationId = status?.activationId;
      const payload = action === "enable"
        ? { enabled: true, triggerId: node.id, expectedVersion, activationId, path: draftPath, credentialId: selectedId || undefined }
        : action === "disable" ? { enabled: false, activationId }
        : { action, activationId, credentialId: credential?.id, name: action === "createCredential" ? newName.trim() : undefined };
      const result = await submitConfirmedExecution(async (confirmWrites, confirmBroadcast) => {
        const response = await fetchExecution(apiBase, path, {
          signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]), cache: "no-store", redirect: "error",
          ...(action === "refresh" ? {} : {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify(action === "enable" ? { ...payload, confirmWrites, confirmBroadcast } : payload),
          }),
        });
        return { response, data: await readExecutionJson(response) };
      }, (_, discord, mention) => window.confirm(mention ? t(language, "discordBroadcastAutoConfirm", { mention })
        : t(language, discord ? "discordAutoConfirm" : "autoWrite")), signal);
      if (!result || signal.aborted) return;
      const { response, data } = result;
      if (!response.ok || typeof data?.enabled !== "boolean") {
        if (Object.hasOwn(managementErrors, data?.code)) return setError(managementErrors[data.code]);
        if (response.status !== 400) setStatus(undefined);
        setError(discordErrorKey(data?.code) ?? (response.status === 409 ? "autoChanged" : response.status === 400 ? "autoInvalid"
          : [401, 403].includes(response.status) ? "autoDenied" : "autoError"));
        return;
      }
      const updated: TriggerStatus = data;
      const choices = updated.credentials ?? [];
      const editingKeys = !!credential || action === "createCredential";
      if (!editingKeys) setDraftPath(updated.path ?? "");
      if (action === "createCredential") setNewName("");
      const preferred = editingKeys && !updated.enabled
        ? action === "createCredential" ? updated.issuedCredentialId : selectedId
        : updated.credentialId;
      setSelectedId(choices.find(entry => entry.id === preferred)?.id ?? choices[0]?.id ?? "");
      // The one-time key never leaves this dialog. A changed version on refresh may mean another member rotated it.
      const retain = status?.token && !updated.token && choices.some(entry => entry.id === status.issuedCredentialId) &&
        (action !== "refresh" || updated.activationId === status.activationId);
      setStatus(retain ? { ...updated, token: status.token, issuedCredentialId: status.issuedCredentialId } : updated);
    } catch (issue) {
      if (!signal.aborted) {
        setStatus(undefined);
        setError(issue instanceof CsrfOriginError ? "csrfOriginDenied" : "autoError");
      }
    } finally {
      if (request.current === controller) {
        request.current = null;
        setPending(false);
      }
    }
  }

  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    void update("refresh");
    return () => {
      request.current?.abort();
      request.current = null;
      element.close();
    };
  }, []);

  const url = status?.webhookPath && new URL(status.webhookPath, new URL(apiBase, location.origin)).href;
  return <dialog ref={dialog} className="board-dialog auto-trigger-dialog" aria-labelledby="auto-trigger-title"
    onKeyDown={event => event.stopPropagation()}
    onCancel={event => { event.preventDefault(); onClose(); }}>
    <div className="section-heading">
      <h2 id="auto-trigger-title">{t(language, "nodeWebhookTrigger")}</h2>
      <button type="button" className="icon-control" aria-label={t(language, "close")} onClick={onClose}>×</button>
    </div>
    <div className="auto-trigger-body">
      <div className="auto-trigger-row">
        <strong role="status">{pending ? t(language, "autoWait") : status && t(language, status.enabled ? "autoOn" : paused ? "autoPaused" : "autoOff")}</strong>
        <button type="button" className="editor-run-history" disabled={pending}
          onClick={() => update("refresh")}>{t(language, "autoReload")}</button>
        {status && <button type="button" className={status.enabled ? "editor-run-cancel" : "primary-button"}
          disabled={pending} onClick={() => update(status.enabled ? "disable" : "enable")}>
          {t(language, status.enabled ? "autoDisable" : paused ? "autoResume" : "autoEnable")}
        </button>}
      </div>
      {error && <p role="alert">{t(language, error)}</p>}
      {status && <>
        <p>{t(language, "autoHelp")}</p>
        {url && <CopyField key={url} label={method + " · " + t(language, "autoUrl")} value={url} />}
        {paused && method && status.method && method !== status.method &&
          <small>{t(language, "autoMethodChanged", { before: status.method, after: method })}</small>}
        {status.enabled ? <small>{t(language, "autoPauseHelp")}</small> : <>
          <label>{t(language, "autoPath")}
            <input className="field-control" value={draftPath} disabled={pending}
              placeholder={t(language, "autoPathPlaceholder")} autoComplete="off" spellCheck={false}
              onChange={event => { setDraftPath(event.target.value); setError(undefined); }} />
          </label>
          <small>{t(language, "autoPathHint")}</small>
        </>}
        <label>{t(language, "autoCredential")}
          <select className="field-control" value={selectedId} disabled={pending || status.enabled || !credentials.length}
            onChange={event => setSelectedId(event.target.value)}>
            {!credentials.length && <option value="">{t(language, "autoCredentialAuto")}</option>}
            {credentials.map(entry => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
          </select>
        </label>
        {paused && (draftPath !== status.path || selectedId !== status.credentialId) &&
          <small>{t(language, "autoPendingChange")}</small>}
        {status.token && <div className="auto-trigger-key">
          {issuedName && <strong>{t(language, "autoCredentialIssued", { name: issuedName })}</strong>}
          {issuedName && selectedId !== status.issuedCredentialId && <small>{t(language, "autoCredentialUnselected")}</small>}
          <CopyField key={status.activationId} label={t(language, "autoToken")} value={"Authorization: Bearer " + status.token} secret />
          <small>{t(language, "autoKeyOnce")}</small>
        </div>}
        {!status.token && credentials.length > 0 && <small>{t(language, "autoRekey")}</small>}
        <details>
          <summary>{t(language, "autoCredentials")} ({credentials.length}/8)</summary>
          {credentials.map(entry => {
            const inUse = status.enabled && entry.id === status.credentialId;
            return <div className="auto-trigger-row" key={entry.id}>
              <strong>{entry.name}{inUse && " · " + t(language, "autoCredentialLinked")}</strong>
              <button type="button" className="editor-run-history" disabled={pending}
                onClick={() => update("rotateCredential", entry)}>{t(language, "autoCredentialRotate")}</button>
              <button type="button" className="editor-run-cancel" disabled={pending || inUse}
                onClick={() => update("deleteCredential", entry)}>{t(language, "autoCredentialDelete")}</button>
            </div>;
          })}
          {credentials.length < 8 ? <form className="auto-trigger-row" onSubmit={event => {
            event.preventDefault();
            if (newName.trim()) void update("createCredential");
          }}>
            <input className="field-control" value={newName} maxLength={50} disabled={pending} autoComplete="off"
              aria-label={t(language, "autoCredentialName")} placeholder={t(language, "autoCredentialPlaceholder")}
              onChange={event => setNewName(event.target.value)} />
            <button className="editor-run-history" type="submit" disabled={pending || !newName.trim()}>
              {t(language, "autoCredentialCreate")}
            </button>
          </form> : <small>{t(language, "autoCredentialLimit")}</small>}
        </details>
        <strong>{t(language, "autoHistory")}</strong>
        {!status.events?.length && <small>{t(language, "autoNone")}</small>}
        {status.events?.map(event => <div className="auto-trigger-row" key={event.runId}>
          <time dateTime={event.at}>{new Date(event.at).toLocaleString(language)}</time>
          <code>{event.runId.slice(0, 8)}</code>
          <span>{t(language, statusKeys[event.status] ?? "runStatusFailed")}</span>
        </div>)}
        <details>
          <summary>{t(language, "autoRetryTitle")}</summary>
          <p>{t(language, "autoRetryHelp")}</p>
          <p>{t(language, "autoDuplicateHelp")}</p>
        </details>
        <small>{t(language, "autoPrivacy")}</small>
      </>}
    </div>
  </dialog>;
}

export function AutomaticTriggers(props: Props) {
  const { language } = usePreferences();
  const [open, setOpen] = useState(false);
  const text = t(language, "autoTitle");
  return <>
    <button type="button" className="editor-run-history auto-trigger-open" aria-haspopup="dialog"
      title={text} aria-label={text} onClick={() => setOpen(true)}>
      <Zap size={16} aria-hidden /><span>{text}</span>
    </button>
    {open && createPortal(<TriggerDialog {...props} onClose={() => setOpen(false)} />, document.body)}
  </>;
}
