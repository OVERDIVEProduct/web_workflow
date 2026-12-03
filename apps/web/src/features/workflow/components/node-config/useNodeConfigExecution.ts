import { useEffect, useRef, useState } from "react";
import { fetchExecution, readExecutionJson } from "../../api/executionApi";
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
  apiBase,
  executionBusy,
  onExecuteToHere,
  flushConfig,
  onOutputHandleChange,
}: {
  node: WorkflowNode;
  kind: string;
  upstreamCount: number;
  apiBase: string;
  executionBusy: boolean;
  onExecuteToHere?: () => Promise<void>;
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
    if (running || executionBusy || !onExecuteToHere || !flushConfig()) return;
    setError("");
    setSelectedRun("");
    setHidePreviousOutput(true);
    onOutputHandleChange(kind === "if" ? "true" : "main");
    try {
      await onExecuteToHere();
      setHidePreviousOutput(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  };

  const executeStep = async () => {
    if (running || executionBusy) return;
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
      const response = await fetchExecution(apiBase, "/steps", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ node: { ...node, data: { ...node.data, config } }, inputItems: items }),
        signal: controller.signal,
      });
      const result = await readExecutionJson(response);
      if (!response.ok) throw Error(result.error || "單節點執行失敗");
      setStepRuns((old) => [...old, result as StepEntry]);
      setSelectedRun(result.id);
      setHidePreviousOutput(false);
      onOutputHandleChange(kind === "if" ? "true" : "main");
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : String(cause));
      else setError("已取消等待單節點執行結果；外部 HTTP 操作可能仍在進行。");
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
