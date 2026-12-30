import Checkbox from "../../../../components/ui/Checkbox";
import NodeDataViewer from "../NodeDataViewer";
import { portLabel } from "./upstreamData";
import { usePreferences } from "../../../preferences/preferences";
import { t } from "../../../preferences/translations";
import { validViewerItems } from "../data-viewer/dataViewerUtils";
import type { SourceRun, StepEntry } from "./nodeConfigTypes";
import { workflowStatus } from "../../../preferences/translations";

type Props = {
  currentItemOnly?: boolean;
  workflowId: string;
  nodeId: string;
  runs: StepEntry[];
  currentRun?: StepEntry;
  onSelectRun: (id: string) => void;
  ancestors: string[];
  distances: Map<string, number>;
  nodeLabels: Record<string, string>;
  sourceId: string;
  preview: boolean;
  onSelectSource: (id: string) => void;
  sourceRuns: SourceRun[];
  sourceRun?: SourceRun;
  onSelectSourceRun: (id: string) => void;
  ports: string[];
  activePort: string;
  onSelectPort: (port: string) => void;
  edges: Array<{ id: string; source: string; target: string; sourceHandle?: string | null }>;
  inputItems: unknown[] | null;
  inputStale: boolean;
  datasetKey: string;
  emptyText: string;
  sourceStaleIds?: ReadonlySet<string>;
  actualRunIsStep: boolean;
  mockMode: boolean;
  onMockModeChange: (enabled: boolean) => void;
  mockText: string;
  onMockTextChange: (text: string) => void;
  allowFieldMapping: boolean;
  readOnly: boolean;
  panels: { focus: "input" | "output" | null; setFocus: (focus: "input" | "output" | null) => void };
};

export default function NodeConfigInputPanel(props: Props) {
  const { language } = usePreferences();
  const {
    workflowId, nodeId, runs, currentRun, onSelectRun, ancestors,
    distances, nodeLabels, sourceId, onSelectSource, sourceRuns, sourceRun,
    onSelectSourceRun, ports, activePort, onSelectPort, edges, inputItems,
    inputStale, datasetKey, emptyText, sourceStaleIds, actualRunIsStep,
    mockMode, onMockModeChange, mockText, onMockTextChange, allowFieldMapping,
    readOnly, panels,
  } = props;
  const actualEdge = edges.find(edge => edge.id === currentRun?.sourceEdgeId);
  return (
    <aside className="nce-input">
      <div className="nce-column-head">
        {t(language, "executionInput")} <button type="button" className="nce-panel-action" onClick={() => panels.setFocus(panels.focus === "input" ? null : "input")}>{t(language, panels.focus === "input" ? "workflowRestore" : "workflowMaximize")}</button>
      </div>
      <div className="nce-input-selectors">
        {runs.length > 0 && <select className="nce-run-select nce-field-control" aria-label={language === "zh-TW" ? "節點執行紀錄" : "Node runs"} value={currentRun?.id || ""} onChange={(event) => onSelectRun(event.target.value)}>
          {!currentRun && <option value="">{t(language, "workflowNoRunSelected")}</option>}
          {currentRun && <option value="">{t(language, "workflowAutoSelectRun")}</option>}
          {runs.map((run, index) => <option key={run.id} value={run.id}>{t(language, "workflowRunNumber", { number: index + 1 })} · {workflowStatus(language, run.status)}{run.reused ? ` · ${t(language, "workflowCached")}` : ""} · {run.id.slice(0, 8)}</option>)}
        </select>}
        {(ancestors.length > 0 || sourceId) && <>
          <select className="nce-run-select nce-field-control" aria-label={t(language, "workflowUpstreamNode")} value={sourceId} onChange={(event) => onSelectSource(event.target.value)}>
            <option value="">{t(language, "workflowActualInput")}</option>
            {sourceId && !ancestors.includes(sourceId) && <option value={sourceId}>{t(language, "workflowUpstreamNoLonger")} · {nodeLabels[sourceId] || sourceId}</option>}
            {ancestors.map((id) => <option key={id} value={id}>{nodeLabels[id] || id} · {t(language, "workflowDistance", { distance: distances.get(id) ?? 0 })}{sourceStaleIds?.has(id) ? ` · ${t(language, "executionStale")}` : ""}</option>)}
          </select>
          {sourceId && sourceRuns.length > 0 && <select className="nce-run-select nce-field-control" aria-label={language === "zh-TW" ? "上游 Run" : "Upstream run"} value={sourceRun?.id || ""} onChange={(event) => onSelectSourceRun(event.target.value)}>
            {!sourceRun && <option value="">{t(language, "workflowChooseRun")}</option>}
            {sourceRuns.map((run, index) => <option key={run.id} value={run.id}>{t(language, "workflowRunNumber", { number: index + 1 })} / {sourceRuns.length} · {workflowStatus(language, run.status)} · {run.id.slice(0, 8)}{run.reused ? ` · ${t(language, "workflowCached")}` : ""}</option>)}
          </select>}
          {sourceId && ports.length > 0 && <select className="nce-run-select nce-field-control" aria-label={t(language, "workflowUpstreamOutputPort")} value={activePort} onChange={(event) => onSelectPort(event.target.value)}>{!activePort && <option value="">{t(language, "workflowChoosePort")}</option>}{ports.map((port) => <option key={port} value={port}>{portLabel(port, language)} ({sourceRun?.outputItemsByPort[port]?.length ?? 0})</option>)}</select>}
        </>}
      </div>
      {sourceId && <p className="nce-viewer-context">{t(language, props.preview ? "upstreamPreview" : "browseUpstream")}{sourceRun ? ` · ${sourceRun.id.slice(0, 8)}` : ""}{activePort ? ` · ${portLabel(activePort, language)}` : ""}</p>}
      {!sourceId && currentRun && <p className="nce-viewer-context" title={currentRun.sourceEdgeId || undefined}>{t(language, "workflowActualInput")} · {actualRunIsStep ? t(language, "workflowInputActualStep") : actualEdge ? `${nodeLabels[actualEdge.source] || actualEdge.source} · ${portLabel(actualEdge.sourceHandle || "main", language)}` : t(language, "workflowInputNodeRun")}{currentRun.sourceNodeRunId ? ` · ${currentRun.sourceNodeRunId.slice(0, 8)}` : ""}</p>}
      {inputStale && <p className="nce-viewer-stale" role="status">{t(language, "workflowStaleInput")}</p>}
      {mockMode ? <textarea className="ns-mock nce-field-control" readOnly={readOnly} spellCheck={false} aria-label={language === "zh-TW" ? "測試輸入 JSON" : "Test input JSON"} value={mockText} onChange={(event) => onMockTextChange(event.target.value)} /> : <NodeDataViewer
        key={datasetKey}
        preferenceKey={`${workflowId}:${nodeId}:input`}
        allowFieldMapping={allowFieldMapping}
        items={validViewerItems(inputItems) ? inputItems : null}
        emptyText={inputItems !== null && !validViewerItems(inputItems) ? t(language, "workflowInvalidInput") : emptyText}
      />}
<label className="ns-mock-toggle">
  <Checkbox
    disabled={readOnly}
    checked={mockMode}
    onChange={(event) => onMockModeChange(event.target.checked)}
  />
  {t(language, "workflowUseTestInput")}
</label>

<div className="nce-footnote">
  Expression：
  <code>
    {sourceId && !props.currentItemOnly
      ? activePort
        ? `{{$node[${JSON.stringify(sourceId)}].item(${JSON.stringify(activePort)}).json.field}}`
        : t(language, "chooseUpstreamRunAndPort")
      : "{{$json.field}}"}
  </code>
</div>
    </aside>
  );
}
