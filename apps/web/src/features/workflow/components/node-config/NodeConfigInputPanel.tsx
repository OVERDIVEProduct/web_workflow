import Checkbox from "../../../../components/ui/Checkbox";
import NodeDataViewer, { type ViewerItem } from "../NodeDataViewer";
import type { SourceRun, StepEntry } from "./nodeConfigTypes";

type Props = {
  workflowId: string;
  nodeId: string;
  kind: string;
  runs: StepEntry[];
  currentRun?: StepEntry;
  onSelectRun: (id: string) => void;
  ancestors: string[];
  distances: Map<string, number>;
  nodeLabels: Record<string, string>;
  sourceId: string;
  onSelectSource: (id: string) => void;
  sourceRuns: SourceRun[];
  sourceRun?: SourceRun;
  onSelectSourceRun: (id: string) => void;
  ports: string[];
  activePort: string;
  onSelectPort: (port: string) => void;
  edges: Array<{ id: string; source: string; target: string; sourceHandle?: string | null }>;
  inputItems: unknown[] | null;
  mockMode: boolean;
  onMockModeChange: (enabled: boolean) => void;
  mockText: string;
  onMockTextChange: (text: string) => void;
  allowFieldMapping: boolean;
  onHidePreviousOutputChange: (hide: boolean) => void;
  panels: { focus: "input" | "output" | null; setFocus: (focus: "input" | "output" | null) => void };
};

const validItems = (items: unknown): items is ViewerItem[] =>
  Array.isArray(items) && items.every((item) =>
    item && typeof item === "object" && "json" in item && item.json &&
    typeof item.json === "object" && !Array.isArray(item.json),
  );

export default function NodeConfigInputPanel(props: Props) {
  const {
    workflowId, nodeId, kind, runs, currentRun, onSelectRun, ancestors,
    distances, nodeLabels, sourceId, onSelectSource, sourceRuns, sourceRun,
    onSelectSourceRun, ports, activePort, onSelectPort, edges, inputItems,
    mockMode, onMockModeChange, mockText, onMockTextChange, allowFieldMapping,
    onHidePreviousOutputChange, panels,
  } = props;
  return (
    <aside className="nce-input">
      <div className="nce-column-head">
        INPUT <button type="button" className="nce-panel-action" onClick={() => panels.setFocus(panels.focus === "input" ? null : "input")}>{panels.focus === "input" ? "恢復" : "最大化"}</button>
      </div>
      <div className="nce-input-selectors">
        {runs.length > 1 && <select className="nce-run-select nce-field-control" aria-label="節點執行紀錄" value={currentRun?.id || ""} onChange={(event) => { onSelectRun(event.target.value); onSelectSource(""); onHidePreviousOutputChange(false); }}>
          {runs.map((run, index) => <option key={run.id} value={run.id}>第 {index + 1} 次 · {run.status}</option>)}
        </select>}
        {ancestors.length > 0 && <>
          <select className="nce-run-select nce-field-control" aria-label="上游節點" value={sourceId} onChange={(event) => onSelectSource(event.target.value)}>
            <option value="">實際 INPUT（依執行批次）</option>
            {ancestors.map((id) => <option key={id} value={id}>{nodeLabels[id] || id} · {distances.get(id)} node(s) back</option>)}
          </select>
          {sourceRuns.length > 1 && <select className="nce-run-select nce-field-control" aria-label="上游 Run" value={sourceRun?.id || ""} onChange={(event) => onSelectSourceRun(event.target.value)}>
            {sourceRuns.map((run, index) => <option key={run.id} value={run.id}>Run {index + 1} of {sourceRuns.length}</option>)}
          </select>}
          {ports.length > 1 && <select className="nce-run-select nce-field-control" aria-label="上游輸出端口" value={activePort} onChange={(event) => onSelectPort(event.target.value)}>{ports.map((port) => <option key={port}>{port}</option>)}</select>}
        </>}
      </div>
      {sourceId && (kind === "filter" || kind === "if") && <p className="ns-source">此處僅供瀏覽及映射；所選 Run 用於預覽，Expression 執行時會讀取目前 Workflow Run 的關聯資料，不會改變實際執行 INPUT。</p>}
      {!sourceId && currentRun?.sourceEdgeId && <p className="ns-source" title={`Edge ID: ${currentRun.sourceEdgeId}`}>
        來源：{nodeLabels[edges.find((edge) => edge.id === currentRun.sourceEdgeId)?.source || ""] || "上一節點"} · 實際輸入
      </p>}
      {mockMode ? <textarea className="ns-mock nce-field-control" spellCheck={false} aria-label="測試輸入 JSON" value={mockText} onChange={(event) => onMockTextChange(event.target.value)} /> : <NodeDataViewer
        key={`${sourceId}:${sourceRun?.id}:${activePort}:${currentRun?.id}`}
        preferenceKey={`${workflowId}:${nodeId}:input`}
        allowFieldMapping={allowFieldMapping}
        items={inputItems && validItems(inputItems) ? inputItems : null}
        emptyText="沒有上游執行資料；請先執行 Workflow 或使用測試輸入。"
      />}
      <label className="ns-mock-toggle"><Checkbox checked={mockMode} onChange={(event) => onMockModeChange(event.target.checked)} /> 使用測試輸入（不取代真實上游資料）</label>
      <div className="nce-footnote">Expression：<code>{sourceId ? `{{$node["${sourceId}"].item("${activePort}").json.field}}` : "{{$json.field}}"}</code></div>
    </aside>
  );
}
