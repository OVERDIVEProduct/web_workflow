import type { ExecutionVersion } from "../api/executionSnapshot";
import { useState } from "react";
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
  const earlierRuns = previousRuns
    .filter((entry) => entry.id !== run?.id)
    .reverse();
  const historicalRun = earlierRuns.find((entry) => entry.id === selectedRunId);
  const browsingHistory = selectedRunId !== "";
  const displayedRun = browsingHistory ? historicalRun : run;
  const displayedError = browsingHistory ? "" : error;
  const displayedStale = browsingHistory ? staleByRun?.get(selectedRunId) : staleNodeIds;
  const current = selected ? displayedRun?.nodeRuns.find(n => n.id === selected) : displayedRun?.nodeRuns.at(-1);
  return (
    <div className="execution-panel">
      <header>
        <strong>Workflow Execution</strong>
        <span>{displayedError ? "狀態／請求提示" : displayedRun?.status || (browsingHistory ? "歷史紀錄已不可用" : active ? "啟動中" : "尚無執行")}</span>
        <button onClick={onCancel} disabled={browsingHistory || !active}>
          Stop
        </button>
        {onRetry && <button onClick={onRetry}>重新查詢</button>}
        <button onClick={onClose}>關閉</button>
      </header>
      <p>執行紀錄為暫存，過期或服務重啟後可能無法取得。</p>
      {displayedRun?.executorName && <p>執行者：{displayedRun.executorName}</p>}
      {displayedRun?.cancelledByName && <p>取消者：{displayedRun.cancelledByName}</p>}
      {displayedRun?.finishedAt && <p>完成時間：{new Date(displayedRun.finishedAt).toLocaleString()}</p>}
      {displayedRun?.snapshotVersion && <p>執行快照：Board R{displayedRun.snapshotVersion.boardRevision} · Workflow R{displayedRun.snapshotVersion.workflowRevision}</p>}
      {(earlierRuns.length > 0 || browsingHistory) && (
        <label className="execution-history-select">
          歷史執行
          <select
            value={selectedRunId}
            onChange={(event) => {
              setSelectedRunId(event.target.value);
              setSelected(null);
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
      {error && (
        <p role="alert" style={{ color: "crimson" }}>
          {browsingHistory ? `最新執行：${error}` : error}
        </p>
      )}
      {displayedRun?.error && <p style={{ color: "crimson" }}>{displayedRun.error}</p>}
      <div className="execution-columns">
        <aside>
          {displayedRun?.nodeRuns.map((n, i) => (
            <button
              key={n.id}
              className={n.id === current?.id ? "active" : ""}
              onClick={() => setSelected(n.id)}
            >
              {i + 1}. {n.nodeId} · {n.status}
              {n.reused ? " · 沿用上游結果" : ""}
              {displayedStale?.has(n.nodeId) ? " · Stale／待重新測試" : ""}
            </button>
          ))}
        </aside>
        <div className="execution-data">
          {current ? (
            <div key={`${displayedRun?.id}:${current.id}`}>
              <b>{current.nodeId}</b>
              <p>
                {current.status} · {current.durationMs ?? "—"} ms
              </p>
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
      {displayedRun?.status === "success" &&
        displayedRun.targetNodeId &&
        !displayedRun.nodeRuns.some((node) => node.nodeId === displayedRun.targetNodeId) && (
          <p role="status">
            此次沒有資料抵達目標節點。請檢查上游條件與分支輸出。
          </p>
        )}
    </div>
  );
}
