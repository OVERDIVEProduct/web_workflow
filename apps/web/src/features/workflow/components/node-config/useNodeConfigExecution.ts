import { nodeExecutionKey } from "../../../../../../../packages/shared/src/executionGraph.js";
import { useEffect, useRef, useState } from "react";
import type { WorkflowNode } from "../../types/workflow";
import type { ViewerItem } from "../NodeDataViewer";
import type { StepEntry } from "./nodeConfigTypes";

const validItems = (items: unknown): items is ViewerItem[] =>
  Array.isArray(items) && items.every((item) =>
    item && typeof item === "object" && "json" in item && item.json &&
    typeof item.json === "object" && !Array.isArray(item.json),
  );

export function useNodeConfigExecution({
  node,
  kind,
  upstreamCount,
  executionBusy,
  onExecuteToHere,
  onExecuteStep,
  executionAllowed,
  flushConfig,
  onOutputHandleChange,
}: {
  node: WorkflowNode;
  kind: string;
  upstreamCount: number;
  executionBusy: boolean;
  onExecuteToHere?: () => Promise<void>;
  onExecuteStep?: (nodeId: string, items: unknown[], signal: AbortSignal) => Promise<StepEntry | null>;
  executionAllowed: boolean;
  flushConfig: () => Record<string, unknown> | null;
  onOutputHandleChange: (handle: string) => void;
}) {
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
    if (!executionAllowed || running || executionBusy || !onExecuteToHere || !flushConfig()) return;
    setError("");
    setSelectedRun("");
    setHidePreviousOutput(true);
    onOutputHandleChange(kind === "if" ? "true" : "main");
    try {
      await onExecuteToHere();
      setHidePreviousOutput(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      setHidePreviousOutput(false);
    }
  };

  const executeStep = async () => {
    if (!executionAllowed || running || executionBusy || abort.current || !onExecuteStep) return;
    const config = flushConfig();
    if (!config) return;
    let items: ViewerItem[] = [];
    if (kind !== "manualTrigger") {
      if (mockMode) {
        try {
          const value: unknown = JSON.parse(mockText);
          if (!validItems(value)) throw Error('測試資料格式必須是 [{"json":{...}}]');
          items = value;
        } catch (cause) {
          setError(cause instanceof Error ? cause.message : String(cause));
          return;
        }
      } else if (kind === "httpRequest" && upstreamCount === 0) {
        items = [{ json: {} }];
      } else {
        setError("尚未取得上游 INPUT；請先執行 Workflow，或勾選「使用測試輸入」");
        return;
      }
    }
    const controller = new AbortController();
    abort.current = controller;
    setHidePreviousOutput(true);
    setRunning(true);
    setError("");
    setSelectedRun("");
    try {
      const result = await onExecuteStep(node.id, items, controller.signal);
      if (!result || controller.signal.aborted) { setHidePreviousOutput(false); return; }
      setStepRuns((old) => [...old, { ...result, stepConfigKey: nodeExecutionKey({ ...node, data: { ...node.data, config } }) }].slice(-10));
      setSelectedRun(result.id);
      setHidePreviousOutput(false);
      onOutputHandleChange(kind === "if" ? "true" : "main");
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : String(cause));
      else setError("已取消等待單節點執行結果；外部 HTTP 操作可能仍在進行。");
    } finally {
      setHidePreviousOutput(false);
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
