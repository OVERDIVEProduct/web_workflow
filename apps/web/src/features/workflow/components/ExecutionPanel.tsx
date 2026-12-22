import type { ExecutionVersion } from "../api/executionSnapshot";
import { useState } from "react";
import { executableNodeKinds, getNodeDefinition } from "../nodes/registry";
import NodeDataViewer, { type ViewerItem } from "./NodeDataViewer";

import type { WorkflowEdge, WorkflowNode } from "../types/workflow";

type NodeRun = {
  id: string;
  runId?: string;
  nodeId: string;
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
  nodeRuns: NodeRun[];
};

function nodeTitle(run: WorkflowRun | null | undefined, nodeId: string) {
  const snapshot = run?.snapshot?.nodes.find(node => node.id === nodeId);
  // Starter boards used shorter ID prefixes before full kind names.
  const legacyKind = nodeId.startsWith("trigger-") ? "manualTrigger"
    : nodeId.startsWith("http-") ? "httpRequest"
    : executableNodeKinds.find(kind => {
      const definition = getNodeDefinition(kind);
      return definition?.name === nodeId || definition?.displayName === nodeId;
    });
  const kind = snapshot?.type ?? executableNodeKinds.find(kind =>
    nodeId === kind || nodeId.startsWith(`${kind}-`) || nodeId.startsWith(`${kind}_`) || nodeId.startsWith(`${kind}:`)) ?? legacyKind;
  const definition = getNodeDefinition(kind);
  const typeName = definition?.name ?? kind ?? "未知節點";
  const label = snapshot?.data.label?.trim();
  const defaults = ["新節點", definition?.creationLabel, definition?.initialLabel, definition?.displayName, typeName];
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
}: {
  run: WorkflowRun | null;
  previousRuns: readonly WorkflowRun[];
  error: string;
  onClose: () => void;
  onCancel: () => void;
  active: boolean;
  onRetry?: () => void;
  staleNodeIds: ReadonlySet<string>;
  staleByRun?: ReadonlyMap<string, ReadonlySet<string>>;
}) {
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
  if (selectionBatch !== batchId) {
    setSelectionBatch(batchId);
    setSelected(null);
    setExpanded(new Set());
  }
  const current = selected ? displayedRun?.nodeRuns.find(n => n.id === selected) : undefined;
  return (
    <div className="execution-panel nowheel nodrag nopan" onWheel={event => event.stopPropagation()} onPointerDown={event => event.stopPropagation()}>
      <header>
        <strong>Workflow Execution</strong>
        <span className="execution-run-status" data-status={displayedError ? "error" : displayedRun?.status}>{displayedError ? "狀態／請求提示" : displayedRun?.status || (browsingHistory ? "歷史紀錄已不可用" : active ? "啟動中" : "尚無執行")}</span>
        <button onClick={onCancel} disabled={browsingHistory || !active}>
          Stop
        </button>
        {onRetry && <button onClick={onRetry}>重新查詢</button>}
        <button onClick={onClose}>關閉</button>
      </header>
      <div className="execution-summary">
        {displayedRun?.executorName && <p>執行者：{displayedRun.executorName}</p>}
        {displayedRun?.finishedAt && <p>完成時間：{new Date(displayedRun.finishedAt).toLocaleString()}</p>}
      </div>
      {(earlierRuns.length > 0 || browsingHistory) && (
        <label className="execution-history-select">
          歷史執行
          <select
            value={selectedRunId}
            onChange={(event) => {
              setSelectedRunId(event.target.value);
              setSelected(null);
              setExpanded(new Set());
            }}
          >
            <option value="">最新執行</option>
            {browsingHistory && !historicalRun && <option value={selectedRunId}>紀錄已不可用 · {selectedRunId.slice(0, 8)}</option>}
            {earlierRuns.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.id.slice(0, 8)} · {entry.status}{entry.targetNodeId ? " · 部分執行" : ""}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="execution-columns">
        <aside aria-label="執行節點">
          {displayedRun?.nodeRuns.map((n, i) => (
            <button
              key={n.id}
              className={n.id === current?.id ? "active" : ""}
              aria-expanded={expanded.has(n.id)}
              aria-pressed={n.id === current?.id}
              onClick={() => {
                const next = new Set(expanded);
                if (next.has(n.id)) {
                  next.delete(n.id);
                  if (selected === n.id) setSelected(null);
                } else {
                  next.add(n.id);
                  setSelected(n.id);
                }
                setExpanded(next);
              }}
            >
              <span className="execution-node-heading">
                <span className="execution-node-label">
                  <span className="execution-node-name">{i + 1}. {nodeTitle(displayedRun, n.nodeId)}</span>
                  <span className="execution-node-status"> · {n.status}</span>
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
              <b>{nodeTitle(displayedRun, current.nodeId)}</b>
              <p>
                {current.status} · {current.durationMs ?? "—"} ms
              </p>
              {current.reused && <p>沿用上游結果</p>}
              {displayedStale?.has(current.nodeId) && <p>Stale／待重新測試</p>}
              {current.error && <p>{current.error}</p>}
              {current.httpResponses?.map((response, index) => <p key={index}>HTTP {response.statusCode} {response.statusText} · {response.durationMs} ms · {response.responseBytes} bytes · {response.contentType}</p>)}
              <b>Input</b>
              <NodeDataViewer
                preferenceKey={`execution:${current.nodeId}:input`}
                items={current.inputItems}
                emptyText="尚無輸入資料"
              />
              <b>Output</b>
              {Object.entries(current.outputItemsByPort).map(
                ([port, items]) => (
                  <section key={port}>
                    <strong>{port}</strong>
                    <NodeDataViewer preferenceKey={`execution:${current.nodeId}:output:${port}`} items={items} emptyText="尚無輸出資料" />
                  </section>
                ),
              )}
              {Object.keys(current.outputItemsByPort).length === 0 && (
                <p>目前沒有輸出資料。</p>
              )}
            </div>
          ) : (
            <p>{browsingHistory && !historicalRun ? "此歷史紀錄已不可用，請選擇其他執行批次。" : "尚無選定的節點執行紀錄"}</p>
          )}
        </div>
      </div>
      <footer className="execution-footer">
        {displayedRun?.cancelledByName && <p>取消者：{displayedRun.cancelledByName}</p>}
        {error && <p role="alert" className="execution-error">{browsingHistory ? `最新執行：${error}` : error}</p>}
        {displayedRun?.error && <p className="execution-error">{displayedRun.error}</p>}
        {displayedRun?.status === "success" &&
          displayedRun.targetNodeId &&
          !displayedRun.nodeRuns.some((node) => node.nodeId === displayedRun.targetNodeId) && (
            <p role="status">
              此次沒有資料抵達目標節點。請檢查上游條件與分支輸出。
            </p>
          )}
        {displayedRun?.snapshotVersion && <p>執行快照：Board R{displayedRun.snapshotVersion.boardRevision} · Workflow R{displayedRun.snapshotVersion.workflowRevision}</p>}
        <p>執行紀錄為暫存，過期或服務重啟後可能無法取得。</p>
      </footer>
    </div>
  );
}
