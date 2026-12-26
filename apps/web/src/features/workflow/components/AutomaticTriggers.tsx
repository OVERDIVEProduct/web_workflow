import { Copy, Eye, EyeOff, Zap } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { usePreferences } from "../../preferences/preferences";
import { t, type TranslationKey } from "../../preferences/translations";
import { fetchExecution, readExecutionJson } from "../api/executionApi";
import { submitConfirmedExecution, type ExecutionVersion } from "../api/executionSnapshot";
import { discordErrorKey } from "../nodes/discord/discordErrors";
import type { WorkflowNode } from "../types/workflow";

const statusKeys = {
  queued: "runStatusQueued", running: "runStatusRunning", success: "runStatusSuccess",
  failed: "runStatusFailed", cancelled: "runStatusCancelled", busy: "autoBusy",
} as const;
type TriggerStatus = {
  enabled: boolean;
  activationId?: string;
  method?: string;
  webhookPath?: string;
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
  const path = "/boards/" + encodeURIComponent(boardId) + "/trigger";

  async function update(action: "refresh" | "enable" | "disable") {
    if (request.current) return;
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
      const payload = action === "enable" ? { enabled: true, triggerId: node.id, expectedVersion }
        : { enabled: false, activationId: status?.activationId };
      const result = await submitConfirmedExecution(async confirmWrites => {
        const response = await fetchExecution(apiBase, path, {
          signal, cache: "no-store",
          ...(action === "refresh" ? {} : {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ ...payload, confirmWrites }),
          }),
        });
        return { response, data: await readExecutionJson(response) };
      }, (_, discord) => window.confirm(t(language, discord ? "discordAutoConfirm" : "autoWrite")), signal);
      if (!result || signal.aborted) return;
      const { response, data } = result;
      if (!response.ok || typeof data?.enabled !== "boolean") {
        if (response.status !== 400) setStatus(undefined);
        setError(discordErrorKey(data?.code) ?? (response.status === 409 ? "autoChanged" : response.status === 400 ? "autoInvalid"
          : [401, 403].includes(response.status) ? "autoDenied" : "autoError"));
        return;
      }
      // A key is ephemeral to this dialog. A refresh for the same activation
      // may keep it, but a new activation or closing the dialog must discard it.
      setStatus(previous => ({ ...data, token: data.token ??
        (data.enabled && data.activationId === previous?.activationId ? previous?.token : undefined) }));
    } catch {
      if (!signal.aborted) {
        setStatus(undefined);
        setError("autoError");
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
    onCancel={event => { event.preventDefault(); onClose(); }}>
    <div className="section-heading">
      <h2 id="auto-trigger-title">{t(language, "nodeWebhookTrigger")}</h2>
      <button type="button" className="icon-control" aria-label={t(language, "close")} onClick={onClose}>×</button>
    </div>
    <div className="auto-trigger-body">
      <p>{t(language, "autoHelp")}</p>
      <p>{t(language, "autoPrivacy")}</p>
      <div className="auto-trigger-row">
        <strong role="status">{pending ? t(language, "autoWait") : status && t(language, status.enabled ? "autoOn" : "autoOff")}</strong>
        <button type="button" className="editor-run-history" disabled={pending}
          onClick={() => update("refresh")}>{t(language, "autoReload")}</button>
        {status && <button type="button" className={status.enabled ? "editor-run-cancel" : "primary-button"}
          disabled={pending} onClick={() => update(status.enabled ? "disable" : "enable")}>
          {t(language, status.enabled ? "autoDisable" : "autoEnable")}
        </button>}
      </div>
      {error && <p role="alert">{t(language, error)}</p>}
      {status?.enabled && <>
        {url && <>
          <CopyField key={url} label={status.method + " · " + t(language, "autoUrl")} value={url} />
          {status.token && <CopyField label={t(language, "autoToken")} value={"Authorization: Bearer " + status.token} secret />}
          <small>{t(language, status.token ? "autoKeyOnce" : "autoRekey")}</small>
        </>}
        <strong>{t(language, "autoHistory")}</strong>
        {!status.events?.length && <small>{t(language, "autoNone")}</small>}
        {status.events?.map(event => <div className="auto-trigger-row" key={event.runId}>
          <time dateTime={event.at}>{new Date(event.at).toLocaleString(language)}</time>
          <code>{event.runId.slice(0, 8)}</code>
          <span>{t(language, statusKeys[event.status] ?? "runStatusFailed")}</span>
        </div>)}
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
