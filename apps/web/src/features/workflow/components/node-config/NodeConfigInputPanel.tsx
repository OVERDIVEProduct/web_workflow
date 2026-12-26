import Checkbox from "../../../../components/ui/Checkbox";
import NodeDataViewer from "../NodeDataViewer";
import { portLabel } from "./upstreamData";
import { usePreferences } from "../../../preferences/preferences";
import { t } from "../../../preferences/translations";
import { validViewerItems } from "../data-viewer/dataViewerUtils";
import type { SourceRun, StepEntry } from "./nodeConfigTypes";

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
        INPUT <button type="button" className="nce-panel-action" onClick={() => panels.setFocus(panels.focus === "input" ? null : "input")}>{panels.focus === "input" ? "恢復" : "最大化"}</button>
      </div>
      <div className="nce-input-selectors">
        {runs.length > 0 && <select className="nce-run-select nce-field-control" aria-label="節點執行紀錄" value={currentRun?.id || ""} onChange={(event) => onSelectRun(event.target.value)}>
          {!currentRun && <option value="">尚無選定 Run</option>}
          {currentRun && <option value="">自動選擇目前 Run</option>}
          {runs.map((run, index) => <option key={run.id} value={run.id}>第 {index + 1} 次 · {run.status}{run.reused ? " · 快取" : ""} · {run.id.slice(0, 8)}</option>)}
        </select>}
        {(ancestors.length > 0 || sourceId) && <>
          <select className="nce-run-select nce-field-control" aria-label="上游節點" value={sourceId} onChange={(event) => onSelectSource(event.target.value)}>
            <option value="">實際 INPUT（依執行批次）</option>
            {sourceId && !ancestors.includes(sourceId) && <option value={sourceId}>已非上游 · {nodeLabels[sourceId] || sourceId}</option>}
            {ancestors.map((id) => <option key={id} value={id}>{nodeLabels[id] || id} · 距離 {distances.get(id)}{sourceStaleIds?.has(id) ? " · Stale" : ""}</option>)}
          </select>
          {sourceId && sourceRuns.length > 0 && <select className="nce-run-select nce-field-control" aria-label="上游 Run" value={sourceRun?.id || ""} onChange={(event) => onSelectSourceRun(event.target.value)}>
            {!sourceRun && <option value="">請選擇 Run</option>}
            {sourceRuns.map((run, index) => <option key={run.id} value={run.id}>Run {index + 1}/{sourceRuns.length} · {run.status} · {run.id.slice(0, 8)}{run.reused ? " · 快取" : ""}</option>)}
          </select>}
          {sourceId && ports.length > 0 && <select className="nce-run-select nce-field-control" aria-label="上游輸出端口" value={activePort} onChange={(event) => onSelectPort(event.target.value)}>{!activePort && <option value="">請選擇端口</option>}{ports.map((port) => <option key={port} value={port}>{portLabel(port)} ({sourceRun?.outputItemsByPort[port]?.length ?? 0})</option>)}</select>}
        </>}
      </div>
      {sourceId && <p className="nce-viewer-context">{t(language, props.preview ? "upstreamPreview" : "browseUpstream")}{sourceRun ? ` · ${sourceRun.id.slice(0, 8)}` : ""}{activePort ? ` · ${portLabel(activePort)}` : ""}</p>}
      {!sourceId && currentRun && <p className="nce-viewer-context" title={currentRun.sourceEdgeId || undefined}>實際 INPUT · {actualRunIsStep ? "獨立 Step" : actualEdge ? `${nodeLabels[actualEdge.source] || actualEdge.source} · ${portLabel(actualEdge.sourceHandle || "main")}` : "此 Node Run 的輸入"}{currentRun.sourceNodeRunId ? ` · ${currentRun.sourceNodeRunId.slice(0, 8)}` : ""}</p>}
      {inputStale && <p className="nce-viewer-stale" role="status">Stale：歷史資料仍可檢視／複製，但上游或連線已變更，請重新執行後再映射。</p>}
      {mockMode ? <textarea className="ns-mock nce-field-control" readOnly={readOnly} spellCheck={false} aria-label="測試輸入 JSON" value={mockText} onChange={(event) => onMockTextChange(event.target.value)} /> : <NodeDataViewer
        key={datasetKey}
        preferenceKey={`${workflowId}:${nodeId}:input`}
        allowFieldMapping={allowFieldMapping}
        items={validViewerItems(inputItems) ? inputItems : null}
        emptyText={inputItems !== null && !validViewerItems(inputItems) ? "資料格式無效，無法顯示此 INPUT。" : emptyText}
      />}
      <label className="ns-mock-toggle"><Checkbox disabled={readOnly} checked={mockMode} onChange={(event) => onMockModeChange(event.target.checked)} /> 使用測試輸入（不取代真實上游資料）</label>
      <div className="nce-footnote">Expression：<code>{sourceId && !props.currentItemOnly ? activePort ? `{{$node[${JSON.stringify(sourceId)}].item(${JSON.stringify(activePort)}).json.field}}` : "先選擇上游 Run 與端口" : "{{$json.field}}"}</code></div>
    </aside>
  );
}
