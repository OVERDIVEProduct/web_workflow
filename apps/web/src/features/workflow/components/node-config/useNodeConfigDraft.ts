import { useRef, useState } from "react";
import type { WorkflowNode } from "../../types/workflow";
import { getNodeDefinition } from "../../nodes/registry";
import { invalidFieldValue } from "../../nodes/shared/FieldValue";
import { useNodeConfigAutoSave } from "../useNodeConfigAutoSave";
import type { ConfigChange } from "../NodeConfigEditor";

type Config = Record<string, unknown>;

function createConfig(node: WorkflowNode): Config {
  const definition = getNodeDefinition(node.type);
  return definition?.initializeConfig({ ...(node.data.config || {}) }) ?? { ...(node.data.config || {}) };
}

export function useNodeConfigDraft({
  node, readOnly,
  onChange,
  onError,
}: {
  node: WorkflowNode;
  readOnly: boolean;
  onChange: (changes: ConfigChange[], defaults: Config) => Config;
  onError: (message: string) => void;
}) {
  const [config, setConfig] = useState<Config>(() => createConfig(node));
  const configRef = useRef(config);
  configRef.current = config;
  const [initialText, setInitialText] = useState(() => JSON.stringify(config.initialItems ?? [{}], null, 2));
  const [jsonMode, setJsonMode] = useState(false);
  const [raw, setRaw] = useState("");
  const appliedForm = useRef({ config, initialText });
  const appliedConfig = useRef(config);
  const expectedConfig = useRef<Config>({ ...node.data.config });
  const definition = getNodeDefinition(node.type);

  const update = (patch: Config) => {
    setConfig((current) => ({ ...current, ...patch }));
    onError("");
  };

  const prepareConfig = () => {
    let next = configRef.current;
    if (jsonMode) {
      const parsed: unknown = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
        throw Error("設定必須是 JSON 物件");
      next = parsed as Config;
    } else if (node.type === "manualTrigger") {
      next = { ...next, initialItems: JSON.parse(initialText) };
    }
    const prepared = definition?.prepareConfig(next);
    if (prepared?.error) throw Error(prepared.error);
    return prepared?.config ?? next;
  };

  const draftChanged = jsonMode
    ? raw !== JSON.stringify(appliedForm.current.config, null, 2)
    : JSON.stringify(config) !== JSON.stringify(appliedForm.current.config) ||
      (node.type === "manualTrigger" && initialText !== appliedForm.current.initialText);

  const autoSave = useNodeConfigAutoSave(
    JSON.stringify([config, jsonMode, raw, initialText]),
    draftChanged && !readOnly,
    () => {
      try { return { value: prepareConfig() }; }
      catch (cause) { return { error: cause instanceof Error ? cause.message : String(cause) }; }
    },
    (next) => {
      if (readOnly) throw Error("節點目前唯讀。");
      const previous = appliedConfig.current;
      const keys = new Set([...Object.keys(previous), ...Object.keys(next)]);
      const changes = [...keys]
        .filter((key) => JSON.stringify(previous[key]) !== JSON.stringify(next[key]))
        .map((key) => ({ key, expected: expectedConfig.current[key], value: next[key] }));
      const missingDefaults = Object.fromEntries(Object.entries(next).filter(([key]) => !Object.hasOwn(expectedConfig.current, key)));
      const merged = onChange(changes, missingDefaults);
      for (const key of new Set([...Object.keys(missingDefaults), ...changes.map((change) => change.key)])) {
        if (JSON.stringify(merged[key]) === JSON.stringify(next[key])) expectedConfig.current[key] = merged[key];
      }
      appliedConfig.current = next;
      appliedForm.current = { config: jsonMode ? next : config, initialText };
      return merged;
    },
  );

  const toggleAdvanced = () => {
    if (!jsonMode) {
      const entries = [
        ...(Array.isArray(config.conditions) ? config.conditions : []),
        ...(Array.isArray(config.fields) ? config.fields : []),
      ];
      if (entries.some((entry) => entry?.value === invalidFieldValue)) return;
      if ((node.type === "filter" || node.type === "if") && Array.isArray(config.conditions) &&
          config.conditions.some((rule) => rule?.left?.kind === "invalid" || rule?.right?.kind === "invalid")) {
        onError("請先修正無效的條件值。");
        return;
      }
      let current = config;
      if (node.type === "manualTrigger") {
        try { current = { ...config, initialItems: JSON.parse(initialText) }; }
        catch { return; }
      }
      setRaw(JSON.stringify(current, null, 2));
      setJsonMode(true);
      onError("");
      return;
    }
    try {
      const next: unknown = JSON.parse(raw);
      if (!next || typeof next !== "object" || Array.isArray(next)) throw Error("設定必須是 JSON 物件");
      if (Object.hasOwn(next, "conditionVersion")) {
        const prepared = definition?.prepareConfig(next as Config);
        if (prepared?.error) throw Error(prepared.error);
      }
      setConfig(next as Config);
      if (node.type === "manualTrigger") setInitialText(JSON.stringify((next as Config).initialItems ?? [{}], null, 2));
      setJsonMode(false);
      onError("");
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : "JSON 格式錯誤");
    }
  };

  return { config, setConfig, configRef, initialText, setInitialText, jsonMode, setJsonMode, raw, setRaw, draftChanged, autoSave, update, toggleAdvanced, prepareConfig };
}
