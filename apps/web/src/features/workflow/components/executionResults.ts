import type { WorkflowRun } from "./ExecutionPanel";
import { isAutomaticTrigger } from "../types/workflow.ts";
import type { StepEntry } from "./node-config/nodeConfigTypes";
import { validViewerItems } from "./data-viewer/dataViewerUtils.ts";
import { t } from "../../preferences/translations.ts";
import { isRunStatus, isTerminalRun } from "../api/runLifecycle.ts";
import { discordErrorKey } from "../nodes/discord/discordErrors.ts";

type Result = WorkflowRun["nodeRuns"][number];

// Check the response envelope once. Item-level validation stays with the
// visible viewer so progress events don't traverse every previous payload.
export function hasNodeResult(entry: Result | null | undefined) {
  return !!entry && typeof entry.id === "string" && !!entry.id &&
    typeof entry.nodeId === "string" && isRunStatus(entry.status) &&
    Array.isArray(entry.inputItems) && !!entry.outputItemsByPort &&
    typeof entry.outputItemsByPort === "object" && !Array.isArray(entry.outputItemsByPort) &&
    Object.values(entry.outputItemsByPort).every(Array.isArray) &&
    (entry.httpResponses === undefined || Array.isArray(entry.httpResponses));
}

export function hasRunResult(run: WorkflowRun | null | undefined, expectedId?: string) {
  if (!run || !run.id || typeof run.id !== "string" || (expectedId && run.id !== expectedId) ||
      !isRunStatus(run.status) || !Array.isArray(run.nodeRuns)) return false;
  if (run.snapshot && (!Array.isArray(run.snapshot.nodes) || !Array.isArray(run.snapshot.edges))) return false;
  const seen = new Set<string>();
  for (const entry of run.nodeRuns) {
    if (!hasNodeResult(entry) || seen.has(entry.id)) return false;
    // Cached nodes keep their original runId for Item Linking.
    if (!entry.reused && entry.runId && entry.runId !== run.id) return false;
    seen.add(entry.id);
  }
  return true;
}

export function resultKind(run: WorkflowRun, entry: Result) {
  return entry.nodeType ?? run.snapshot?.nodes.find(n => n.id === entry.nodeId)?.type;
}

// A repeated node can have several independent inputs. Select a single invocation,
// never combine branches or replace a failed invocation with its previous success.
export function completionSelection(run: WorkflowRun) {
  if (!isTerminalRun(run.status)) return;
  if (run.status === "failed" || run.status === "cancelled") {
    return run.nodeRuns.slice().reverse().find(n => n.status === "failed" || n.status === "cancelled")?.id;
  }
  const successful = run.nodeRuns.filter(n => n.status === "success").reverse();
  const preferred = run.targetNodeId
    ? successful.find(n => n.nodeId === run.targetNodeId)
    : successful.find(n => resultKind(run, n) === "output");
  return (preferred ?? successful[0])?.id;
}

export function defaultPort(kind: string, entry?: StepEntry) {
  const ports = entry?.outputItemsByPort;
  const primary = kind === "if" ? "true" : "main";
  const other = kind === "if" ? "false" : kind === "filter" ? "discarded" : undefined;
  if (other && !ports?.[primary]?.length && ports?.[other]?.length) return other;
  return primary;
}

export function nodeResult(kind: string, entry: StepEntry | undefined, port: string) {
  if (entry?.status !== "success") return null;
  const items = kind === "output" ? entry.inputItems : entry.outputItemsByPort[port];
  return validViewerItems(items) ? items : null;
}

// Keep diagnostics and stored results unchanged. Translate known recovery steps
// at display time, including compact failures with no per-node records.
export function runMessage(language: "zh-TW" | "en", code?: string, fallback?: string | null) {
  const discordError = discordErrorKey(code) ?? discordErrorKey(fallback ?? undefined);
  if (discordError) return t(language, discordError);
  switch (code) {
    case "RUN_BUSY": return t(language, "runBusy");
    case "RUN_RESULT_LIMIT": return t(language, "runResultLimit");
    case "RUN_TIMEOUT": return t(language, "runTimeout");
    case "RUN_CANCELLED": return t(language, "runCancelled");
    case "EXPECTED_REVISION_REQUIRED":
    case "EXECUTION_REVISION_CONFLICT": return t(language, "runRevisionConflict");
    default: return fallback;
  }
}

export function resultSummary(language: "zh-TW" | "en", kind: string | undefined, entry: StepEntry) {
  if (entry.status !== "success") return "";
  const input = entry.inputItems.length;
  const { main, discarded, true: yes, false: no } = entry.outputItemsByPort;
  if (kind === "output") return t(language, "resultReceived", { input });
  if (kind === "if" && yes && no) return t(language, "resultBranches", { yes: yes.length, no: no.length });
  if (kind === "filter" && main && discarded) return t(language, "resultFiltered", { kept: main.length, discarded: discarded.length });
  if (!main) return "";
  const output = main.length;
  if (kind === "manualTrigger" || isAutomaticTrigger(kind)) return t(language, "resultInitial", { output });
  if (kind === "httpRequest" && entry.httpResponses?.length)
    return t(language, "resultHttp", { requests: entry.httpResponses.length, output });
  return t(language, "resultCounts", { input, output });
}
