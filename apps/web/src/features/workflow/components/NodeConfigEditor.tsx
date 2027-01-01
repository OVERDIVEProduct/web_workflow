import { supportsParameterMapping } from "../nodes/shared/parameterMapping";
import { useDemoInputs } from "../demo/DemoPrivateFields";
import DiscordPreview from "../nodes/discord/DiscordPreview";
import type { DiscordSelection } from "../nodes/discord/DiscordConnection";
import { validDiscordAudience, type DiscordConfig } from "../../../../../../packages/shared/src/discordMessage.js";
import { nodeExecutionKey } from "../../../../../../packages/shared/src/executionGraph.js";
import {
  actualInputIsStale,
  directPreview,
  inputEmptyText,
  resolveUpstreamData,
  selectViewerRuns,
  upstreamDistances,
} from "./node-config/upstreamData";
import { defaultPort, nodeResult } from "./executionResults";
import { usePreferences } from "../../preferences/preferences";
import { t, workflowStatus } from "../../preferences/translations";
import { useImperativeHandle, useRef, useState, type Ref } from "react";
import { Square } from "lucide-react";
import { validViewerItems } from "./data-viewer/dataViewerUtils";
import {
  ConditionFieldMapping,
  useConditionFieldMapping,
} from "../nodes/shared/conditionFieldMapping";
import { isAutomaticTrigger, type WorkflowNode } from "../types/workflow";
import type { PinnedData } from "../../../../../../packages/shared/src/pinnedData.js";
import { getNodeDefinition, getNodeDisplayLabel, getNodeTypeLabel } from "../nodes/registry";
import "./nodeConfigEditor.css";
import "./nodeInputStates.css";
import { useResizablePanels } from "./data-viewer/useResizablePanels";
import NodeConfigInputPanel from "./node-config/NodeConfigInputPanel";
import NodeConfigOutputPanel from "./node-config/NodeConfigOutputPanel";
import NodeConfigParametersPanel from "./node-config/NodeConfigParametersPanel";
import type {
  SourceRun,
  StepEntry,
  ViewerRunGroup,
} from "./node-config/nodeConfigTypes";
import { useNodeConfigExecution } from "./node-config/useNodeConfigExecution";
import { useNodeConfigDraft } from "./node-config/useNodeConfigDraft";

type Config = Record<string, unknown>;
export type ConfigChange = { key: string; expected: unknown; value: unknown };
export default function NodeConfigEditor({
  node,
  beforeLock,
  readOnly = false,
  onChange,
  onNodeLabelChange,
  onClose,
  nodeRuns = [],
  allNodeRuns = [],
  previewStep,
  onPreviewStep,
  viewerRunGroups = [],
  defaultViewerGroupId,
  staleNodeIds,
  edges = [],
  nodeLabels = {},
  workflowId,
  discordBoardId,
  apiBase = "/api",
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
  beforeLock?: Ref<() => boolean>;
  onChange: (changes: ConfigChange[], defaults: Config) => Config;
  onNodeLabelChange: (label: string) => void;
  onClose: () => void;
  nodeRuns?: StepEntry[];
  allNodeRuns?: SourceRun[];
  previewStep?: SourceRun;
  onPreviewStep?: (entry?: SourceRun) => void;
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
  discordBoardId?: string;
  apiBase?: string;
  onExecuteToHere?: () => Promise<boolean | void>;
  onExecuteStep?: (
    nodeId: string,
    items: unknown[],
    signal: AbortSignal,
  ) => Promise<StepEntry | null>;
  executionAllowed?: boolean;
  onCancelExecution?: () => void;
  executionBusy?: boolean;
  targetStatus?: string;
  executionError?: string;
  stale?: boolean;
  onPinnedDataChange?: (pinnedData: PinnedData | null) => void;
}) {
  const { language } = usePreferences();
  const demo = useDemoInputs();
  const composing = useRef(false);
  const panels = useResizablePanels();
  const [tab, setTab] = useState<"Parameters" | "Settings">("Parameters");
  const flushConfigRef = useRef<() => Config | null>(() => null);
  const [outputHandle, setOutputHandle] = useState("");
  const [discordConnection, setDiscordConnection] = useState<DiscordSelection>();
  const kind = node.type || "output";
  const definition = getNodeDefinition(kind);
  const title = getNodeTypeLabel(kind, language);
  const upstream = edges.filter((e) => e.target === node.id);
  const execution = useNodeConfigExecution({
    node,
    kind,
    upstreamCount: upstream.length,
    executionBusy,
    onExecuteToHere,
    onExecuteStep,
    executionAllowed: executionAllowed && !readOnly,
    flushConfig: () => flushConfigRef.current(),
    onPreviewStep,
  });
  const {
    error,
    setError,
    stepRuns,
    selectedRun,
    setSelectedRun,
    hidePreviousOutput,
    setHidePreviousOutput,
    running,
    mockMode,
    setMockMode,
    mockText,
    setMockText,
    abort,
    executeToHere,
    executeStep,
  } = execution;
  const draft = useNodeConfigDraft({
    node,
    readOnly,
    onChange,
    onError: setError,
  });
  const {
    config,
    setConfig,
    configRef,
    initialText,
    setInitialText,
    jsonMode,
    raw,
    setRaw,
    draftChanged,
    autoSave,
    update,
    toggleAdvanced,
  } = draft;
  const discordTarget = kind === "discord" && discordBoardId && !readOnly && discordConnection?.id === config.connectionId
    ? discordConnection : undefined;
  const memberIds = Array.isArray(config.memberIds) ? config.memberIds : [];
  const mentions = discordTarget ? memberIds.map(id => discordTarget.members.find(member => member.id === id)?.name)
    .filter((name): name is string => !!name) : [];
  flushConfigRef.current = () => readOnly ? null : autoSave.flush(true);
  // Unlike step execution, locking must not apply defaults or discard invalid input.
  useImperativeHandle(
    beforeLock,
    () => () =>
      !composing.current &&
      !readOnly &&
      !running &&
      !executionBusy &&
      (!draftChanged || autoSave.flush() !== null),
  );
  const [historyId, setHistoryId] = useState("");
  const {
    group: displayedGroup,
    groupRuns,
    runs: allRuns,
    currentRun,
  } = selectViewerRuns({
    groups: viewerRunGroups,
    historyId,
    defaultGroupId: defaultViewerGroupId,
    allNodeRuns,
    nodeRuns,
    stepRuns,
    nodeId: node.id,
    selectedRunId: selectedRun,
    hide: !historyId && (hidePreviousOutput || executionBusy),
    targetStatus,
  });
  const historyGroup = historyId ? displayedGroup : undefined;
  const partialTarget = displayedGroup?.targetNodeId;
  const outsideScope =
    partialTarget &&
    partialTarget !== node.id &&
    !currentRun &&
    !upstreamDistances(
      partialTarget,
      displayedGroup.snapshotEdges ?? edges,
    ).distances.has(node.id);
  const runStatus =
    historyId && !historyGroup
      ? "expired"
      : outsideScope
        ? "partial"
        : (displayedGroup?.status ?? targetStatus);
  const recordedEdges = displayedGroup?.snapshotEdges ?? edges;
  const groupStale = historyId ? historyGroup?.staleNodeIds : staleNodeIds;
  const standaloneStep =
    !!currentRun && stepRuns.some((r) => r.id === currentRun.id);
  const currentStale =
    !!currentRun &&
    (standaloneStep
      ? currentRun.stepConfigKey !==
        nodeExecutionKey({ ...node, data: { ...node.data, config } })
      : (groupStale?.has(node.id) ?? stale));
  const { ancestors, distances } = upstreamDistances(node.id, edges);
  const [selectedSourceId, setSourceId] = useState<string>();
  const previewAllowed =
    !currentRun &&
    !selectedRun &&
    selectedSourceId === undefined &&
    !hidePreviousOutput &&
    !executionBusy &&
    !mockMode &&
    !error &&
    !running;
  const sourceEntries =
    !historyId && !displayedGroup && !currentRun && previewStep
      ? [previewStep]
      : groupRuns;
  const preview = previewAllowed
    ? directPreview(
        node.id,
        edges,
        sourceEntries,
        groupStale,
        displayedGroup?.snapshotEdges,
      )
    : undefined;
  const sourceId = selectedSourceId ?? preview?.sourceId ?? "";
  // Figma n8n-state uses presentation names; execution records keep their API statuses.
  const statusState =
    running || (!historyId && executionBusy) || currentRun?.status === "running"
      ? "loading"
      : currentStale || (currentRun && draftChanged)
        ? "stale"
        : currentRun?.status === "success"
          ? "success"
          : error ||
              currentRun?.status === "failed" ||
              currentRun?.status === "error"
            ? "error"
            : "idle";
  const statusLabel =
    statusState === "loading"
      ? t(language, "workflowNodeRunning")
      : statusState === "stale"
        ? t(language, "workflowNeedsRetest")
        : statusState === "error"
          ? t(language, "workflowFailed")
          : currentRun?.status || t(language, "workflowNotExecuted");
  const [sourceRunId, setSourceRunId] = useState("");
  const [sourcePort, setSourcePort] = useState("");
  const resetSource = () => {
    setSourceId(undefined);
    setSourceRunId("");
    setSourcePort("");
  };
  const selectRun = (id: string) => {
    setSelectedRun(id);
    setError("");
    setMockMode(false);
    resetSource();
    setOutputHandle("");
    setHidePreviousOutput(false);
  };
  const sourceData = resolveUpstreamData({
    sourceId,
    sourceRunId: sourceRunId || preview?.sourceRunId || "",
    sourcePort: sourcePort || preview?.port || "",
    runs: sourceId && !ancestors.includes(sourceId) ? [] : sourceEntries,
    currentRun,
    edges: recordedEdges,
    nodeId: node.id,
  });
  const {
    sourceRuns,
    sourceRun,
    ports,
    activePort,
    items: inputItems,
  } = sourceData;
  const sourceStale = !!sourceId && !!sourceRun && !!groupStale?.has(sourceId);
  const actualStale =
    !standaloneStep &&
    actualInputIsStale(currentRun, groupRuns, groupStale, edges, recordedEdges);
  const inputStale = sourceId ? sourceStale : actualStale;
const direct = edges.some(
  edge =>
    edge.source === sourceId &&
    edge.target === node.id &&
    (edge.sourceHandle || "main") === activePort
);

const inputViewKey = JSON.stringify([
  workflowId,
  node.id,
  historyId || defaultViewerGroupId,
  sourceId,
  sourceRun?.id,
  activePort,
  currentRun?.id,
]);
  const conditionMapping = useConditionFieldMapping(
    inputViewKey,
    inputItems,
    !readOnly &&
      supportsParameterMapping(kind) &&
      validViewerItems(inputItems) &&
      !inputStale &&
      !mockMode &&
      !jsonMode &&
      tab === "Parameters",
    {
      items: actualStale ? undefined : currentRun?.inputItems,
      sourceNodeRunId: standaloneStep ? undefined : currentRun?.sourceNodeRunId,
      runId: currentRun?.runId,
      workflowId,
      nodeRuns: standaloneStep
        ? []
        : groupRuns.filter(
            (r) => r.status === "success" && !groupStale?.has(r.nodeId),
          ),
    },
    sourceId && activePort
      ? {
          nodeId: sourceId,
          outputPort: activePort,
          label: nodeLabels[sourceId],
          directInput: direct,
        }
      : undefined,
  );
  const outputPort = currentRun?.outputItemsByPort || {};
  const effectiveOutputHandle = outputHandle || defaultPort(kind, currentRun);
  const showingOutput = nodeResult(kind, currentRun, effectiveOutputHandle);
  const beginExecution = () => {
    setHistoryId("");
    resetSource();
    setSelectedRun("");
    setOutputHandle("");
    setError("");
    return definition?.isTrigger || mockMode || ((kind === "httpRequest" || kind === "discord") && upstream.length === 0) ? executeStep() : executeToHere();
  };
  const saveClose = () => {
    if (running || executionBusy) return;
    if (
      !draftChanged ||
      (!readOnly && autoSave.flush()) ||
      window.confirm(t(language, "workflowDiscardUnapplied"))
    )
      onClose();
  };
  return (
    <ConditionFieldMapping.Provider value={conditionMapping}>
      <div
        className="nce-overlay"
        onCompositionStartCapture={() => {
          composing.current = true;
        }}
        onCompositionEndCapture={() => {
          composing.current = false;
        }}
        role="dialog"
        aria-modal="true"
        aria-label={
          language === "zh-TW" ? `${title} 設定` : `${title} settings`
        }
      >
        <div className="nce-shell">
          <header className="nce-top">
            <button
              className="nce-back"
              disabled={running || executionBusy}
              onClick={saveClose}
            >
              <img
                src="/images/editor/node-settings-back.svg"
                width={24}
                height={24}
                alt=""
              />
              <span>{t(language, "backToCanvas")}</span>
            </button>
            <div className="nce-title">
              <strong>
                {title}
                {readOnly && t(language, "readOnlyLabel")}
              </strong>
              <span>
                {typeof node.data.label === "string" && !node.data.label.trim() ? getNodeTypeLabel(kind, language) : getNodeDisplayLabel(kind, node.data.label, language)} ·{" "}
                {node.id.slice(0, 10)}
              </span>
              {currentRun?.snapshotVersion && (
                <span>
                  Workflow R{currentRun.snapshotVersion.workflowRevision}
                </span>
              )}
            </div>

            {(viewerRunGroups.length > 0 || historyId) && (
              <select
                className="nce-run-select nce-workflow-run-select"
                aria-label={t(language, "workflowRuns")}
                value={historyId}
                onChange={(event) => {
                  setHistoryId(event.target.value);
                  selectRun("");
                }}
              >
                <option value="">
                  {t(language, "workflowRecentRuns")}
                  {defaultViewerGroupId
                    ? ` · ${defaultViewerGroupId.slice(0, 8)}`
                    : ""}
                </option>
                {historyId && !historyGroup && (
                  <option value={historyId}>
                    {t(language, "workflowRunUnavailable")} ·{" "}
                    {historyId.slice(0, 8)}
                  </option>
                )}
                {viewerRunGroups.map((group) => (
                  <option key={group.id} value={group.id}>
                    {group.id.slice(0, 8)} · {workflowStatus(language, group.status)}
                    {group.finishedAt
                      ? ` · ${new Date(group.finishedAt).toLocaleTimeString()}`
                      : ""}
                    {group.targetNodeId ? ` · ${t(language, "executionPartial")}` : " · Workflow"}
                    {group.snapshotVersion
                      ? ` · R${group.snapshotVersion.workflowRevision}`
                      : ""}
                  </option>
                ))}
              </select>
            )}

            <div className="nce-top-actions">
              <span
                className="ns-status"
                data-state={statusState}
                aria-live="polite"
              >
                {statusLabel}
              </span>

              {running || executionBusy ? (
                <button
                  className="nce-stop"
                  onClick={() =>
                    running ? abort.current?.abort() : onCancelExecution?.()
                  }
                >
                  <Square size={15} /> {t(language, "cancelNodeRun")}
                </button>
              ) : (
                <button
                  className="nce-execute"
                  disabled={
                    !executionAllowed ||
                    readOnly ||
                    (kind === "discord" && !demo &&
                      (!discordTarget ||
                        !validDiscordAudience(config) ||
                        mentions.length !== memberIds.length))
                  }
                  onClick={() => void beginExecution()}
                >
                  {t(
                    language,
                    kind === "discord" ? "discordTestSend" : "testThisNode",
                  )}
                </button>
              )}
            </div>
          </header>

          <div
            ref={panels.ref}
            className={`nce-columns nce-v31 ${
              definition?.isTrigger ? "nce-columns-trigger" : ""
            } ${panels.focus ? `nce-focus-${panels.focus}` : ""}`}
            style={
              !definition?.isTrigger
                ? {
                    gridTemplateColumns: `minmax(0, ${panels.sizes[0]}fr) 5px minmax(0, ${
                      100 - panels.sizes[0] - panels.sizes[1]
                    }fr) 5px minmax(0, ${panels.sizes[1]}fr)`,
                  }
                : undefined
            }
          >
            {!definition?.isTrigger && (
              <>
                <NodeConfigInputPanel
                  currentItemOnly={kind === "discord"}
                  workflowId={workflowId}
                  nodeId={node.id}
                  runs={allRuns}
                  currentRun={currentRun}
                  onSelectRun={selectRun}
                  ancestors={ancestors}
                  distances={distances}
                  nodeLabels={nodeLabels}
                  sourceId={sourceId}
                  preview={!!preview && selectedSourceId === undefined}
                  onSelectSource={(id) => {
                    setSourceId(id);
                    setSourceRunId("");
                    setSourcePort("");
                  }}
                  sourceRuns={sourceRuns}
                  sourceRun={sourceRun}
                  onSelectSourceRun={(id) => {
                    setSourceRunId(id);
                    setSourcePort("");
                  }}
                  ports={ports}
                  activePort={activePort}
                  onSelectPort={setSourcePort}
                  edges={recordedEdges}
                  inputItems={inputItems}
                  inputStale={inputStale}
                  datasetKey={inputViewKey}
                  emptyText={inputEmptyText(sourceId, sourceData, language)}
                  sourceStaleIds={groupStale}
                  actualRunIsStep={standaloneStep}
                  mockMode={mockMode}
                  onMockModeChange={setMockMode}
                  mockText={mockText}
                  onMockTextChange={setMockText}
                  allowFieldMapping={!readOnly && supportsParameterMapping(kind) && !inputStale}
                  readOnly={readOnly}
                  panels={panels}
                />

                <div
                  className="nce-panel-divider"
                  role="separator"
                  aria-label={t(language, "workflowResizeInputPanel")}
                  aria-orientation="vertical"
                  tabIndex={0}
                  onPointerDown={(event) => panels.drag(0, event)}
                  onDoubleClick={panels.reset}
                  onKeyDown={(event) => {
                    if (
                      event.key === "ArrowLeft" ||
                      event.key === "ArrowRight"
                    ) {
                      event.preventDefault();
                      panels.adjust(0, event.key === "ArrowRight" ? 2 : -2);
                    }
                  }}
                />
              </>
            )}

            <NodeConfigParametersPanel
              apiBase={apiBase}
              discordBoardId={discordBoardId}
              onDiscordConnection={setDiscordConnection}
              readOnly={readOnly}
              kind={kind}
              node={node}
              onNodeLabelChange={onNodeLabelChange}
              workflowId={workflowId}
              config={config}
              onConfigChange={(next, replace = false) => {
                if (readOnly) return;
                if (replace) {
                  setConfig(next);
                  configRef.current = next;
                } else update(next);
              }}
              initialText={initialText}
              onInitialTextChange={(value) => {
                if (!readOnly) setInitialText(value);
              }}
              tab={tab}
              onTabChange={setTab}
              jsonMode={jsonMode}
              raw={raw}
              onRawChange={(value) => {
                if (!readOnly) setRaw(value);
              }}
              onToggleAdvanced={toggleAdvanced}
              error={autoSave.error}
              saveStatus={autoSave.status}
            />

            {!definition?.isTrigger && (
              <div
                className="nce-panel-divider"
                role="separator"
                aria-label={t(language, "workflowResizeOutputPanel")}
                aria-orientation="vertical"
                tabIndex={0}
                onPointerDown={(event) => panels.drag(1, event)}
                onDoubleClick={panels.reset}
                onKeyDown={(event) => {
                  if (
                    event.key === "ArrowLeft" ||
                    event.key === "ArrowRight"
                  ) {
                    event.preventDefault();
                    panels.adjust(1, event.key === "ArrowLeft" ? 2 : -2);
                  }
                }}
              />
            )}

            <NodeConfigOutputPanel
              preview={
                kind === "discord" && (
                  <DiscordPreview
                    mentions={mentions}
                    config={config as DiscordConfig}
                    input={
                      upstream.length === 0
                        ? [{ json: {} }]
                        : inputStale
                          ? null
                          : inputItems
                    }
                    mockText={mockMode ? mockText : undefined}
                    direct={!sourceId || direct}
                  />
                )
              }
              kind={kind}
              workflowId={workflowId}
              nodeId={node.id}
              runs={allRuns}
              currentRun={currentRun}
              onSelectRun={selectRun}
              error={error}
              executionError={historyId || standaloneStep ? "" : executionError}
              running={running}
              executionBusy={executionBusy}
              targetStatus={runStatus}
              outputPort={outputPort}
              outputHandle={effectiveOutputHandle}
              stale={currentStale || !!(currentRun && draftChanged)}
              datasetKey={JSON.stringify([
                workflowId,
                node.id,
                historyId || defaultViewerGroupId,
                currentRun?.id,
                effectiveOutputHandle,
              ])}
              onSelectOutputHandle={setOutputHandle}
              items={showingOutput}
              pinnedData={
                isAutomaticTrigger(kind) || kind === "discord"
                  ? undefined
                  : node.data.pinnedData
              }
              canPin={
                !isAutomaticTrigger(kind) &&
                kind !== "discord" &&
                Boolean(definition?.outputHandles.length)
              }
              onPinData={readOnly ? undefined : onPinnedDataChange}
              panels={panels}
            />
          </div>
        </div>
      </div>
    </ConditionFieldMapping.Provider>
  );
}
