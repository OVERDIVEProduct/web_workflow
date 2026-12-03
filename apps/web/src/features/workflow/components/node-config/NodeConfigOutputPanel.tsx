import NodeDataViewer, { type ViewerItem } from "../NodeDataViewer";
import type { RunEntry } from "./nodeConfigTypes";

type Props = {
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
  panels: { focus: "input" | "output" | null; setFocus: (focus: "input" | "output" | null) => void };
};

export default function NodeConfigOutputPanel(props: Props) {
  const {
    kind, workflowId, nodeId, runs, currentRun, onSelectRun, error,
    executionError, running, executionBusy, targetStatus, outputPort,
    outputHandle, onSelectOutputHandle, items, panels,
  } = props;
  const emptyText = running || executionBusy
    ? "節點正在執行…"
    : error || executionError || currentRun?.status === "failed"
      ? "本次執行未取得有效結果；請查看錯誤訊息。"
      : targetStatus === "success"
        ? "此次沒有資料抵達此節點。"
        : targetStatus === "cancelled"
          ? "本次執行已取消。"
          : kind === "manualTrigger"
            ? "按「測試到此節點」查看初始資料。"
            : "按「測試到此節點」查看結果。";
  return (
    <aside className="nce-output">
      <div className="nce-column-head">
        OUTPUT {kind === "output" ? "(終點接收資料)" : ""} <span>{currentRun?.durationMs ?? "—"} ms · {currentRun?.status || "未執行"}</span>
        <button type="button" className="nce-panel-action" onClick={() => panels.setFocus(panels.focus === "output" ? null : "output")}>{panels.focus === "output" ? "恢復" : "最大化"}</button>
      </div>
      {runs.length > 1 && <select className="nce-run-select" aria-label="OUTPUT Run" value={currentRun?.id || ""} onChange={(event) => onSelectRun(event.target.value)}>
        {runs.map((run, index) => <option key={run.id} value={run.id}>{index + 1} of {runs.length} ({run.inputItems.length} input items) · {run.status}</option>)}
      </select>}
      <div className="nce-output-messages">
        {(error || executionError) && <p role="alert" className="nce-error-banner">{error || executionError}</p>}
        {currentRun?.error && currentRun.error !== (error || executionError) && <p role="alert" className="nce-error-banner">{currentRun.error}</p>}
        {currentRun?.httpResponses?.map((response, index) => <p className="ns-http-response" key={index}>
          HTTP {response.statusCode} {response.statusText} · {response.durationMs} ms · {(response.responseBytes / 1024).toFixed(1)} KB {currentRun.httpResponses && currentRun.httpResponses.length > 1 ? `（第 ${index + 1} 次請求）` : ""}
        </p>)}
      </div>
      {kind === "filter" && <div className="ns-port">
        <button className={outputHandle !== "discarded" ? "active" : ""} onClick={() => onSelectOutputHandle("main")}>Kept ({outputPort.main?.length || 0})</button>
        <button className={outputHandle === "discarded" ? "active" : ""} onClick={() => onSelectOutputHandle("discarded")}>Discarded ({outputPort.discarded?.length || 0})</button>
      </div>}
      {kind === "if" && <div className="ns-port">
        <button className={outputHandle === "true" ? "active" : ""} onClick={() => onSelectOutputHandle("true")}>True ({outputPort.true?.length || 0})</button>
        <button className={outputHandle === "false" ? "active" : ""} onClick={() => onSelectOutputHandle("false")}>False ({outputPort.false?.length || 0})</button>
      </div>}
      {kind === "filter" && currentRun?.status === "success" && currentRun.inputItems.length > 0 && (currentRun.outputItemsByPort.main || []).length === 0 && <p role="status" className="nce-filter-hint">
        Filter 已執行成功，但全部資料都未通過條件。請檢查條件欄位與左側 INPUT 的 JSON 欄位是否一致。可用欄位：{Object.keys((currentRun.inputItems[0] as ViewerItem)?.json || {}).join("、") || "（空物件）"}。
      </p>}
      {kind === "httpRequest" && currentRun && currentRun.inputItems.length > 1 && <p className="nce-filter-hint">此 HTTP 節點預設對每個輸入 Item 分別發送請求。本次輸入 {currentRun.inputItems.length} Items，可能發出多次 HTTP 請求。</p>}
      <NodeDataViewer key={`${currentRun?.id ?? "pending"}:${outputHandle}`} preferenceKey={`${workflowId}:${nodeId}:output`} items={currentRun?.status === "success" ? items : null} emptyText={emptyText} />
    </aside>
  );
}
