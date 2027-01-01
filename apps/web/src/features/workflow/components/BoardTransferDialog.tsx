import { lazy, Suspense, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { exportBoardJson, MAX_BOARD_JSON_BYTES, parseBoardJson, serializeBoardDownload, type BoardExportDocument, type BoardSettings, type ParsedBoardImport, type TransferGraph } from "../api/boardTransfer";
import { usePreferences } from '../../preferences/preferences';
import { t } from '../../preferences/translations';
import { BoardTransferError, transferFailure } from '../api/boardTransferFeedback';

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
  beforeDownload?: () => Promise<void>;
  onExport?: (includePinnedData: boolean) => Promise<BoardExportDocument>;
  serverExportAvailable?: boolean;
  serverImportAvailable?: boolean;
};
export default function BoardTransferDialog({ mayImport, submitting, mode, boardName, settings, graph, onClose, onImport, beforeDownload, onExport, serverExportAvailable, serverImportAvailable }: Props) {
  const { language } = usePreferences();
  const [includePins, setIncludePins] = useState(false);
  const [parsed, setParsed] = useState<ParsedBoardImport>();
  const [importName, setImportName] = useState("");
  const nameInput = useRef<HTMLInputElement>(null);
  const name = importName.trim();
  const [error, setError] = useState<BoardTransferError>();
  const [message, setMessage] = useState(false);
  const [reading, setReading] = useState(false);
  const [completed, setCompleted] = useState(false);
  const [needsReview, setNeedsReview] = useState(false);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const fileSequence = useRef(0);
  const fileInput = useRef<HTMLInputElement>(null);
  const mounted = useRef(true);
  const duplicate = error?.key === 'duplicateResourceName';
  const needsName = serverImportAvailable && (!name || duplicate);
  useLayoutEffect(() => {
    if (duplicate && !busy) {
      nameInput.current?.focus();
      nameInput.current?.select();
    }
  }, [duplicate, busy]);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; ++fileSequence.current; };
  }, []);
  async function chooseFile(file?: File) {
    if (!mayImport() || inFlight.current || needsReview || completed) return;
    const sequence = ++fileSequence.current;
    setError(undefined); setMessage(false); setParsed(undefined); setReading(false);
    if (!file) return;
    if (file.size > MAX_BOARD_JSON_BYTES) {
      setError(new BoardTransferError('transferImportTooLarge'));
      if (fileInput.current) fileInput.current.value = '';
      return;
    }
    setReading(true);
    try {
      const text = await file.text();
      if (sequence !== fileSequence.current || !mayImport()) return;
      const data = parseBoardJson(text);
      setImportName(data.board.name);
      setParsed(data);
    }
    catch (cause) {
      if (sequence === fileSequence.current) {
        setError(transferFailure(cause, 'transferFileReadFailed'));
        if (fileInput.current) fileInput.current.value = '';
      }
    }
    finally { if (sequence === fileSequence.current) setReading(false); }
  }
  async function download() {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true); setError(undefined); setMessage(false);
    let url: string | undefined;
    try {
      if (beforeDownload) {
        await beforeDownload();
        if (!mounted.current) return;
      }
      const payload = onExport ? await onExport(includePins) : exportBoardJson({ boardName, graph, settings, includePinnedData: includePins });
      if (!mounted.current) return;
      const text = serializeBoardDownload(payload);
      if (onExport) {
        try { parseBoardJson(text); } catch { throw new BoardTransferError('transferInvalidExport'); }
      }
      const blob = new Blob([text], { type: "application/json;charset=utf-8" });
      url = URL.createObjectURL(blob);
      const anchor = document.createElement("a"); anchor.href = url;
      anchor.download = boardName.replace(/[\\/:*?"<>|]+/g, "-") + ".board.json";
      anchor.click(); setMessage(true);
    } catch (cause) {
      if (mounted.current) setError(transferFailure(cause, 'transferDownloadFailed'));
    } finally {
      if (url) { const downloadUrl = url; window.setTimeout(() => URL.revokeObjectURL(downloadUrl), 1000); }
      inFlight.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  async function importBoard() {
    if (!parsed || reading || inFlight.current || !mayImport() || submitting.current || needsReview || completed || needsName) return;
    submitting.current = true;
    inFlight.current = true;
    setBusy(true); setError(undefined);
    try {
      await onImport(serverImportAvailable ? { ...parsed, board: { ...parsed.board, name } } : parsed);
      if (mounted.current) setCompleted(true);
    } catch (cause) {
      if (mounted.current) {
        const failure = transferFailure(cause, serverImportAvailable ? 'transferImportUnconfirmed' : 'transferLocalImportFailed');
        setError(failure);
        if (failure.key === 'transferImportUnconfirmed' || (serverImportAvailable && failure.key === 'transferSessionExpired')) setNeedsReview(true);
      }
    } finally {
      submitting.current = false;
      inFlight.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  return <div className="board-transfer-backdrop" role="presentation" onMouseDown={event => { if (!busy && event.target === event.currentTarget) onClose(); }}>
    <section className={`board-transfer-dialog${mode === "import" ? " board-transfer-dialog-import" : ""}${mode === "import" && parsed ? " board-transfer-dialog-preview" : ""}`} role="dialog" aria-modal="true" aria-labelledby="board-transfer-title">
      <header><h2 id="board-transfer-title">{t(language, mode === "export" ? 'exportBoardJson' : 'importBoardJson')}</h2>
        <button type="button" className="board-transfer-close" onClick={onClose} disabled={busy} aria-label={t(language, 'close')}>×</button></header>
      {mode === "export" ? <>
        <p>{t(language, 'boardJsonExportDescription')}</p>
        <label className="board-transfer-check"><input type="checkbox" disabled={busy} checked={includePins} onChange={event => setIncludePins(event.target.checked)} />{t(language, 'exportPinData')}</label>
        <p className="board-transfer-note">{t(language, 'boardJsonExportExclusions')}{serverExportAvailable && ` ${t(language, 'serverExportVersionNotice')}`}</p>
      </> : <>
        <p>{t(language, 'boardJsonImportDescription')}</p>
        <label className="board-transfer-file">{t(language, 'chooseJsonFile')}<input ref={fileInput} type="file" accept=".json,application/json" disabled={busy || needsReview || completed} onChange={event => void chooseFile(event.currentTarget.files?.[0])} /></label>
        {reading && <p role="status">{t(language, 'transferReadingFile')}</p>}
        {parsed && <div className="board-transfer-preview" aria-live="polite">
          <div className="board-transfer-visual" role="region" aria-label={t(language, 'transferPreviewLabel')}>
            <Suspense fallback={<p role="status">{t(language, 'transferPreviewLoading')}</p>}><ImportBoardPreview key={fileSequence.current} graph={parsed.graph} /></Suspense>
          </div>
          <div className="board-transfer-summary" role="region" aria-label={t(language, 'transferSummaryLabel')} tabIndex={0}>
          <strong>{t(language, 'importPreview', { name: parsed.board.name })}</strong>
          {serverImportAvailable && <label className="board-transfer-name">
            {t(language, 'transferNewBoardName')}
            <input ref={nameInput} className="field-control" value={importName} required maxLength={120}
              disabled={busy || needsReview || completed} aria-invalid={duplicate || !name}
              aria-describedby={duplicate ? 'board-transfer-error' : undefined}
              onChange={event => {
                setImportName(event.target.value);
                if (duplicate) setError(undefined);
              }} />
          </label>}
          <span>{t(language, 'canvasObjectCount', { count: parsed.counts.canvasObjects })}</span><span>{t(language, 'workflowNodeCount', { count: parsed.counts.workflowNodes })}</span>
          <span>{t(language, 'edgeGroupCount', { edges: parsed.counts.edges, groups: parsed.counts.groups })}</span>
          <span>{t(language, serverImportAvailable ? 'newServerIdsNotice' : 'newLocalIdsNotice')}</span>
          <span>{t(language, serverImportAvailable ? 'serverImportNotice' : 'localImportNotice')}</span>
          <span>{t(language, 'importExclusionsNotice')}</span>
          </div>
        </div>}
      </>}
      {error && <p id="board-transfer-error" className="board-transfer-error" role="alert">{t(language, error.key)}</p>}
      {message && <p className="board-transfer-success" role="status">{t(language, 'boardJsonDownloaded')}</p>}
      {completed && <p className="board-transfer-success" role="status">{t(language, serverImportAvailable ? 'transferImportServerComplete' : 'transferImportLocalComplete')}</p>}
      <footer className="board-transfer-actions">
        {mode === "export" && <button type="button" className="board-transfer-primary" disabled={busy} onClick={() => void download()}>{t(language, busy ? 'transferExporting' : serverExportAvailable ? 'exportServerVersion' : 'downloadCurrentJson')}</button>}
        {mode === "import" && <button type="button" className="board-transfer-primary" disabled={!parsed || busy || reading || needsReview || completed || !mayImport() || needsName} onClick={importBoard}>{busy ? t(language, 'creating') : t(language, 'createNewBoard')}</button>}
        <button type="button" className="board-transfer-secondary" disabled={busy} onClick={onClose}>{t(language, 'close')}</button>
      </footer>
    </section>
  </div>;
}
