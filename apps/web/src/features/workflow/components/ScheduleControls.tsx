import { CalendarClock } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { usePreferences } from "../../preferences/preferences";
import { t, type TranslationKey } from "../../preferences/translations";
import { CsrfOriginError } from "../../security/csrf";
import { discordErrorKey } from "../nodes/discord/discordErrors";
import { fetchExecution, readExecutionJson } from "../api/executionApi";
import { submitConfirmedExecution, type ExecutionVersion } from "../api/executionSnapshot";
import type { WorkflowNode } from "../types/workflow";

const statusKeys = {
  queued: "runStatusQueued", running: "runStatusRunning", success: "runStatusSuccess",
  failed: "runStatusFailed", cancelled: "runStatusCancelled", busy: "autoBusy",
} as const;
type TriggerStatus = {
  enabled: boolean;
  activationId?: string;
  nextRunAt?: string;
  timeZone?: string;
  events?: { runId: string; at: string; status: keyof typeof statusKeys }[];
};
type Props = {
  boardId: string;
  apiBase: string;
  node: WorkflowNode;
  getExecutionVersion: (signal: AbortSignal) => Promise<ExecutionVersion>;
};

function TriggerDialog({ boardId, apiBase, node, getExecutionVersion, onClose }: Props & { onClose: () => void }) {
  const { language } = usePreferences();
  const dialog = useRef<HTMLDialogElement>(null);
  const request = useRef<AbortController | null>(null);
  const [status, setStatus] = useState<TriggerStatus>();
  const [error, setError] = useState<TranslationKey>();
  const [pending, setPending] = useState(false);
  const path = "/boards/" + encodeURIComponent(boardId) + "/schedule";
  const zone = status?.timeZone ?? "UTC";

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
        if (response.status !== 400) setStatus(undefined);
        setError(discordErrorKey(data?.code) ?? (response.status === 409 ? "autoChanged" : response.status === 400 ? "autoInvalid"
          : [401, 403].includes(response.status) ? "scheduleDenied" : "autoError"));
        return;
      }
      setStatus(data);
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

  return <dialog ref={dialog} className="board-dialog auto-trigger-dialog" aria-labelledby="auto-trigger-title"
    onKeyDown={event => event.stopPropagation()}
    onCancel={event => { event.preventDefault(); onClose(); }}>
    <div className="section-heading">
      <h2 id="auto-trigger-title">{t(language, "nodeScheduleTrigger")}</h2>
      <button type="button" className="icon-control" aria-label={t(language, "close")} onClick={onClose}>×</button>
    </div>
    <div className="auto-trigger-body">
      <p>{t(language, "scheduleHelp")}</p>
      <div className="auto-trigger-row">
        <strong role="status">{pending ? t(language, "autoWait") : status && t(language, status.enabled ? "autoOn" : "autoOff")}</strong>
        <button type="button" className="editor-run-history" disabled={pending}
          onClick={() => update("refresh")}>{t(language, "autoReload")}</button>
        {status && <button type="button" className={status.enabled ? "editor-run-cancel" : "primary-button"}
          disabled={pending} onClick={() => update(status.enabled ? "disable" : "enable")}>
          {t(language, status.enabled ? "scheduleDisable" : "autoEnable")}
        </button>}
      </div>
      {error && <p role="alert">{t(language, error)}</p>}
      {status?.enabled && <>
        {status.nextRunAt && <div>
          <strong>{t(language, "autoScheduled")} · {zone}</strong><br />
          <time dateTime={status.nextRunAt}>{new Date(status.nextRunAt).toLocaleString(language, { timeZone: zone })}</time>
        </div>}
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

export function ScheduleControls(props: Props) {
  const { language } = usePreferences();
  const [open, setOpen] = useState(false);
  const text = t(language, "autoTitle");
  return <>
    <button type="button" className="editor-run-history auto-trigger-open" aria-haspopup="dialog"
      title={text} aria-label={text} onClick={() => setOpen(true)}>
      <CalendarClock size={16} aria-hidden /><span>{text}</span>
    </button>
    {open && createPortal(<TriggerDialog {...props} onClose={() => setOpen(false)} />, document.body)}
  </>;
}
