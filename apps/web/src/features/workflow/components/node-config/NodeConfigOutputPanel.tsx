import { useState, type ReactNode } from "react";
import { Pin, PinOff } from "lucide-react";
import { createPinnedData } from "../../../../../../../packages/shared/src/pinnedData.js";
import type { PinnedData } from "../../../../../../../packages/shared/src/pinnedData.js";
import NodeDataViewer, { type ViewerItem } from "../NodeDataViewer";
import { validViewerItems } from "../data-viewer/dataViewerUtils";
import type { RunEntry } from "./nodeConfigTypes";
import { usePreferences } from "../../../preferences/preferences";
import { t, workflowStatus } from "../../../preferences/translations";
import { resultSummary, runMessage } from "../executionResults";

type Props = {
  preview?: ReactNode;
  kind: string;
  workflowId: string;
  nodeId: string;
  runs: RunEntry[];
  currentRun?: RunEntry;
  onSelectRun: (id: string) => void;
  error: string;
  executionError: string;
  running: boolean;
  executionBusy: boolean;
  targetStatus?: string;
  outputPort: Record<string, unknown[]>;
  outputHandle: string;
  onSelectOutputHandle: (handle: string) => void;
  items: ViewerItem[] | null;
  stale: boolean;
  datasetKey: string;
  pinnedData?: PinnedData;
  canPin: boolean;
  onPinData?: (pinnedData: PinnedData | null) => void;
  panels: { focus: "input" | "output" | null; setFocus: (focus: "input" | "output" | null) => void };
};

export default function NodeConfigOutputPanel(props: Props) {
  const { language } = usePreferences();
  const {
    kind, workflowId, nodeId, runs, currentRun, onSelectRun, error,
    executionError, running, executionBusy, targetStatus, outputPort,
    outputHandle, onSelectOutputHandle, items, panels, stale, datasetKey,
    pinnedData, canPin, onPinData,
  } = props;
  const [pinError, setPinError] = useState("");
  const [view, setView] = useState<{ key: string; preview: boolean }>();
  const viewKey = JSON.stringify([datasetKey, stale, error, executionError, running, executionBusy]);
  const showPreview = !!props.preview && (view?.key === viewKey ? view.preview
    : (!currentRun || stale) && !error && !executionError && !running && !executionBusy);
  const stepError = runMessage(language, currentRun?.errorCode, currentRun?.error);
  const pinnable = currentRun?.status === "success" && !stale && Object.keys(outputPort).length > 0 &&
    Object.values(outputPort).every(validViewerItems);
  const pinCurrentRun = () => {
    if (!pinnable || running || executionBusy || !onPinData) return;
    try {
      onPinData(createPinnedData(currentRun.outputItemsByPort, currentRun.id));
      setPinError("");
    } catch (cause) {
      setPinError(cause instanceof Error ? cause.message : String(cause));
    }
  };
  const unpin = () => {
    try {
      onPinData?.(null);
      setPinError("");
    } catch (cause) {
      setPinError(cause instanceof Error ? cause.message : String(cause));
    }
  };
  function emptyText() {
    if (running || executionBusy) return t(language, "workflowNodeRunning");
    if (error) return t(language, "runNotStarted");
    if (currentRun?.status === "success") return t(language, "invalidRunData");
    if (currentRun?.status === "cancelled" || targetStatus === "cancelled") return t(language, "workflowRunCancelled");
    if (executionError || currentRun?.status === "failed" || targetStatus === "failed") return t(language, "workflowRunNoResult");
    if (targetStatus === "expired") return t(language, "resultExpired");
    if (targetStatus === "partial") return t(language, "outsideRun");
    if (targetStatus === "success") return t(language, "workflowNoDataReached");
    return kind === "manualTrigger" ? t(language, "workflowTestForInitialData") : t(language, "workflowTestForResult");
  }
  const ports = kind === "if" ? ["true", "false"] : kind === "filter" ? ["main", "discarded"] : [];
  return (
    <aside className="nce-output">
      <div className="nce-column-head">
        {props.preview ? (
          <div className="discord-tabs">
            <button
              type="button"
              aria-pressed={showPreview}
              onClick={() => setView({ key: viewKey, preview: true })}
            >
              {t(language, "discordPreview")}
            </button>
            <button
              type="button"
              aria-pressed={!showPreview}
              onClick={() => setView({ key: viewKey, preview: false })}
            >
              {t(language, "discordResults")}
            </button>
          </div>
        ) : (
          <>
            OUTPUT{" "}
            {kind === "output" ? t(language, "workflowOutputFinalInput") : ""}
          </>
        )}

        {!showPreview && (
          <span>
            {currentRun?.durationMs ?? "—"} ms ·{" "}
            {currentRun?.status
              ? workflowStatus(language, currentRun.status)
              : t(language, "workflowNotExecuted")}
          </span>
        )}

        <button
          type="button"
          className="nce-panel-action"
          onClick={() =>
            panels.setFocus(panels.focus === "output" ? null : "output")
          }
        >
          {t(
            language,
            panels.focus === "output"
              ? "workflowRestore"
              : "workflowMaximize",
          )}
        </button>
        {canPin && <button type="button" className="nce-panel-action nce-pin-data" disabled={!onPinData || running || executionBusy || (!pinnedData && !pinnable)} onClick={pinnedData ? unpin : pinCurrentRun}>
          {pinnedData ? <PinOff size={13} aria-hidden="true" /> : <Pin size={13} aria-hidden="true" />}
          {t(language, pinnedData ? "unpinResult" : "pinResult")}
        </button>}
      </div>
      {showPreview ? props.preview : <>
      {canPin && <p className="nce-pin-disclosure">{t(language, "pinDisclosure")}</p>}
      {pinnedData && <p className="nce-pin-status" role="status">{t(language, "pinnedNotice")}</p>}
      {pinError && <p className="nce-pin-error" role="alert">{pinError}</p>}
      {runs.length > 0 && <select className="nce-run-select nce-field-control" aria-label="OUTPUT Run" value={currentRun?.id || ""} onChange={(event) => onSelectRun(event.target.value)}>
        {!currentRun && <option value="">{t(language, "workflowNoRunSelected")}</option>}
        {currentRun && <option value="">{t(language, "workflowAutoSelectRun")}</option>}
        {runs.map((run, index) => <option key={run.id} value={run.id}>{index + 1} of {runs.length} ({run.inputItems.length} input items) · {workflowStatus(language, run.status)} · {run.id.slice(0, 8)}{run.reused ? ` · ${t(language, "workflowCached")}` : ""}</option>)}
      </select>}
      {currentRun && <p className="nce-viewer-context">
        {[resultSummary(language, kind, currentRun), currentRun.reused && t(language, "reusedResult"),
          currentRun.usedPinnedData && t(language, "usedPinnedResult"), currentRun.id.slice(0, 8)].filter(Boolean).join(" · ")}
      </p>}
      {stale && <p className="nce-viewer-stale" role="status">{t(language, "workflowStaleOutput")}</p>}
      <div className="nce-output-messages">
        {(error || executionError) && <p role="alert" className="nce-error-banner">{runMessage(language, undefined, error || executionError)}</p>}
        {stepError && stepError !== (error || executionError) && <p role="alert" className="nce-error-banner">{stepError}</p>}
        {currentRun?.httpResponses?.map((response, index) => <p className="ns-http-response" key={index}>
          HTTP {response.statusCode} {response.statusText} · {response.durationMs} ms · {(response.responseBytes / 1024).toFixed(1)} KB {currentRun.httpResponses && currentRun.httpResponses.length > 1 ? `（第 ${index + 1} 次請求）` : ""}
        </p>)}
      </div>
      {currentRun?.status === "success" && ports.length > 0 && <div className="ns-port">
        {ports.map(port => {
          const label = port === "main" ? "Kept" : port[0].toUpperCase() + port.slice(1);
          const valid = validViewerItems(outputPort[port]);
          return <button key={port} type="button" disabled={!valid} aria-pressed={outputHandle === port}
            className={outputHandle === port ? "active" : ""} onClick={() => onSelectOutputHandle(port)}>
            {label} ({valid ? outputPort[port].length : "—"})
          </button>;
        })}
      </div>}
      {kind === "filter" && <p className="nce-filter-hint">{t(language, "discardedOnly")}</p>}
      {kind === "filter" && currentRun?.status === "success" && !currentRun.usedPinnedData && currentRun.inputItems.length > 0 && outputPort.main?.length === 0 &&
        <p role="status" className="nce-filter-hint">{t(language, "filterNone")} {Object.keys((currentRun.inputItems[0] as ViewerItem)?.json || {}).join(", ")}</p>}
      {kind === "httpRequest" && currentRun && !currentRun.usedPinnedData && currentRun.inputItems.length > 1 &&
        <p className="nce-filter-hint">{t(language, "httpMultiple", { count: currentRun.inputItems.length })}</p>}
      <NodeDataViewer key={datasetKey} preferenceKey={`${workflowId}:${nodeId}:output`} items={items} emptyText={emptyText()} />
      </>}
    </aside>
  );
}
