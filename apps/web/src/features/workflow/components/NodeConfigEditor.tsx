import { supportsParameterMapping } from "../nodes/shared/parameterMapping";
import { nodeExecutionKey } from "../../../../../../packages/shared/src/executionGraph.js";
import { actualInputIsStale, inputEmptyText, resolveUpstreamData, selectViewerRuns, upstreamDistances } from "./node-config/upstreamData";
import { useImperativeHandle, useRef, useState, type Ref } from "react";
import { Square } from "lucide-react";
import { validViewerItems } from "./data-viewer/dataViewerUtils";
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
import type { SourceRun, StepEntry, ViewerRunGroup } from "./node-config/nodeConfigTypes";
import { useNodeConfigExecution } from "./node-config/useNodeConfigExecution";
import { useNodeConfigDraft } from "./node-config/useNodeConfigDraft";

type Config = Record<string, unknown>;
export type ConfigChange = { key: string; expected: unknown; value: unknown };
export default function NodeConfigEditor({
  node,
  beforeLock, lockControl,
  readOnly = false,
  onChange,
  onClose,
  nodeRuns = [],
  allNodeRuns = [],
  viewerRunGroups = [],
  defaultViewerGroupId,
  staleNodeIds,
  edges = [],
  nodeLabels = {},
  workflowId,
  onExecuteToHere,
  onExecuteStep,
  executionAllowed = true,
  onCancelExecution,
  executionBusy = false,
  targetStatus,
  executionError = "",
  stale = false,
  onPinnedDataChange,
}: {
  node: WorkflowNode;
  readOnly?: boolean;
  lockControl?: React.ReactNode;
  beforeLock?: Ref<() => boolean>;
  onChange: (changes: ConfigChange[], defaults: Config) => Config;
  onClose: () => void;
  nodeRuns?: StepEntry[];
  allNodeRuns?: SourceRun[];
  viewerRunGroups?: ViewerRunGroup[];
  defaultViewerGroupId?: string;
  staleNodeIds?: ReadonlySet<string>;
  edges?: Array<{
    id: string;
    source: string;
    target: string;
    sourceHandle?: string | null;
  }>;
  nodeLabels?: Record<string, string>;
  workflowId: string;
  onExecuteToHere?: () => Promise<void>;
  onExecuteStep?: (nodeId: string, items: unknown[], signal: AbortSignal) => Promise<StepEntry | null>;
  executionAllowed?: boolean;
  onCancelExecution?: () => void;
  executionBusy?: boolean;
  targetStatus?: string;
  executionError?: string;
  stale?: boolean;
  onPinnedDataChange?: (pinnedData: PinnedData | null) => void;
}) {
  const composing = useRef(false);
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
    executionBusy,
    onExecuteToHere,
    onExecuteStep,
    executionAllowed,
    flushConfig: () => flushConfigRef.current(),
    onOutputHandleChange: setOutputHandle,
  });
  const {
    error, setError, stepRuns, selectedRun, setSelectedRun,
    hidePreviousOutput, setHidePreviousOutput, running, mockMode,
    setMockMode, mockText, setMockText, abort, executeToHere, executeStep,
  } = execution;
  const draft = useNodeConfigDraft({ node, readOnly, onChange, onError: setError });
  const {
    config, setConfig, configRef, initialText, setInitialText, jsonMode, raw,
    setRaw, draftChanged, autoSave, update, toggleAdvanced,
  } = draft;
  flushConfigRef.current = () => readOnly ? null : autoSave.flush(true);
  // Unlike step execution, locking must not apply defaults or discard invalid input.
  useImperativeHandle(beforeLock, () => () =>
    !composing.current && !readOnly && !running && !executionBusy && (!draftChanged || autoSave.flush() !== null));
  const [historyId, setHistoryId] = useState("");
  const { group: displayedGroup, groupRuns, runs: allRuns, currentRun } = selectViewerRuns({
    groups: viewerRunGroups, historyId, defaultGroupId: defaultViewerGroupId, allNodeRuns, nodeRuns, stepRuns, nodeId: node.id,
    selectedRunId: selectedRun, hide: hidePreviousOutput || executionBusy, targetStatus,
  });
  const historyGroup = historyId ? displayedGroup : undefined;
  const recordedEdges = displayedGroup?.snapshotEdges ?? edges;
  const groupStale = historyId ? historyGroup?.staleNodeIds : staleNodeIds;
  const standaloneStep = !!currentRun && stepRuns.some(r => r.id === currentRun.id);
  const currentStale = !!currentRun && (standaloneStep
    ? currentRun.stepConfigKey !== nodeExecutionKey({ ...node, data: { ...node.data, config } })
    : groupStale?.has(node.id) ?? stale);
  const { ancestors, distances } = upstreamDistances(node.id, edges);
  const [selectedSourceId, setSourceId] = useState("");
  const sourceId = selectedSourceId;
  // Figma n8n-state uses presentation names; execution records keep their API statuses.
  const statusState = running || executionBusy || currentRun?.status === "running"
    ? "loading"
    : currentStale || (currentRun && draftChanged)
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
  const [sourceRunId, setSourceRunId] = useState("");
  const [sourcePort, setSourcePort] = useState("");
  const resetSource = () => { setSourceId(""); setSourceRunId(""); setSourcePort(""); };
  const selectRun = (id: string) => { setSelectedRun(id); resetSource(); setOutputHandle(kind === "if" ? "true" : "main"); setHidePreviousOutput(false); };
  const sourceData = resolveUpstreamData({ sourceId, sourceRunId, sourcePort, runs: sourceId && !ancestors.includes(sourceId) ? [] : groupRuns, currentRun, edges: recordedEdges, nodeId: node.id });
  const { sourceRuns, sourceRun, ports, activePort, items: inputItems } = sourceData;
  const sourceStale = !!sourceId && !!sourceRun && !!groupStale?.has(sourceId);
  const actualStale = !standaloneStep && actualInputIsStale(currentRun, groupRuns, groupStale, edges, recordedEdges);
  const inputStale = sourceId ? sourceStale : actualStale;
  const inputViewKey = JSON.stringify([workflowId, node.id, historyId || defaultViewerGroupId, sourceId, sourceRun?.id, activePort, currentRun?.id]);
  const conditionMapping = useConditionFieldMapping(
    inputViewKey, inputItems,
    !readOnly && supportsParameterMapping(kind) && validViewerItems(inputItems) && !inputStale &&
      !mockMode && !jsonMode && tab === "Parameters",
    {
      items: actualStale ? undefined : currentRun?.inputItems,
      sourceNodeRunId: standaloneStep ? undefined : currentRun?.sourceNodeRunId,
      runId: currentRun?.runId,
      workflowId,
      nodeRuns: standaloneStep ? [] : groupRuns.filter(r => r.status === "success" && !groupStale?.has(r.nodeId)),
    },
    sourceId && activePort ? { nodeId: sourceId, outputPort: activePort, label: nodeLabels[sourceId], directInput: edges.some(edge => edge.source === sourceId && edge.target === node.id && (edge.sourceHandle || "main") === activePort) } : undefined,
  );
  const outputPort = currentRun?.outputItemsByPort || {};
  const effectiveOutputHandle = kind === "if" ? outputHandle === "false" ? "false" : "true"
    : kind === "filter" ? outputHandle === "discarded" ? "discarded" : "main" : "main";
  const outputItems = currentRun ? outputPort[effectiveOutputHandle] ?? (kind === "output" ? currentRun.inputItems : null) : null;
  const showingOutput = validViewerItems(outputItems) ? outputItems : null;
  const beginExecution = () => { setHistoryId(""); resetSource(); return kind === "manualTrigger" || mockMode || (kind === "httpRequest" && upstream.length === 0) ? executeStep() : executeToHere(); };
  const saveClose = () => {
    if (running || executionBusy) return;
    if (
      !draftChanged ||
      (!readOnly && autoSave.flush()) ||
      window.confirm("設定尚未套用。要捨棄未套用的變更並返回畫布嗎？")
    )
      onClose();
  };
  return (
    <ConditionFieldMapping.Provider value={conditionMapping}>
    <div
      className="nce-overlay"
      onCompositionStartCapture={() => { composing.current = true; }}
      onCompositionEndCapture={() => { composing.current = false; }}
      role="dialog"
      aria-modal="true"
      aria-label={`${title} 設定`}
    >
      {lockControl}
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
            <strong>{title}{readOnly && "（唯讀）"}</strong>
            <span>
              {node.data.label} · {node.id.slice(0, 10)}
            </span>
            {currentRun?.snapshotVersion && <span>Workflow R{currentRun.snapshotVersion.workflowRevision}</span>}
          </div>
            {(viewerRunGroups.length > 0 || historyId) && <select className="nce-run-select nce-workflow-run-select" aria-label="Workflow 執行批次" value={historyId} onChange={event => { setHistoryId(event.target.value); selectRun(""); }}>
              <option value="">最近相關執行{defaultViewerGroupId ? ` · ${defaultViewerGroupId.slice(0, 8)}` : ""}</option>
              {historyId && !historyGroup && <option value={historyId}>紀錄已失效 · {historyId.slice(0, 8)}</option>}
              {viewerRunGroups.map(group => <option key={group.id} value={group.id}>{group.id.slice(0, 8)} · {group.status}{group.finishedAt ? ` · ${new Date(group.finishedAt).toLocaleTimeString()}` : ""}{group.targetNodeId ? " · 部分執行" : " · Workflow"}{group.snapshotVersion ? ` · R${group.snapshotVersion.workflowRevision}` : ""}</option>)}
            </select>}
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
              disabled={!executionAllowed}
              onClick={() => void beginExecution()}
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
              runs={allRuns}
              currentRun={currentRun}
              onSelectRun={selectRun}
              ancestors={ancestors}
              distances={distances}
              nodeLabels={nodeLabels}
              sourceId={sourceId}
              onSelectSource={(id) => { setSourceId(id); setSourceRunId(""); setSourcePort(""); }}
              sourceRuns={sourceRuns}
              sourceRun={sourceRun}
              onSelectSourceRun={(id) => { setSourceRunId(id); setSourcePort(""); }}
              ports={ports}
              activePort={activePort}
              onSelectPort={setSourcePort}
              edges={recordedEdges}
              inputItems={inputItems}
              datasetKey={inputViewKey}
              inputStale={inputStale}
              sourceStaleIds={groupStale}
              actualRunIsStep={standaloneStep}
              emptyText={sourceId && !ancestors.includes(sourceId) ? "此節點已不是目前白板的上游節點。請重新選擇。" : inputEmptyText(sourceId, sourceData)}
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
            readOnly={readOnly}
            kind={kind}
            node={node}
            workflowId={workflowId}
            config={config}
            onConfigChange={(next, replace = false) => {
              if (readOnly) return;
              if (replace) { setConfig(next); configRef.current = next; }
              else update(next);
            }}
            initialText={initialText}
            onInitialTextChange={value => { if (!readOnly) setInitialText(value); }}
            tab={tab}
            onTabChange={setTab}
            jsonMode={jsonMode}
            raw={raw}
            onRawChange={value => { if (!readOnly) setRaw(value); }}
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
            onSelectRun={selectRun}
            error={error}
            executionError={historyId ? "" : executionError}
            running={running}
            executionBusy={executionBusy}
            targetStatus={historyId ? (historyGroup?.targetNodeId && historyGroup.targetNodeId !== node.id && !currentRun ? undefined : historyGroup?.status) : targetStatus}
            outputPort={outputPort}
            outputHandle={effectiveOutputHandle}
            stale={currentStale || !!(currentRun && draftChanged)}
            datasetKey={JSON.stringify([workflowId, node.id, historyId || defaultViewerGroupId, currentRun?.id, effectiveOutputHandle])}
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
