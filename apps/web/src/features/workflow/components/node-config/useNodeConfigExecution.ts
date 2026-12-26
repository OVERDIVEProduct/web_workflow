import { nodeExecutionKey } from "../../../../../../../packages/shared/src/executionGraph.js";
import { useEffect, useRef, useState } from "react";
import type { WorkflowNode } from "../../types/workflow";
import { isTriggerNode } from "../../nodes/registry";
import type { ViewerItem } from "../NodeDataViewer";
import type { SourceRun, StepEntry } from "./nodeConfigTypes";
import { usePreferences } from "../../../preferences/preferences";
import { t } from "../../../preferences/translations";
import { validViewerItems } from "../data-viewer/dataViewerUtils";

export function useNodeConfigExecution({
  node,
  kind,
  upstreamCount,
  executionBusy,
  onExecuteToHere,
  onExecuteStep,
  executionAllowed,
  flushConfig,
  onPreviewStep,
}: {
  node: WorkflowNode;
  kind: string;
  upstreamCount: number;
  executionBusy: boolean;
  onExecuteToHere?: () => Promise<boolean | void>;
  onExecuteStep?: (nodeId: string, items: unknown[], signal: AbortSignal) => Promise<StepEntry | null>;
  executionAllowed: boolean;
  flushConfig: () => Record<string, unknown> | null;
  onPreviewStep?: (entry?: SourceRun) => void;
}) {
  const { language } = usePreferences();
  const [error, setError] = useState("");
  const [stepRuns, setStepRuns] = useState<StepEntry[]>([]);
  const [selectedRun, setSelectedRun] = useState("");
  const [hidePreviousOutput, setHidePreviousOutput] = useState(false);
  const [running, setRunning] = useState(false);
  const [mockMode, setMockMode] = useState(false);
  const [mockText, setMockText] = useState('[{"json":{}}]');
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);

  const executeToHere = async () => {
    if (!executionAllowed || running || executionBusy || !onExecuteToHere) return;
    setHidePreviousOutput(true);
    if (!flushConfig()) { setError(t(language, "checkStepSettings")); return; }
    setError("");
    setSelectedRun("");
    try {
      const started = await onExecuteToHere();
      if (started === false) setError(t(language, "runNotStarted"));
      else setHidePreviousOutput(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  };

  const executeStep = async () => {
    if (!executionAllowed || running || executionBusy || abort.current || !onExecuteStep) return;
    onPreviewStep?.();
    setHidePreviousOutput(true);
    const config = flushConfig();
    if (!config) { setError(t(language, "checkStepSettings")); return; }
    let items: ViewerItem[] = [];
    if (!isTriggerNode(kind)) {
      if (mockMode) {
        try {
          const value: unknown = JSON.parse(mockText);
          if (!validViewerItems(value)) throw Error();
          items = value;
        } catch {
          setError(t(language, "invalidStepInput"));
          return;
        }
      } else if ((kind === "httpRequest" || kind === "discord") && upstreamCount === 0) {
        items = [{ json: {} }];
      } else {
        setError(t(language, "noActualInput"));
        return;
      }
    }
    const controller = new AbortController();
    abort.current = controller;
    setRunning(true);
    setError("");
    setSelectedRun("");
    try {
      const result = await onExecuteStep(node.id, items, controller.signal);
      if (!result || controller.signal.aborted) {
        setError(t(language, controller.signal.aborted ? "stepCancelled" : "runNotStarted"));
        return;
      }
      const entry = { ...result, stepConfigKey: nodeExecutionKey({ ...node, data: { ...node.data, config } }) };
      setStepRuns((old) => [...old, entry].slice(-10));
      if (result.status === "success" && !mockMode && upstreamCount === 0) {
        onPreviewStep?.({ ...entry, nodeId: node.id });
      }
      setSelectedRun(result.id);
      setHidePreviousOutput(false);
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : String(cause));
      else setError(t(language, "stepCancelled"));
    } finally {
      setRunning(false);
      abort.current = null;
    }
  };

  return {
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
  };
}
