import { lazy, Suspense, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { exportBoardJson, MAX_BOARD_JSON_BYTES, parseBoardJson, serializeBoardDownload, type BoardExportDocument, type BoardSettings, type ParsedBoardImport, type TransferGraph } from "../api/boardTransfer";
import { usePreferences } from '../../preferences/preferences';
import { t } from '../../preferences/translations';

const ImportBoardPreview = lazy(() => import('../preview/ImportBoardPreview'));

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
  const { language } = usePreferences();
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
    if (file.size > MAX_BOARD_JSON_BYTES) { setError(t(language, 'fileTooLarge')); return; }
    try {
      const text = await file.text();
      if (sequence !== fileSequence.current || !mayImport()) return;
      setParsed(parseBoardJson(text));
    }
    catch (cause) { if (sequence === fileSequence.current) setError(cause instanceof Error ? cause.message : t(language, 'boardJsonReadFailed')); }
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
      anchor.click(); window.setTimeout(() => URL.revokeObjectURL(url), 1000); setMessage(t(language, 'boardJsonDownloaded'));
    } catch (cause) { setError(cause instanceof Error ? cause.message : t(language, 'exportFailed')); } finally { inFlight.current = false; setBusy(false); }
  }
  async function importBoard() {
    if (!parsed || inFlight.current || !mayImport() || submitting.current) return;
    submitting.current = true;
    inFlight.current = true;
    setBusy(true); setError("");
    try { await onImport(parsed); }
    catch (cause) { setError(cause instanceof Error ? cause.message : t(language, 'importFailedNoBoardCreated')); setBusy(false); inFlight.current = false; }
    finally { submitting.current = false; }
  }
  return <div className="board-transfer-backdrop" role="presentation" onMouseDown={event => { if (!busy && event.target === event.currentTarget) onClose(); }}>
    <section className={`board-transfer-dialog${mode === "import" ? " board-transfer-dialog-import" : ""}${mode === "import" && parsed ? " board-transfer-dialog-preview" : ""}`} role="dialog" aria-modal="true" aria-labelledby="board-transfer-title">
      <header><h2 id="board-transfer-title">{t(language, mode === "export" ? 'exportBoardJson' : 'importBoardJson')}</h2>
        <button type="button" className="board-transfer-close" onClick={onClose} disabled={busy} aria-label={t(language, 'close')}>×</button></header>
      {mode === "export" ? <>
        <p>{t(language, 'boardJsonExportDescription')}</p>
        <label className="board-transfer-check"><input type="checkbox" checked={includePins} onChange={event => setIncludePins(event.target.checked)} />{t(language, 'exportPinData')}</label>
        <p className="board-transfer-note">{t(language, 'boardJsonExportExclusions')}{serverExportAvailable && ` ${t(language, 'serverExportVersionNotice')}`}</p>
      </> : <>
        <p>{t(language, 'boardJsonImportDescription')}</p>
        <label className="board-transfer-file">{t(language, 'chooseJsonFile')}<input type="file" accept=".json,application/json" disabled={busy} onChange={event => void chooseFile(event.target.files?.[0])} /></label>
        {parsed && <div className="board-transfer-preview" aria-live="polite">
          <div className="board-transfer-visual" role="region" aria-label={language === "en" ? "Imported board visual preview" : "匯入白板圖像預覽"}>
            <Suspense fallback={<p role="status">{language === "en" ? "Loading board preview…" : "正在載入白板預覽…"}</p>}><ImportBoardPreview graph={parsed.graph} /></Suspense>
          </div>
          <div className="board-transfer-summary" role="region" aria-label={language === "en" ? "Imported board information" : "匯入白板文字資訊"} tabIndex={0}>
          <strong>{t(language, 'importPreview', { name: parsed.board.name })}</strong>
          <span>{t(language, 'canvasObjectCount', { count: parsed.counts.canvasObjects })}</span><span>{t(language, 'workflowNodeCount', { count: parsed.counts.workflowNodes })}</span>
          <span>{t(language, 'edgeGroupCount', { edges: parsed.counts.edges, groups: parsed.counts.groups })}</span>
          <span>{t(language, serverImportAvailable ? 'newServerIdsNotice' : 'newLocalIdsNotice')}</span>
          <span>{t(language, serverImportAvailable ? 'serverImportNotice' : 'localImportNotice')}</span>
          <span>{t(language, 'importExclusionsNotice')}</span>
          </div>
        </div>}
      </>}
      {error && <p className="board-transfer-error" role="alert">{error}</p>}
      {message && <p className="board-transfer-success" role="status">{message}</p>}
      <footer className="board-transfer-actions">
        {mode === "export" && <button type="button" className="board-transfer-primary" disabled={busy} onClick={() => void download()}>{t(language, serverExportAvailable ? 'exportServerVersion' : 'downloadCurrentJson')}</button>}
        {mode === "import" && <button type="button" className="board-transfer-primary" disabled={!parsed || busy} onClick={importBoard}>{busy ? t(language, 'creating') : t(language, 'createNewBoard')}</button>}
        <button type="button" className="board-transfer-secondary" disabled={busy} onClick={onClose}>{t(language, 'close')}</button>
      </footer>
    </section>
  </div>;
}
