import { fetchExecution, readExecutionJson } from "../api/executionApi";
import { useEffect, useRef, useState } from "react";
import {
  Braces,
  CircleHelp,
  Square,
} from "lucide-react";
import HttpRequestEditor, {
  defaults as httpDefaults,
  type Config as HttpConfig,
} from "../nodes/httpRequest/HttpRequestEditor";
import NodeDataViewer, { type ViewerItem } from "./NodeDataViewer";
import Checkbox from "../../../components/ui/Checkbox";
import FilterSettings from "../nodes/filter/FilterSettings";
import IfSettings from "../nodes/if/IfSettings";
import LimitSettings from "../nodes/limit/LimitSettings";
import ManualTriggerSettings from "../nodes/manualTrigger/ManualTriggerSettings";
import OutputSettings from "../nodes/output/OutputSettings";
import SetSettings from "../nodes/set/SetSettings";
import SortSettings from "../nodes/sort/SortSettings";
import { needsValue, type Rule } from "../nodes/shared/ConditionEditor";
import { invalidFieldValue } from "../nodes/shared/FieldValue";
import { fieldPath } from "../nodes/shared/fieldPath";
import { conditionValidationMessage } from "../nodes/shared/conditionInput";
import { ConditionFieldMapping, useConditionFieldMapping } from "../nodes/shared/conditionFieldMapping";
import type { WorkflowNode } from "../types/workflow";
import { isInitialItems } from "../../../../../../packages/shared/src/workflowData.js";
import { validateConditionConfig } from "../../../../../../packages/shared/src/conditionConfig.js";
import { useNodeConfigAutoSave } from "./useNodeConfigAutoSave";
import "./nodeConfigEditor.css";
import { useResizablePanels } from "./data-viewer/useResizablePanels";

type Config = Record<string, unknown>;
export type ConfigChange = { key: string; expected: unknown; value: unknown };
type RunEntry = {
  id: string;
  status: string;
  inputItems: unknown[];
  outputItemsByPort: Record<string, unknown[]>;
  durationMs?: number;
  error?: string;
  httpResponses?: Array<{
    statusCode: number;
    statusText: string;
    durationMs: number;
    responseBytes: number;
    contentType: string;
  }>;
};
const base: Record<string, Config> = {
  manualTrigger: { initialItems: [{}] },
  filter: {
    conditions: [{ field: "value", operator: "notEmpty", value: "" }],
    combine: "and",
  },
  if: {
    conditions: [{ field: "value", operator: "notEmpty", value: "" }],
    combine: "and",
  },
  set: {
    keepOtherFields: true,
    fields: [{ name: "newField", value: "{{$json.value}}" }],
  },
  sort: { fields: [{ field: "value", direction: "asc" }] },
  limit: { count: 10, position: "first" },
  output: {},
};
const names: Record<string, string> = {
  manualTrigger: "Manual Trigger",
  filter: "Filter",
  if: "IF",
  set: "Edit Fields (Set)",
  sort: "Sort",
  limit: "Limit",
  output: "Output",
};
const help: Record<string, string> = {
  manualTrigger: "手動執行工作流程時，將以下 JSON 作為第一批輸出資料。",
  filter: "逐筆檢查 INPUT，僅將符合條件的項目傳給下一個節點。",
  if: "逐筆判斷 INPUT，依條件從 True / False 兩個輸出端口傳遞。",
  set: "新增、修改或移除輸入項目的欄位。可使用 {{$json.field}} 引用目前資料。",
  sort: "依指定欄位排序本次收到的資料；多條輸入路線會分別排序。",
  limit: "僅輸出指定數量的資料；多條輸入路線會分別計算。",
  output: "工作流程的終點，顯示每次接收到的輸入結果。",
};
const createConfig = (node: WorkflowNode): Config => {
  const defaults =
    node.type === "httpRequest"
      ? { ...httpDefaults() }
      : base[node.type || ""] || {};
  const incoming = { ...(node.data.config || {}) };
  if (["filter", "if"].includes(node.type || "") && Object.hasOwn(incoming, "conditionVersion"))
    return incoming;
  if (
    ["filter", "if"].includes(node.type || "") &&
    !Array.isArray(incoming.conditions)
  )
    incoming.conditions = [
      {
        field: String(incoming.field || "value"),
        operator: String(incoming.operator || "notEmpty"),
        value: incoming.value ?? "",
      },
    ];
  if (node.type === "sort" && !Array.isArray(incoming.fields))
    incoming.fields = [
      {
        field: String(incoming.field || "value"),
        direction: String(incoming.direction || "asc"),
      },
    ];
  return {
    ...defaults,
    ...incoming,
    ...(node.type === "httpRequest" ? { auth: "None" } : {}),
  };
};

type StepEntry = RunEntry & {
  sourceEdgeId?: string | null;
  sourceNodeRunId?: string | null;
};
type SourceRun = StepEntry & { nodeId: string };
const validItems = (items: unknown): items is ViewerItem[] =>
  Array.isArray(items) &&
  items.every(
    (i) =>
      i &&
      typeof i === "object" &&
      "json" in i &&
      i.json &&
      typeof i.json === "object" &&
      !Array.isArray(i.json),
  );
export default function NodeConfigEditor({
  node,
  onChange,
  onClose,
  nodeRuns = [],
  allNodeRuns = [],
  edges = [],
  nodeLabels = {},
  apiBase = "/api",
  workflowId,
  onExecuteToHere,
  onCancelExecution,
  executionBusy = false,
  targetStatus,
  executionError = "",
  stale = false,
}: {
  node: WorkflowNode;
  onChange: (changes: ConfigChange[], defaults: Config) => Config;
  onClose: () => void;
  nodeRuns?: StepEntry[];
  allNodeRuns?: SourceRun[];
  edges?: Array<{
    id: string;
    source: string;
    target: string;
    sourceHandle?: string | null;
  }>;
  nodeLabels?: Record<string, string>;
  apiBase?: string;
  workflowId: string;
  onExecuteToHere?: () => Promise<void>;
  onCancelExecution?: () => void;
  executionBusy?: boolean;
  targetStatus?: string;
  executionError?: string;
  stale?: boolean;
}) {
  const panels = useResizablePanels();
  const [config, setConfig] = useState<Config>(() => createConfig(node));
  const configRef = useRef(config);
  configRef.current = config;
  const [tab, setTab] = useState<"Parameters" | "Settings">("Parameters");
  const [jsonMode, setJsonMode] = useState(false);
  const [raw, setRaw] = useState("");
  const [error, setError] = useState("");
  const [initialText, setInitialText] = useState(() =>
    JSON.stringify(config.initialItems ?? [{}], null, 2),
  );
  const appliedForm = useRef({ config, initialText });
  const appliedConfig = useRef(config);
  const expectedConfig = useRef<Config>({ ...node.data.config });
  const [selectedRun, setSelectedRun] = useState("");
  const [stepRuns, setStepRuns] = useState<StepEntry[]>([]);
  const [hidePreviousOutput, setHidePreviousOutput] = useState(false);
  const [running, setRunning] = useState(false);
  const [mockMode, setMockMode] = useState(false);
  const [mockText, setMockText] = useState('[{"json":{}}]');
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);
  const allRuns = [...stepRuns, ...nodeRuns].filter(
    (entry, index, entries) =>
      entries.findIndex((other) => other.id === entry.id) === index,
  );
  const currentRun =
    hidePreviousOutput || executionBusy
      ? undefined
      : allRuns.find((r) => r.id === selectedRun) ||
        nodeRuns.at(-1) ||
        (!targetStatus ? stepRuns.at(-1) : undefined);
  const kind = node.type || "output";
  const title = names[kind] || "HTTP Request";
  const upstream = edges.filter((e) => e.target === node.id);
  // Browse every reachable ancestor, without changing execution inputs.
  const distances = new Map<string, number>([[node.id, 0]]);
  const queue = [node.id];
  for (const id of queue) {
    for (const edge of edges.filter(e => e.target === id)) {
      if (!distances.has(edge.source)) {
        distances.set(edge.source, distances.get(id)! + 1);
        queue.push(edge.source);
      }
    }
  }
  const ancestors = queue.slice(1);
  const [sourceId, setSourceId] = useState("");
  const [sourceRunId, setSourceRunId] = useState("");
  const sourceRuns = allNodeRuns.filter(r => r.nodeId === sourceId);
  const sourceRun = sourceRuns.find(r => r.id === sourceRunId) || sourceRuns.at(-1);
  const ports = Object.keys(sourceRun?.outputItemsByPort || {}).filter(p => p !== "discarded");
  const [sourcePort, setSourcePort] = useState("main");
  const activePort = ports.includes(sourcePort) ? sourcePort : ports[0] || "main";
  const directRun = allNodeRuns.filter(r => upstream.some(e => e.source === r.nodeId)).at(-1);
  const directEdge = upstream.find(e => e.source === directRun?.nodeId);
  const inputItems = sourceId
    ? sourceRun?.outputItemsByPort[activePort] ?? null
    : currentRun?.inputItems ?? directRun?.outputItemsByPort[directEdge?.sourceHandle || "main"] ?? null;
  const inputViewKey = JSON.stringify([sourceId, sourceRun?.id, activePort, currentRun?.id, directRun?.id]);
  const conditionMapping = useConditionFieldMapping(
    inputViewKey, inputItems,
    (kind === "filter" || kind === "if") && !sourceId &&
      !mockMode && !jsonMode && tab === "Parameters",
  );
  const outputPort = currentRun?.outputItemsByPort || {};
  const outputItems = currentRun
    ? Object.values(outputPort)
        .flat()
        .filter(
          (i): i is ViewerItem =>
            i !== null && typeof i === "object" && "json" in i,
        )
    : null;
  const [outputHandle, setOutputHandle] = useState("main");
  const showingOutput =
    kind === "if"
      ? ((outputPort[outputHandle === "false" ? "false" : "true"] ||
          []) as ViewerItem[])
      : kind === "filter"
        ? ((outputPort[outputHandle === "discarded" ? "discarded" : "main"] || []) as ViewerItem[])
      : kind === "output"
        ? ((outputPort.main || currentRun?.inputItems || []) as ViewerItem[])
        : outputItems;
  const update = (patch: Config) => {
    setConfig((c) => ({ ...c, ...patch }));
    setError("");
  };
  const toggleAdvanced = () => {
    if (!jsonMode) {
      const entries = [
        ...(Array.isArray(config.conditions) ? config.conditions : []),
        ...(Array.isArray(config.fields) ? config.fields : []),
      ];
      if (entries.some((entry) => entry?.value === invalidFieldValue)) return;
      if ((kind === "filter" || kind === "if") && Array.isArray(config.conditions) &&
          config.conditions.some((rule) => rule?.left?.kind === "invalid" || rule?.right?.kind === "invalid")) {
        setError("請先修正無效的條件值。");
        return;
      }
      let current = config;
      if (kind === "manualTrigger") {
        try {
          current = { ...config, initialItems: JSON.parse(initialText) };
        } catch {
          return;
        }
      }
      setRaw(JSON.stringify(current, null, 2));
      setJsonMode(true);
      setError("");
      return;
    }
    try {
      const next = JSON.parse(raw);
      if (!next || typeof next !== "object" || Array.isArray(next))
        throw Error("設定必須是 JSON 物件");
      if ((kind === "filter" || kind === "if") && Object.hasOwn(next, "conditionVersion")) {
        const issue = validateConditionConfig(next);
        if (issue) throw Error(conditionValidationMessage(issue));
      }
      setConfig(next);
      if (kind === "manualTrigger")
        setInitialText(JSON.stringify(next.initialItems ?? [{}], null, 2));
      setJsonMode(false);
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "JSON 格式錯誤");
    }
  };
  const prepareConfig = () => {
    let next = configRef.current;
    if (jsonMode) {
      const obj: unknown = JSON.parse(raw);
      if (!obj || typeof obj !== "object" || Array.isArray(obj))
        throw Error("設定必須是 JSON 物件");
      next = obj as Config;
    } else if (kind === "manualTrigger") {
      next = { ...next, initialItems: JSON.parse(initialText) };
    }
    if (
      kind === "manualTrigger" &&
      next.initialItems !== undefined &&
      !isInitialItems(next.initialItems)
    ) {
      throw Error("Initial Items 必須是 JSON 物件或物件陣列。");
    }
    if ((kind === "filter" || kind === "if") && Object.hasOwn(next, "conditionVersion")) {
      const issue = validateConditionConfig(next);
      if (issue) throw Error(conditionValidationMessage(issue));
    } else if (kind === "filter" || kind === "if") {
      const rules = next.conditions as Rule[] | undefined;
      if (
        !Array.isArray(rules) ||
        !rules.length ||
        rules.some((r) => typeof r?.field !== "string" || !fieldPath(r.field))
      )
        throw Error("請至少設定一條有效的條件欄位");
      if (rules.some((r) => r.value === invalidFieldValue)) {
        if (
          rules.some(
            (r) => needsValue(r.operator) && r.value === invalidFieldValue,
          )
        )
          throw Error("請修正無效的比較值。");
        next = {
          ...next,
          conditions: rules.map((r) =>
            r.value === invalidFieldValue ? { ...r, value: "" } : r,
          ),
        };
      }
    }
    if (
      kind === "sort" &&
      next.fields !== undefined &&
      (!Array.isArray(next.fields) ||
        next.fields.some(
          (f) => typeof f?.field !== "string" || !fieldPath(f.field),
        ))
    )
      throw Error("排序欄位不可空白");
    if (
      kind === "limit" &&
      next.count !== undefined &&
      (next.count === "" ||
        !Number.isInteger(Number(next.count)) ||
        Number(next.count) < 0)
    )
      throw Error("Limit 數量須為非負整數");
    if (
      kind === "set" &&
      next.fields !== undefined &&
      (!Array.isArray(next.fields) ||
        next.fields.some(
          (f) =>
            typeof f?.name !== "string" ||
            !f.name.trim() ||
            (!f.remove && f.value === invalidFieldValue),
        ))
    )
      throw Error("請修正 Set 的欄位名稱或欄位值。");
    if (
      kind === "set" &&
      Array.isArray(next.fields) &&
      next.fields.some((f) => f.value === invalidFieldValue)
    ) {
      next = {
        ...next,
        fields: next.fields.map((f) =>
          f.value === invalidFieldValue ? { ...f, value: "" } : f,
        ),
      };
    }
    if (kind === "httpRequest") {
      if (typeof next.url !== "string" || !next.url.trim())
        throw Error("請輸入 HTTP URL。");
      if (
        next.bodyEnabled &&
        typeof next.body === "string" &&
        next.body.trim() &&
        !next.body.includes("{{")
      )
        JSON.parse(next.body);
    }
    return next;
  };
  const draftChanged = jsonMode
    ? raw !== JSON.stringify(appliedForm.current.config, null, 2)
    : JSON.stringify(config) !== JSON.stringify(appliedForm.current.config) ||
      (kind === "manualTrigger" &&
        initialText !== appliedForm.current.initialText);
  const autoSave = useNodeConfigAutoSave(
    JSON.stringify([config, jsonMode, raw, initialText]),
    draftChanged,
    () => {
      try {
        return { value: prepareConfig() };
      } catch (cause) {
        return {
          error: cause instanceof Error ? cause.message : String(cause),
        };
      }
    },
    (next) => {
      const previous = appliedConfig.current;
      const keys = new Set([...Object.keys(previous), ...Object.keys(next)]);
      const changes = [...keys]
        .filter(
          (key) => JSON.stringify(previous[key]) !== JSON.stringify(next[key]),
        )
        .map((key) => ({
          key,
          expected: expectedConfig.current[key],
          value: next[key],
        }));
      const missingDefaults = Object.fromEntries(
        Object.entries(next).filter(
          ([key]) => !Object.hasOwn(expectedConfig.current, key),
        ),
      );
      const merged = onChange(changes, missingDefaults);
      for (const key of new Set([
        ...Object.keys(missingDefaults),
        ...changes.map((change) => change.key),
      ])) {
        if (JSON.stringify(merged[key]) === JSON.stringify(next[key])) {
          expectedConfig.current[key] = merged[key];
        }
      }
      appliedConfig.current = next;
      appliedForm.current = { config: jsonMode ? next : config, initialText };
      return merged;
    },
  );
  const saveClose = () => {
    if (running || executionBusy) return;
    if (
      !draftChanged ||
      autoSave.flush() ||
      window.confirm("設定尚未套用。要捨棄未套用的變更並返回畫布嗎？")
    )
      onClose();
  };
  const executeToHere = async () => {
    if (running || executionBusy || !onExecuteToHere || !autoSave.flush(true))
      return;
    setError("");
    setSelectedRun("");
    setHidePreviousOutput(true);
    setOutputHandle(kind === "if" ? "true" : "main");
    try {
      await onExecuteToHere();
      setHidePreviousOutput(false);
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    }
  };
  const execute = async () => {
    if (running || executionBusy) return;
    const next = autoSave.flush(true);
    if (!next) return;
    let items: ViewerItem[] = [];
    if (kind !== "manualTrigger") {
      if (mockMode) {
        try {
          const value: unknown = JSON.parse(mockText);
          if (!validItems(value))
            throw Error('測試資料格式必須是 [{"json":{...}}]');
          items = value;
        } catch (e) {
          setError(e instanceof Error ? e.message : String(e));
          return;
        }
      } else if (kind === "httpRequest" && upstream.length === 0)
        items = [{ json: {} }];
      else {
        setError(
          "尚未取得上游 INPUT；請先執行 Workflow，或勾選「使用測試輸入」",
        );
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
      const res = await fetchExecution(apiBase, "/steps", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          node: { ...node, data: { ...node.data, config: next } },
          inputItems: items,
        }),
        signal: controller.signal,
      });
      const data = await readExecutionJson(res);
      if (!res.ok) throw Error(data.error || "單節點執行失敗");
      setStepRuns((old) => [...old, data as StepEntry]);
      setSelectedRun(data.id);
      setHidePreviousOutput(false);
      setOutputHandle(kind === "if" ? "true" : "main");
    } catch (e) {
      if (!controller.signal.aborted)
        setError(e instanceof Error ? e.message : String(e));
      else setError("已取消等待單節點執行結果；外部 HTTP 操作可能仍在進行。");
    } finally {
      setRunning(false);
      abort.current = null;
    }
  };
  return (
    <ConditionFieldMapping.Provider value={conditionMapping}>
    <div
      className="nce-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={`${title} 設定`}
    >
      <div className="nce-shell">
        <header className="nce-top">
          <button
            className="nce-back"
            disabled={running || executionBusy}
            onClick={saveClose}
          >
            <img src="/images/editor/node-settings-back.svg" width={24} height={24} alt="" />
            <span>返回畫布</span>
          </button>
          <div className="nce-title">
            <strong>{title}</strong>
            <span>
              {node.data.label} · {node.id.slice(0, 10)}
            </span>
          </div>
          <div className="nce-top-actions">
          <span className="ns-status" aria-live="polite">
            {running || executionBusy
              ? "執行中…"
              : stale || (currentRun && draftChanged)
                ? "待重新測試"
                : currentRun?.status || "尚未執行"}
          </span>
          {running || executionBusy ? (
            <button
              className="nce-stop"
              onClick={() =>
                running ? abort.current?.abort() : onCancelExecution?.()
              }
            >
              <Square size={15} /> 取消執行
            </button>
          ) : (
            <button
              className="nce-execute"
              onClick={() =>
                void (kind === "manualTrigger" ||
                mockMode ||
                (kind === "httpRequest" && upstream.length === 0)
                  ? execute()
                  : executeToHere())
              }
            >
              測試到此節點
            </button>
          )}
          </div>
        </header>
        <div ref={panels.ref}
          className={`nce-columns nce-v31 ${kind === "manualTrigger" ? "nce-columns-trigger" : ""} ${panels.focus ? `nce-focus-${panels.focus}` : ""}`}
          style={kind !== "manualTrigger" ? {gridTemplateColumns: `minmax(0, ${panels.sizes[0]}fr) 5px minmax(0, ${100-panels.sizes[0]-panels.sizes[1]}fr) 5px minmax(0, ${panels.sizes[1]}fr)`} : undefined}
        >
          {kind !== "manualTrigger" && (
            <aside className="nce-input">
              <div className="nce-column-head">
                INPUT <button type="button" className="nce-panel-action" onClick={()=>panels.setFocus(panels.focus === "input" ? null : "input")}>{panels.focus === "input" ? "恢復" : "最大化"}</button>
              </div>
              <div className="nce-input-selectors">
              {allRuns.length > 1 && (
                <select
                  className="nce-run-select"
                  aria-label="節點執行紀錄"
                  value={currentRun?.id || ""}
                  onChange={(e) => {
                    setSelectedRun(e.target.value);
                    setSourceId("");
                    setHidePreviousOutput(false);
                  }}
                >
                  {allRuns.map((r, i) => (
                    <option key={r.id} value={r.id}>
                      第 {i + 1} 次 · {r.status}
                    </option>
                  ))}
                </select>
              )}
              {ancestors.length > 0 && (
                <>
                  <select className="nce-run-select" aria-label="上游節點" value={sourceId}
                    onChange={e => { setSourceId(e.target.value); setSourceRunId(""); setSourcePort("main"); }}>
                    <option value="">實際 INPUT（依執行批次）</option>
                    {ancestors.map(id => <option key={id} value={id}>{nodeLabels[id] || id} · {distances.get(id)} node(s) back</option>)}
                  </select>
                  {sourceRuns.length > 1 && <select className="nce-run-select" aria-label="上游 Run" value={sourceRun?.id || ""} onChange={e => setSourceRunId(e.target.value)}>
                    {sourceRuns.map((r,i) => <option key={r.id} value={r.id}>Run {i+1} of {sourceRuns.length}</option>)}
                  </select>}
                  {ports.length > 1 && <select className="nce-run-select" aria-label="上游輸出端口" value={activePort} onChange={e => setSourcePort(e.target.value)}>{ports.map(p => <option key={p}>{p}</option>)}</select>}
                </>
              )}
              </div>
              {sourceId && (kind === "filter" || kind === "if") && <p className="ns-source">此處僅供查看；請切回實際 INPUT 以映射欄位。</p>}
              {!sourceId && currentRun?.sourceEdgeId && (
                <p className="ns-source" title={`Edge ID: ${currentRun.sourceEdgeId}`}>
                  來源：
                  {nodeLabels[
                    edges.find((e) => e.id === currentRun.sourceEdgeId)
                      ?.source || ""
                  ] || "上一節點"}{" "}
                  · 實際輸入
                </p>
              )}
              {mockMode ? (
                <textarea
                  className="ns-mock"
                  spellCheck={false}
                  aria-label="測試輸入 JSON"
                  value={mockText}
                  onChange={(e) => setMockText(e.target.value)}
                />
              ) : (
                <NodeDataViewer
                  key={`${sourceId}:${sourceRun?.id}:${activePort}:${currentRun?.id}`}
                  preferenceKey={`${workflowId}:${node.id}:input`}
                  allowFieldMapping={!!conditionMapping}
                  items={
                    inputItems && validItems(inputItems) ? inputItems : null
                  }
                  emptyText="沒有上游執行資料；請先執行 Workflow 或使用測試輸入。"
                />
              )}
              <label className="ns-mock-toggle">
                <Checkbox
                  checked={mockMode}
                  onChange={(e) => setMockMode(e.target.checked)}
                />{" "}
                使用測試輸入（不取代真實上游資料）
              </label>
              <div className="nce-footnote">
                Expression：<code>{"{{$json.field}}"}</code>
              </div>
            </aside>
          )}
          {kind !== "manualTrigger" && <div className="nce-panel-divider" role="separator" aria-label="調整 INPUT 面板" aria-orientation="vertical" tabIndex={0} onPointerDown={e=>panels.drag(0,e)} onDoubleClick={panels.reset} onKeyDown={e=>{if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();panels.adjust(0,e.key==='ArrowRight'?2:-2);}}}/>}
          <section className="nce-main">
            <div className="nce-tabs">
              <button
                className={tab === "Parameters" ? "active" : ""}
                onClick={() => setTab("Parameters")}
              >
                Parameters
              </button>
              <button
                className={tab === "Settings" ? "active" : ""}
                onClick={() => setTab("Settings")}
              >
                Settings
              </button>
              {kind !== "httpRequest" && (
                <button className="nce-advanced" onClick={toggleAdvanced}>
                  <Braces size={15} />
                  {jsonMode ? "表單模式" : "進階 JSON"}
                </button>
              )}
            </div>
            <div className="nce-scroll">
              {kind === "httpRequest" ? (
                <HttpRequestEditor
                  workflowId={workflowId}
                  nodeId={node.id}
                  embedded
                  onClose={() => {}}
                  initialConfig={config}
                  activeTab={tab}
                  onConfigChange={(v: HttpConfig) => {
                    setConfig(v as unknown as Config);
                    configRef.current = v as unknown as Config;
                  }}
                />
              ) : jsonMode ? (
                <div className="nce-control">
                  <label>進階設定 JSON</label>
                  <textarea
                    className="nce-json"
                    value={raw}
                    spellCheck={false}
                    onChange={(e) => setRaw(e.target.value)}
                  />
                </div>
              ) : tab === "Settings" ? (
                <div className="nce-message">
                  <CircleHelp size={20} />
                  <div>
                    <strong>執行設定</strong>
                    <p>此節點使用後端工作流程引擎的預設執行規則。</p>
                  </div>
                </div>
              ) : (
                <>
                  <div className="nce-description">
                    {help[kind] || "設定節點參數。"}
                  </div>
                  {kind === "manualTrigger" && (
                    <ManualTriggerSettings
                      initialText={initialText}
                      onChange={setInitialText}
                      onReset={() => setInitialText("[{}]")}
                    />
                  )}
                  {kind === "filter" && (
                    <FilterSettings config={config} onChange={update} />
                  )}
                  {kind === "if" && (
                    <IfSettings config={config} onChange={update} />
                  )}
                  {kind === "set" && (
                    <SetSettings config={config} onChange={update} />
                  )}
                  {kind === "sort" && (
                    <SortSettings config={config} onChange={update} />
                  )}
                  {kind === "limit" && (
                    <LimitSettings config={config} onChange={update} />
                  )}
                  {kind === "output" && <OutputSettings />}
                </>
              )}
              {autoSave.error && (
                <p role="alert" className="nce-error-banner">
                  {autoSave.error}
                </p>
              )}
              {autoSave.status && (
                <p role="status" className="nce-save-notice">
                  {autoSave.status}
                </p>
              )}
            </div>
          </section>
          {kind !== "manualTrigger" && <div className="nce-panel-divider" role="separator" aria-label="調整 OUTPUT 面板" aria-orientation="vertical" tabIndex={0} onPointerDown={e=>panels.drag(1,e)} onDoubleClick={panels.reset} onKeyDown={e=>{if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();panels.adjust(1,e.key==='ArrowLeft'?2:-2);}}}/>}
          <aside className="nce-output">
            <div className="nce-column-head">
              OUTPUT {kind === "output" ? "(終點接收資料)" : ""}{" "}
              <span>
                {currentRun?.durationMs ?? "—"} ms ·{" "}
                {currentRun?.status || "未執行"}
              </span>
              <button type="button" className="nce-panel-action" onClick={()=>panels.setFocus(panels.focus === "output" ? null : "output")}>{panels.focus === "output" ? "恢復" : "最大化"}</button>
            </div>
            {allRuns.length > 1 && <select className="nce-run-select" aria-label="OUTPUT Run" value={currentRun?.id || ""} onChange={e => { setSelectedRun(e.target.value); setSourceId(""); setHidePreviousOutput(false); }}>
              {allRuns.map((r,i) => <option key={r.id} value={r.id}>{i+1} of {allRuns.length} ({r.inputItems.length} input items) · {r.status}</option>)}
            </select>}
            <div className="nce-output-messages">
            {(error || executionError) && (
              <p role="alert" className="nce-error-banner">
                {error || executionError}
              </p>
            )}
            {currentRun?.error && currentRun.error !== (error || executionError) && (
              <p role="alert" className="nce-error-banner">
                {currentRun.error}
              </p>
            )}
            {currentRun?.httpResponses?.map((r, i) => (
              <p className="ns-http-response" key={i}>
                HTTP {r.statusCode} {r.statusText} · {r.durationMs} ms ·{" "}
                {(r.responseBytes / 1024).toFixed(1)} KB{" "}
                {(currentRun?.httpResponses?.length ?? 0) > 1
                  ? `（第 ${i + 1} 次請求）`
                  : ""}
              </p>
            ))}
            </div>
            {kind === "filter" && <div className="ns-port">
              <button className={outputHandle !== "discarded" ? "active" : ""} onClick={() => setOutputHandle("main")}>Kept ({outputPort.main?.length || 0})</button>
              <button className={outputHandle === "discarded" ? "active" : ""} onClick={() => setOutputHandle("discarded")}>Discarded ({outputPort.discarded?.length || 0})</button>
            </div>}
            {kind === "if" && (
              <div className="ns-port">
                <button
                  className={outputHandle === "true" ? "active" : ""}
                  onClick={() => setOutputHandle("true")}
                >
                  True ({outputPort.true?.length || 0})
                </button>
                <button
                  className={outputHandle === "false" ? "active" : ""}
                  onClick={() => setOutputHandle("false")}
                >
                  False ({outputPort.false?.length || 0})
                </button>
              </div>
            )}
            {kind === "filter" &&
              currentRun?.status === "success" &&
              currentRun.inputItems.length > 0 &&
              (currentRun.outputItemsByPort.main || []).length === 0 && (
                <p role="status" className="nce-filter-hint">
                  Filter
                  已執行成功，但全部資料都未通過條件。請檢查條件欄位與左側 INPUT
                  的 JSON 欄位是否一致。可用欄位：
                  {Object.keys(
                    (currentRun.inputItems[0] as ViewerItem)?.json || {},
                  ).join("、") || "（空物件）"}
                  。
                </p>
              )}
            {kind === "httpRequest" &&
              currentRun &&
              currentRun.inputItems.length > 1 && (
                <p className="nce-filter-hint">
                  此 HTTP 節點預設對每個輸入 Item 分別發送請求。本次輸入{" "}
                  {currentRun.inputItems.length} Items，可能發出多次 HTTP 請求。
                </p>
              )}
            <NodeDataViewer
              key={`${currentRun?.id ?? "pending"}:${outputHandle}`}
              preferenceKey={`${workflowId}:${node.id}:output`}
              items={currentRun?.status === "success" ? showingOutput : null}
              emptyText={
                running || executionBusy
                  ? "節點正在執行…"
                  : error || executionError || currentRun?.status === "failed"
                    ? "本次執行未取得有效結果；請查看錯誤訊息。"
                    : targetStatus === "success"
                      ? "此次沒有資料抵達此節點。"
                      : targetStatus === "cancelled"
                        ? "本次執行已取消。"
                        : kind === "manualTrigger"
                          ? "按「測試到此節點」查看初始資料。"
                          : "按「測試到此節點」查看結果。"
              }
            />
          </aside>
        </div>
      </div>
    </div>
    </ConditionFieldMapping.Provider>
  );
}
