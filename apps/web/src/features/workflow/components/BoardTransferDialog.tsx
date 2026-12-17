import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { exportBoardJson, MAX_BOARD_JSON_BYTES, parseBoardJson, serializeBoardDownload, type BoardExportDocument, type BoardSettings, type ParsedBoardImport, type TransferGraph } from "../api/boardTransfer";

type Props = {
  mayImport: () => boolean;
  submitting: RefObject<boolean>;
  mode: "import" | "export";
  boardName: string;
  settings?: BoardSettings;
  graph: TransferGraph;
  onClose: () => void;
  onImport: (data: ParsedBoardImport) => void | Promise<void>;
  onExport?: (includePinnedData: boolean) => Promise<BoardExportDocument>;
  serverExportAvailable?: boolean;
  serverImportAvailable?: boolean;
};
export default function BoardTransferDialog({ mayImport, submitting, mode, boardName, settings, graph, onClose, onImport, onExport, serverExportAvailable, serverImportAvailable }: Props) {
  const [includePins, setIncludePins] = useState(false);
  const [parsed, setParsed] = useState<ParsedBoardImport>();
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const fileSequence = useRef(0);
  useLayoutEffect(() => () => { ++fileSequence.current; }, [mayImport, mode]);
  async function chooseFile(file?: File) {
    if (!mayImport() || inFlight.current) return;
    const sequence = ++fileSequence.current;
    setError(""); setMessage(""); setParsed(undefined);
    if (!file) return;
    if (file.size > MAX_BOARD_JSON_BYTES) { setError("檔案超過 8 MB 上限。"); return; }
    try {
      const text = await file.text();
      if (sequence !== fileSequence.current || !mayImport()) return;
      setParsed(parseBoardJson(text));
    }
    catch (cause) { if (sequence === fileSequence.current) setError(cause instanceof Error ? cause.message : "無法讀取此白板 JSON。"); }
  }
  async function download() {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true); setError(""); setMessage("");
    try {
      const payload = onExport ? await onExport(includePins) : exportBoardJson({ boardName, graph, settings, includePinnedData: includePins });
      const blob = new Blob([serializeBoardDownload(payload)], { type: "application/json;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a"); anchor.href = url;
      anchor.download = boardName.replace(/[\\/:*?"<>|]+/g, "-") + ".board.json";
      anchor.click(); window.setTimeout(() => URL.revokeObjectURL(url), 1000); setMessage("白板 JSON 已下載。");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "匯出失敗。"); } finally { inFlight.current = false; setBusy(false); }
  }
  async function importBoard() {
    if (!parsed || inFlight.current || !mayImport() || submitting.current) return;
    submitting.current = true;
    inFlight.current = true;
    setBusy(true); setError("");
    try { await onImport(parsed); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "匯入失敗，未建立白板。"); setBusy(false); inFlight.current = false; }
    finally { submitting.current = false; }
  }
  return <div className="board-transfer-backdrop" role="presentation" onMouseDown={event => { if (!busy && event.target === event.currentTarget) onClose(); }}>
    <section className="board-transfer-dialog" role="dialog" aria-modal="true" aria-labelledby="board-transfer-title">
      <header><h2 id="board-transfer-title">{mode === "export" ? "匯出白板 JSON" : "匯入白板 JSON"}</h2>
        <button type="button" className="board-transfer-close" onClick={onClose} disabled={busy} aria-label="關閉">×</button></header>
      {mode === "export" ? <>
        <p>下載包含白板物件、群組、連線、Workflow 設定及跨模組參照的單一 JSON 檔。</p>
        <label className="board-transfer-check"><input type="checkbox" checked={includePins} onChange={event => setIncludePins(event.target.checked)} />匯出 Pin Data（預設不包含）</label>
        <p className="board-transfer-note">不匯出 Yjs 資料、白板留言、執行歷史、會員權限或憑證。可辨識的敏感欄位會在匯出時移除。{serverExportAvailable && " 伺服器匯出使用已提交版本，尚未儲存的編輯可能未包含。"}</p>
        <button type="button" className="board-transfer-primary" disabled={busy} onClick={() => void download()}>{serverExportAvailable ? "匯出伺服器正式版本" : "下載目前畫面 JSON"}</button>
      </> : <>
        <p>選擇 OVERDRIVE 白板 JSON。檔案上限 8 MB；匯入會建立新白板，不覆蓋目前內容。</p>
        <label className="board-transfer-file">選擇 JSON 檔<input type="file" accept=".json,application/json" disabled={busy} onChange={event => void chooseFile(event.target.files?.[0])} /></label>
        {parsed && <div className="board-transfer-preview" aria-live="polite">
          <strong>匯入預覽：{parsed.board.name}</strong>
          <span>Canvas 物件 {parsed.counts.canvasObjects}</span><span>Workflow 節點 {parsed.counts.workflowNodes}</span>
          <span>連線 {parsed.counts.edges} · 群組 {parsed.counts.groups}</span>
          <span>{serverImportAvailable ? "將建立全新 Board ID、物件 ID 及協作 Room。" : "將建立全新本機 Board ID 與物件 ID。"}</span>
          <span>{serverImportAvailable ? "將透過伺服器授權建立新共用白板（匿名模式不綁定正式專案）。" : "將建立本機草稿，不會寫入 MySQL 或連接協作 Room。"}</span>
          <span>執行歷史、白板留言與 Yjs 狀態不會匯入；Workflow 不會自動執行。</span>
        </div>}
        <button type="button" className="board-transfer-primary" disabled={!parsed || busy} onClick={importBoard}>{busy ? "建立中…" : "建立新白板"}</button>
      </>}
      {error && <p className="board-transfer-error" role="alert">{error}</p>}
      {message && <p className="board-transfer-success" role="status">{message}</p>}
      <button type="button" className="board-transfer-secondary" disabled={busy} onClick={onClose}>關閉</button>
    </section>
  </div>;
}
