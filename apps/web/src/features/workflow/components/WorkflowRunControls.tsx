import { ChevronDown } from "lucide-react";
import type { FocusEvent, KeyboardEvent } from "react";
import { usePreferences } from "../../preferences/preferences";
import { t } from "../../preferences/translations";
import { isTerminalRun } from "../api/runLifecycle";
import type { BoardRunSummary } from "../api/useBoardRunSummaries";

const statuses = {
  queued: "runStatusQueued",
  running: "runStatusRunning",
  success: "runStatusSuccess",
  failed: "runStatusFailed",
  cancelled: "runStatusCancelled",
} as const;

function closeOnBlur(event: FocusEvent<HTMLDetailsElement>) {
  if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
}

function closeOnEscape(event: KeyboardEvent<HTMLDetailsElement>) {
  if (event.key !== "Escape" || !event.currentTarget.open) return;
  event.currentTarget.open = false;
  event.currentTarget.querySelector("summary")?.focus();
}

export function RunHistoryMenu({ runs, selected, nodeCount, onView }: {
  runs: BoardRunSummary[];
  selected?: string;
  nodeCount: number;
  onView: (entry: BoardRunSummary) => void;
}) {
  const { language } = usePreferences();
  if (!runs.length) return null;
  const count = runs.filter(entry => !isTerminalRun(entry.status)).length;
  return (
    <details className="editor-run-live" onBlur={closeOnBlur} onKeyDown={closeOnEscape}>
      <summary>{count ? t(language, "collaborationRunCount", { count }) : t(language, "collaborationRunHistory")}</summary>
      <div className="editor-run-live-list">
        {runs.slice().reverse().map(entry => (
          <button key={entry.id} type="button" aria-pressed={selected === entry.id}
            onClick={event => {
              event.currentTarget.closest("details")?.removeAttribute("open");
              onView(entry);
            }}>
            {entry.executorName} · {t(language, statuses[entry.status])}
            {entry.createdAt && <> · <time dateTime={entry.createdAt}>{new Date(entry.createdAt).toLocaleTimeString(language)}</time></>}
            {entry.cancelledByName && <> · {t(language, "cancelledBy", { name: entry.cancelledByName })}</>}
            <br />
            {t(language, "nodeProgress", { current: entry.nodes.length, total: nodeCount })} · {entry.id.slice(0, 8)}
          </button>
        ))}
        <p>{t(language, "viewExecutionRecordNotice")}</p>
      </div>
    </details>
  );
}

export function RunAction({ runningHere, canStart, viewer, progress, latest, unavailable, onStart, onCancel, onView }: {
  runningHere: boolean;
  canStart: boolean;
  viewer: boolean;
  progress?: BoardRunSummary;
  latest?: BoardRunSummary;
  unavailable?: string;
  onStart: () => void;
  onCancel: () => void;
  onView: (entry: BoardRunSummary) => void;
}) {
  const { language } = usePreferences();
  if (runningHere && !viewer) {
    return <button type="button" className="editor-run-cancel" disabled={!canStart} onClick={onCancel}>
      {t(language, "stopExecution")}
    </button>;
  }
  const target = progress ?? (viewer ? latest : undefined);
  const view = viewer || !!progress;
  const primary = (
    <button type="button" className="primary-button editor-run-button"
      disabled={view ? !target || !!unavailable : !canStart}
      onClick={view ? () => target && onView(target) : onStart}>
      {view ? unavailable ?? t(language, progress ? "viewRunProgress" : latest ? "viewRunResult" : "noRunResults")
        : t(language, "executeWorkflow")}
    </button>
  );
  if (!progress || viewer || !canStart) return primary;
  return (
    <div className="editor-run-split">
      {primary}
      <details onBlur={closeOnBlur} onKeyDown={closeOnEscape}>
        <summary className="editor-run-more" aria-label={t(language, "moreRunActions")}>
          <ChevronDown size={17} aria-hidden />
        </summary>
        <button type="button" className="editor-run-alternate" onClick={event => {
          event.currentTarget.closest("details")?.removeAttribute("open");
          onStart();
        }}>{t(language, "startSeparateRun")}</button>
      </details>
    </div>
  );
}
