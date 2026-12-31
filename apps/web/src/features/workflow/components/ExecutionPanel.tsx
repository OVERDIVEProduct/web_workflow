import { conditionValidationMessage } from "../nodes/shared/conditionInput";
import type { ExecutionVersion } from "../api/executionSnapshot";
import { useEffect, useRef, useState } from "react";
import { usePreferences } from "../../preferences/preferences";
import { t, workflowStatus } from "../../preferences/translations";
import { isTerminalRun } from "../api/runLifecycle";
import { completionSelection, resultKind, resultSummary, runMessage } from "./executionResults";
import { validViewerItems } from "./data-viewer/dataViewerUtils";
import { executableNodeKinds, getNodeDefinition, getNodeTypeLabel, isTriggerNode } from "../nodes/registry";
import NodeDataViewer, { type ViewerItem } from "./NodeDataViewer";

import type { WorkflowEdge, WorkflowNode } from "../types/workflow";

export type NodeRun = {
  id: string;
  runId?: string;
  nodeId: string;
  nodeType?: string;
  usedPinnedData?: boolean;
  sourceEdgeId?: string | null;
  sourceNodeRunId?: string | null;
  status: string;
  error?: string;
  inputItems: ViewerItem[];
  outputItemsByPort: Record<string, ViewerItem[]>;
  durationMs?: number;
  reused?: boolean;
  httpResponses?: { statusCode: number; statusText: string; durationMs: number; responseBytes: number; contentType: string }[];
};
export type WorkflowRun = {
  sample?: boolean;
  id: string;
  status: string;
  executorName?: string;
  cancelledByName?: string;
  createdAt?: string;
  startedAt?: string;
  finishedAt?: string;
  errorCode?: string;
  error?: string | null;
  targetNodeId?: string;
  snapshotVersion?: ExecutionVersion;
  snapshot?: { nodes: WorkflowNode[]; edges: WorkflowEdge[] };
  nodeLabels?: Record<string, string>;
  nodeRuns: NodeRun[];
};

function nodeTitle(run: WorkflowRun | null | undefined, { nodeId, nodeType }: NodeRun, language: "zh-TW" | "en", demo = false) {
  const snapshot = run?.snapshot?.nodes.find(node => node.id === nodeId);
  // Starter boards used shorter ID prefixes before full kind names.
  const legacyKind = nodeId.startsWith("trigger-") ? "manualTrigger"
    : nodeId.startsWith("http-") ? "httpRequest"
    : executableNodeKinds.find(kind => {
      const definition = getNodeDefinition(kind);
      return definition?.name === nodeId || definition?.displayName === nodeId;
    });
  const kind = nodeType ?? snapshot?.type ?? executableNodeKinds.find(kind =>
    nodeId === kind || nodeId.startsWith(`${kind}-`) || nodeId.startsWith(`${kind}_`) || nodeId.startsWith(`${kind}:`)) ?? legacyKind;
  const definition = getNodeDefinition(kind);
  const typeName = demo ? definition?.name ?? kind ?? "未知節點" : getNodeTypeLabel(kind, language);
  const rawLabel = snapshot?.data.label ?? run?.nodeLabels?.[nodeId];
  const label = typeof rawLabel === "string" ? rawLabel.trim() : "";
  const defaults = ["新節點", definition?.creationLabel, definition?.initialLabel, definition?.displayName, definition?.name];
  return label && !defaults.includes(label) ? `${typeName} · ${label}` : typeName;
}
export default function ExecutionPanel({
  run,
  previousRuns,
  error,
  onClose,
  onCancel,
  active,
  onRetry,
  staleNodeIds,
  staleByRun,
  followRunId,
  requestedNodeId,
  pendingMessage,
  demo = false,
  demoBoard = false,
  onSample,
}: {
  run: WorkflowRun | null;
  previousRuns: readonly WorkflowRun[];
  error: string;
  onClose: () => void;
  onCancel?: () => void;
  active: boolean;
  onRetry?: () => void;
  staleNodeIds: ReadonlySet<string>;
  staleByRun?: ReadonlyMap<string, ReadonlySet<string>>;
  followRunId?: string;
  requestedNodeId?: string;
  pendingMessage?: string;
  demo?: boolean;
  demoBoard?: boolean;
  onSample?: () => void;
}) {
  const { language } = usePreferences();
  const [handledRunId, setHandledRunId] = useState<string>();
  const list = useRef<HTMLElement>(null);
  const [selectedRunId, setSelectedRunId] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const earlierRuns = previousRuns
    .filter((entry) => entry.id !== run?.id)
    .reverse();
  const historicalRun = earlierRuns.find((entry) => entry.id === selectedRunId);
  const browsingHistory = selectedRunId !== "";
  const displayedRun = browsingHistory ? historicalRun : run;
  const displayedError = browsingHistory ? "" : error;
  const displayedStale = browsingHistory ? staleByRun?.get(selectedRunId) : staleNodeIds;
  const batchId = displayedRun?.id ?? null;
  const [selectionBatch, setSelectionBatch] = useState(batchId);
  if (selectionBatch !== batchId && !pendingMessage) {
    setSelectionBatch(batchId);
    setSelected(null);
    setExpanded(new Set());
  }
  const current = selected ? displayedRun?.nodeRuns.find(n => n.id === selected) : undefined;
  const kind = current && displayedRun ? resultKind(displayedRun, current) : undefined;
  const ready = run && run.id === followRunId && isTerminalRun(run.status);
  const failedNode = displayedRun?.nodeRuns.find(node => node.status === "failed" && node.error && node.error === displayedRun.error);
  const failedKind = failedNode && displayedRun ? resultKind(displayedRun, failedNode) : undefined;
  const runError = displayedRun?.error && (!displayedRun.errorCode || displayedRun.errorCode === "RUN_FAILED") && (failedKind === "if" || failedKind === "filter")
    ? conditionValidationMessage(displayedRun.error, language)
    : runMessage(language, displayedRun?.errorCode, displayedRun?.error);
  useEffect(() => {
    if (!run || browsingHistory || handledRunId === run.id || (!requestedNodeId && !ready)) return;
    // A direct canvas request must not silently select a different node or batch.
    const id = requestedNodeId
      ? run.nodeRuns.slice().reverse().find(entry => entry.nodeId === requestedNodeId)?.id
      : completionSelection(run);
    if (!id) return;
    setHandledRunId(run.id);
    setSelected(id);
    setExpanded(new Set([id]));
  }, [run, ready, browsingHistory, handledRunId, requestedNodeId]);
  useEffect(() => {
    if (selected) list.current?.querySelector("button.active")?.scrollIntoView({ block: "nearest" });
  }, [selected, batchId]);

  function chooseNode(id: string, collapse: boolean) {
    // Manual selection (including collapse) takes priority over later completion.
    if (!browsingHistory && displayedRun) setHandledRunId(displayedRun.id);
    const next = new Set(expanded);
    if (collapse) {
      next.delete(id);
      if (selected === id) setSelected(null);
    } else {
      next.add(id);
      setSelected(id);
    }
    setExpanded(next);
  }

  return (
    <div className="execution-panel nowheel nodrag nopan" onWheel={event => event.stopPropagation()} onPointerDown={event => event.stopPropagation()}>
      <header>
        <strong>{demo ? "Workflow Execution" : t(language, "executionTitle")}</strong>
        <span className="execution-run-status" data-status={displayedError ? "error" : displayedRun?.status}>
          {displayedError ? t(language, "runNotice") : (displayedRun?.status && (demo ? displayedRun.status : workflowStatus(language, displayedRun.status))) || pendingMessage ||
            t(language, browsingHistory ? "runHistoryUnavailable" : active ? "runStarting" : "noRunResults")}
        </span>
        {onCancel && <button onClick={onCancel} disabled={browsingHistory || !active}>
          {demo ? "Stop" : t(language, "stopExecution")}
        </button>}
        {onRetry && <button onClick={onRetry}>{t(language, "editorRetry")}</button>}
        <button onClick={onClose}>{t(language, "close")}</button>
      </header>
      <div className="execution-summary">
        {displayedRun?.executorName && <p>{t(language, "runExecutor", { name: displayedRun.executorName })}</p>}
        {displayedRun?.finishedAt && <p>{t(language, "runFinishTime", { time: new Date(displayedRun.finishedAt).toLocaleString(language) })}</p>}
      </div>
      {(earlierRuns.length > 0 || browsingHistory) && (
        <div className="execution-history-select">
          {t(language, "runHistory")}
          <select
            aria-label={t(language, "runHistory")}
            value={selectedRunId}
            onChange={(event) => {
              setSelectedRunId(event.target.value);
              setSelected(null);
              setExpanded(new Set());
            }}
          >
            <option value="">{t(language, "latestRun")}</option>
            {browsingHistory && !historicalRun && <option value={selectedRunId}>{t(language, "executionHistoryUnavailable")} · {selectedRunId.slice(0, 8)}</option>}
            {earlierRuns.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.id.slice(0, 8)} · {workflowStatus(language, entry.status)}{entry.targetNodeId ? ` · ${t(language, "executionPartial")}` : ""}
              </option>
            ))}
          </select>
          {browsingHistory && ready && handledRunId !== run.id &&
            <button type="button" onClick={() => setSelectedRunId("")}>{t(language, "showNewResult")}</button>}
        </div>
      )}
      <div className="execution-columns">
        <aside ref={list} aria-label={t(language, "executionNodes")}>
          {displayedRun?.nodeRuns.map((n, i) => (
            <button
              key={n.id}
              className={n.id === current?.id ? "active" : ""}
              aria-expanded={expanded.has(n.id)}
              aria-pressed={n.id === current?.id}
              onClick={event => {
                // Clicking an open, inactive row selects it. Its arrow can still collapse it independently.
                const arrow = event.target instanceof Element && event.target.classList.contains("execution-node-arrow");
                chooseNode(n.id, expanded.has(n.id) && (selected === n.id || arrow));
              }}
              onKeyDown={event => {
                if (event.key !== "ArrowLeft" || !expanded.has(n.id)) return;
                event.preventDefault();
                event.stopPropagation();
                chooseNode(n.id, true);
              }}
            >
              <span className="execution-node-heading">
                <span className="execution-node-label">
                  <span className="execution-node-name">{i + 1}. {nodeTitle(displayedRun, n, language, demo)}</span>
                  <span className="execution-node-status"> · {demo ? n.status : workflowStatus(language, n.status)}</span>
                </span>
                <span className="execution-node-arrow" aria-hidden="true">{expanded.has(n.id) ? "▲" : "▼"}</span>
              </span>
              {expanded.has(n.id) && <span className="execution-node-id">{n.nodeId}</span>}
            </button>
          ))}
        </aside>
        <div className="execution-data">
          {current ? (
            <div key={`${displayedRun?.id}:${current.id}`}>
              <b>{nodeTitle(displayedRun, current, language, demo)}</b>
              <p>
                {demo ? current.status : workflowStatus(language, current.status)} · {current.durationMs ?? "—"} ms {resultSummary(language, kind, current)}
              </p>
              {current.reused && <p>{t(language, "reusedResult")}</p>}
              {current.usedPinnedData && <p>{t(language, "usedPinnedResult")}</p>}
              {displayedStale?.has(current.nodeId) && <p>{t(language, "executionStale")}</p>}
              {current.error && <p>{kind === "if" || kind === "filter" ? conditionValidationMessage(current.error, language) : runMessage(language, undefined, current.error)}</p>}
              {current.httpResponses?.map((response, index) => <p key={index}>HTTP {response.statusCode} {response.statusText} · {response.durationMs} ms · {response.responseBytes} bytes · {response.contentType}</p>)}
              {!isTriggerNode(kind) && <>
              <b>{kind === "output" ? t(language, "terminalReceived") : t(language, "executionInput")}</b>
              <NodeDataViewer
                preferenceKey={`execution:${current.nodeId}:input`}
                items={validViewerItems(current.inputItems) ? current.inputItems : null}
                emptyText={t(language, "invalidRunData")}
              />
              </>}
              {kind !== "output" && <>
              <b>{t(language, "executionOutput")}</b>
              {current.status === "success" && Object.entries(current.outputItemsByPort).map(
                ([port, items]) => (
                  <section key={port}>
                    <strong>{port === "true" ? t(language, "branchTrue") : port === "false" ? t(language, "branchFalse") : port === "discarded" ? t(language, "branchDiscarded") : port === "main" ? t(language, kind === "filter" ? "branchKept" : "branchMain") : port}</strong>
                    {port === "discarded" && <p>{t(language, "discardedOnly")}</p>}
                    <NodeDataViewer preferenceKey={`execution:${current.nodeId}:output:${port}`} items={validViewerItems(items) ? items : null} emptyText={t(language, "invalidRunData")} />
                  </section>
                ),
              )}
              {current.status !== "success" || !Object.keys(current.outputItemsByPort).length
                ? <p>{t(language, current.status === "cancelled" ? "runCancelled" : current.status === "running" ? "nodeRunning" : current.status === "failed" ? "runFailed" : "invalidRunData")}</p>
                : null}
              </>}
            </div>
          ) : (
            <p>{displayedError ? (demoBoard ? t(language, "demoFix") : null) : pendingMessage ||
              (browsingHistory && !historicalRun ? t(language, "runChooseOtherHistory")
                : requestedNodeId && displayedRun && handledRunId !== displayedRun.id
                  ? t(language, isTerminalRun(displayedRun.status) ? "runNodeMissing" : "runNodePending")
                  : displayedRun?.status === "failed" ? t(language, "runFailed")
                  : displayedRun?.status === "cancelled" ? t(language, "runCancelled")
                  : t(language, "runSelectNode"))}</p>
          )}
        </div>
      </div>
      <footer className="execution-footer">
        {demoBoard && displayedRun?.sample && <p role="status">{t(language, "demoSampleUsed")}</p>}
        {onSample && !active && !browsingHistory && !displayedRun?.sample &&
          (displayedError || displayedRun?.status === "failed") &&
          <button type="button" onClick={onSample}>{t(language, "demoSample")}</button>}
        {displayedRun?.cancelledByName && <p>{t(language, "cancelledBy", { name: displayedRun.cancelledByName })}</p>}
        {error && <p role="alert" className="execution-error">{browsingHistory ? t(language, "executionLatestError", { error }) : error}</p>}
        {runError && <p role="alert" className="execution-error">{runError}</p>}
        {displayedRun?.status === "success" &&
          displayedRun.targetNodeId &&
          !displayedRun.nodeRuns.some((node) => node.nodeId === displayedRun.targetNodeId) && (
            <p role="status">
              {t(language, "executionNotReached")}
            </p>
          )}
        {displayedRun?.snapshotVersion && <p>{t(language, "executionSnapshot", { board: displayedRun.snapshotVersion.boardRevision, workflow: displayedRun.snapshotVersion.workflowRevision })}</p>}
        <p>{t(language, "runUnavailableHint")}</p>
      </footer>
    </div>
  );
}
