import { useRef, useState } from "react";
import { Square } from "lucide-react";
import type { ViewerItem } from "./NodeDataViewer";
import { ConditionFieldMapping, useConditionFieldMapping } from "../nodes/shared/conditionFieldMapping";
import type { WorkflowNode } from "../types/workflow";
import type { PinnedData } from "../../../../../../packages/shared/src/pinnedData.js";
import { getNodeDefinition } from "../nodes/registry";
import "./nodeConfigEditor.css";
import "./nodeInputStates.css";
import { useResizablePanels } from "./data-viewer/useResizablePanels";
import NodeConfigInputPanel from "./node-config/NodeConfigInputPanel";
import NodeConfigOutputPanel from "./node-config/NodeConfigOutputPanel";
import NodeConfigParametersPanel from "./node-config/NodeConfigParametersPanel";
import type { SourceRun, StepEntry } from "./node-config/nodeConfigTypes";
import { useNodeConfigExecution } from "./node-config/useNodeConfigExecution";
import { useNodeConfigDraft } from "./node-config/useNodeConfigDraft";

type Config = Record<string, unknown>;
export type ConfigChange = { key: string; expected: unknown; value: unknown };
export default function NodeConfigEditor({
  node,
  onChange,
  onClose,
  nodeRuns = [],
  allNodeRuns = [],
  edges = [],
  nodeLabels = {},
  apiBase = "/api",
  workflowId,
  onExecuteToHere,
  onCancelExecution,
  executionBusy = false,
  targetStatus,
  executionError = "",
  stale = false,
  onPinnedDataChange,
}: {
  node: WorkflowNode;
  onChange: (changes: ConfigChange[], defaults: Config) => Config;
  onClose: () => void;
  nodeRuns?: StepEntry[];
  allNodeRuns?: SourceRun[];
  edges?: Array<{
    id: string;
    source: string;
    target: string;
    sourceHandle?: string | null;
  }>;
  nodeLabels?: Record<string, string>;
  apiBase?: string;
  workflowId: string;
  onExecuteToHere?: () => Promise<void>;
  onCancelExecution?: () => void;
  executionBusy?: boolean;
  targetStatus?: string;
  executionError?: string;
  stale?: boolean;
  onPinnedDataChange?: (pinnedData: PinnedData | null) => void;
}) {
  const panels = useResizablePanels();
  const [tab, setTab] = useState<"Parameters" | "Settings">("Parameters");
  const flushConfigRef = useRef<() => Config | null>(() => null);
  const [outputHandle, setOutputHandle] = useState("main");
  const kind = node.type || "output";
  const definition = getNodeDefinition(kind);
  const title = definition?.name || "Node";
  const upstream = edges.filter((e) => e.target === node.id);
  const execution = useNodeConfigExecution({
    node,
    kind,
    upstreamCount: upstream.length,
    apiBase,
    executionBusy,
    onExecuteToHere,
    flushConfig: () => flushConfigRef.current(),
    onOutputHandleChange: setOutputHandle,
  });
  const {
    error, setError, stepRuns, selectedRun, setSelectedRun,
    hidePreviousOutput, setHidePreviousOutput, running, mockMode,
    setMockMode, mockText, setMockText, abort, executeToHere, executeStep,
  } = execution;
  const draft = useNodeConfigDraft({ node, onChange, onError: setError });
  const {
    config, setConfig, configRef, initialText, setInitialText, jsonMode, raw,
    setRaw, draftChanged, autoSave, update, toggleAdvanced,
  } = draft;
  flushConfigRef.current = () => autoSave.flush(true);
  const allRuns = [...stepRuns, ...nodeRuns].filter(
    (entry, index, entries) =>
      entries.findIndex((other) => other.id === entry.id) === index,
  );
  const currentRun =
    hidePreviousOutput || executionBusy
      ? undefined
      : allRuns.find((r) => r.id === selectedRun) ||
        nodeRuns.at(-1) ||
        (!targetStatus ? stepRuns.at(-1) : undefined);
  // Figma n8n-state uses presentation names; execution records keep their API statuses.
  const statusState = running || executionBusy || currentRun?.status === "running"
    ? "loading"
    : stale || (currentRun && draftChanged)
      ? "stale"
      : currentRun?.status === "success"
        ? "success"
        : currentRun?.status === "failed" || currentRun?.status === "error"
          ? "error"
          : "idle";
  const statusLabel = statusState === "loading" ? "loading"
    : statusState === "stale" ? "待重新測試"
      : statusState === "error" ? "error"
        : currentRun?.status || "尚未執行";
  // Browse every reachable ancestor, without changing execution inputs.
  const distances = new Map<string, number>([[node.id, 0]]);
  const queue = [node.id];
  for (const id of queue) {
    for (const edge of edges.filter(e => e.target === id)) {
      if (!distances.has(edge.source)) {
        distances.set(edge.source, distances.get(id)! + 1);
        queue.push(edge.source);
      }
    }
  }
  const ancestors = queue.slice(1);
  const [sourceId, setSourceId] = useState("");
  const [sourceRunId, setSourceRunId] = useState("");
  const sourceRuns = allNodeRuns.filter(r => r.nodeId === sourceId);
  const sourceRun = sourceRuns.find(r => r.id === sourceRunId) || sourceRuns.at(-1);
  const ports = Object.keys(sourceRun?.outputItemsByPort || {});
  const [sourcePort, setSourcePort] = useState("main");
  const activePort = ports.includes(sourcePort) ? sourcePort : ports[0] || "main";
  const directRun = allNodeRuns.filter(r => upstream.some(e => e.source === r.nodeId)).at(-1);
  const directEdge = upstream.find(e => e.source === directRun?.nodeId);
  const inputItems = sourceId
    ? sourceRun?.outputItemsByPort[activePort] ?? null
    : currentRun?.inputItems ?? directRun?.outputItemsByPort[directEdge?.sourceHandle || "main"] ?? null;
  const inputViewKey = JSON.stringify([sourceId, sourceRun?.id, activePort, currentRun?.id, directRun?.id]);
  const conditionMapping = useConditionFieldMapping(
    inputViewKey, inputItems,
    (kind === "filter" || kind === "if") &&
      !mockMode && !jsonMode && tab === "Parameters",
    {
      items: currentRun?.inputItems,
      sourceNodeRunId: currentRun?.sourceNodeRunId,
      nodeRuns: allNodeRuns,
    },
    sourceId ? { nodeId: sourceId, outputPort: activePort, label: nodeLabels[sourceId] } : undefined,
  );
  const outputPort = currentRun?.outputItemsByPort || {};
  const outputItems = currentRun
    ? Object.values(outputPort)
        .flat()
        .filter(
          (i): i is ViewerItem =>
            i !== null && typeof i === "object" && "json" in i,
        )
    : null;
  const showingOutput =
    kind === "if"
      ? ((outputPort[outputHandle === "false" ? "false" : "true"] ||
          []) as ViewerItem[])
      : kind === "filter"
        ? ((outputPort[outputHandle === "discarded" ? "discarded" : "main"] || []) as ViewerItem[])
      : kind === "output"
        ? ((outputPort.main || currentRun?.inputItems || []) as ViewerItem[])
        : outputItems;
  const saveClose = () => {
    if (running || executionBusy) return;
    if (
      !draftChanged ||
      autoSave.flush() ||
      window.confirm("設定尚未套用。要捨棄未套用的變更並返回畫布嗎？")
    )
      onClose();
  };
  return (
    <ConditionFieldMapping.Provider value={conditionMapping}>
    <div
      className="nce-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={`${title} 設定`}
    >
      <div className="nce-shell">
        <header className="nce-top">
          <button
            className="nce-back"
            disabled={running || executionBusy}
            onClick={saveClose}
          >
            <img src="/images/editor/node-settings-back.svg" width={24} height={24} alt="" />
            <span>返回畫布</span>
          </button>
          <div className="nce-title">
            <strong>{title}</strong>
            <span>
              {node.data.label} · {node.id.slice(0, 10)}
            </span>
          </div>
          <div className="nce-top-actions">
          <span className="ns-status" data-state={statusState} aria-live="polite">
            {statusLabel}
          </span>
          {running || executionBusy ? (
            <button
              className="nce-stop"
              onClick={() =>
                running ? abort.current?.abort() : onCancelExecution?.()
              }
            >
              <Square size={15} /> 取消執行
            </button>
          ) : (
            <button
              className="nce-execute"
              onClick={() =>
                void (kind === "manualTrigger" ||
                mockMode ||
                (kind === "httpRequest" && upstream.length === 0)
                  ? executeStep()
                  : executeToHere())
              }
            >
              測試到此節點
            </button>
          )}
          </div>
        </header>
        <div
          ref={panels.ref}
          className={`nce-columns nce-v31 ${kind === "manualTrigger" ? "nce-columns-trigger" : ""} ${panels.focus ? `nce-focus-${panels.focus}` : ""}`}
          style={kind !== "manualTrigger" ? { gridTemplateColumns: `minmax(0, ${panels.sizes[0]}fr) 5px minmax(0, ${100 - panels.sizes[0] - panels.sizes[1]}fr) 5px minmax(0, ${panels.sizes[1]}fr)` } : undefined}
        >
          {kind !== "manualTrigger" && <>
            <NodeConfigInputPanel
              workflowId={workflowId}
              nodeId={node.id}
              kind={kind}
              runs={allRuns}
              currentRun={currentRun}
              onSelectRun={(id) => { setSelectedRun(id); setSourceId(""); setHidePreviousOutput(false); }}
              ancestors={ancestors}
              distances={distances}
              nodeLabels={nodeLabels}
              sourceId={sourceId}
              onSelectSource={(id) => { setSourceId(id); setSourceRunId(""); setSourcePort("main"); }}
              sourceRuns={sourceRuns}
              sourceRun={sourceRun}
              onSelectSourceRun={setSourceRunId}
              ports={ports}
              activePort={activePort}
              onSelectPort={setSourcePort}
              edges={edges}
              inputItems={inputItems}
              mockMode={mockMode}
              onMockModeChange={setMockMode}
              mockText={mockText}
              onMockTextChange={setMockText}
              allowFieldMapping={!!conditionMapping}
              onHidePreviousOutputChange={setHidePreviousOutput}
              panels={panels}
            />
            <div className="nce-panel-divider" role="separator" aria-label="調整 INPUT 面板" aria-orientation="vertical" tabIndex={0} onPointerDown={(event) => panels.drag(0, event)} onDoubleClick={panels.reset} onKeyDown={(event) => { if (event.key === "ArrowLeft" || event.key === "ArrowRight") { event.preventDefault(); panels.adjust(0, event.key === "ArrowRight" ? 2 : -2); } }} />
          </>}
          <NodeConfigParametersPanel
            kind={kind}
            node={node}
            workflowId={workflowId}
            config={config}
            onConfigChange={(next, replace = false) => {
              if (replace) { setConfig(next); configRef.current = next; }
              else update(next);
            }}
            initialText={initialText}
            onInitialTextChange={setInitialText}
            tab={tab}
            onTabChange={setTab}
            jsonMode={jsonMode}
            raw={raw}
            onRawChange={setRaw}
            onToggleAdvanced={toggleAdvanced}
            error={autoSave.error}
            saveStatus={autoSave.status}
          />
          {kind !== "manualTrigger" && <div className="nce-panel-divider" role="separator" aria-label="調整 OUTPUT 面板" aria-orientation="vertical" tabIndex={0} onPointerDown={(event) => panels.drag(1, event)} onDoubleClick={panels.reset} onKeyDown={(event) => { if (event.key === "ArrowLeft" || event.key === "ArrowRight") { event.preventDefault(); panels.adjust(1, event.key === "ArrowLeft" ? 2 : -2); } }} />}
          <NodeConfigOutputPanel
            kind={kind}
            workflowId={workflowId}
            nodeId={node.id}
            runs={allRuns}
            currentRun={currentRun}
            onSelectRun={(id) => { setSelectedRun(id); setSourceId(""); setHidePreviousOutput(false); }}
            error={error}
            executionError={executionError}
            running={running}
            executionBusy={executionBusy}
            targetStatus={targetStatus}
            outputPort={outputPort}
            outputHandle={outputHandle}
            onSelectOutputHandle={setOutputHandle}
            items={showingOutput}
            pinnedData={node.data.pinnedData}
            canPin={Boolean(definition?.outputHandles.length)}
            onPinData={onPinnedDataChange}
            panels={panels}
          />
        </div>
      </div>
    </div>
    </ConditionFieldMapping.Provider>
  );
}
