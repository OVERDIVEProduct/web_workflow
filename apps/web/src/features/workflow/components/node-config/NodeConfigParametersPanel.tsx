import { Braces, CircleHelp } from "lucide-react";
import HttpRequestEditor, { type Config as HttpConfig } from "../../nodes/httpRequest/HttpRequestEditor";
import ManualTriggerSettings from "../../nodes/manualTrigger/ManualTriggerSettings";
import type { WorkflowNode } from "../../types/workflow";
import { getNodeDefinition } from "../../nodes/registry";

type Config = Record<string, unknown>;
type Props = {
  kind: string;
  node: WorkflowNode;
  workflowId: string;
  config: Config;
  onConfigChange: (config: Config, replace?: boolean) => void;
  initialText: string;
  onInitialTextChange: (value: string) => void;
  tab: "Parameters" | "Settings";
  onTabChange: (tab: "Parameters" | "Settings") => void;
  jsonMode: boolean;
  raw: string;
  onRawChange: (value: string) => void;
  onToggleAdvanced: () => void;
  error: string;
  saveStatus: string;
};

export default function NodeConfigParametersPanel(props: Props) {
  const {
    kind, node, workflowId, config, onConfigChange, initialText,
    onInitialTextChange, tab, onTabChange, jsonMode, raw, onRawChange,
    onToggleAdvanced, error, saveStatus,
  } = props;
  const definition = getNodeDefinition(kind);
  const Settings = definition?.Settings;
  return (
    <section className="nce-main">
      <div className="nce-tabs">
        <button className={tab === "Parameters" ? "active" : ""} onClick={() => onTabChange("Parameters")}>Parameters</button>
        <button className={tab === "Settings" ? "active" : ""} onClick={() => onTabChange("Settings")}>Settings</button>
        {kind !== "httpRequest" && <button className="nce-advanced" onClick={onToggleAdvanced}><Braces size={15} />{jsonMode ? "表單模式" : "進階 JSON"}</button>}
      </div>
      <div className="nce-scroll">
        {kind === "httpRequest" ? <HttpRequestEditor workflowId={workflowId} nodeId={node.id} embedded onClose={() => {}} initialConfig={config} activeTab={tab} onConfigChange={(value: HttpConfig) => onConfigChange(value as unknown as Config, true)} />
          : jsonMode ? <div className="nce-control"><label>進階設定 JSON</label><textarea className="nce-json nce-field-control" value={raw} spellCheck={false} onChange={(event) => onRawChange(event.target.value)} /></div>
          : tab === "Settings" ? <div className="nce-message"><CircleHelp size={20} /><div><strong>執行設定</strong><p>此節點使用後端工作流程引擎的預設執行規則。</p></div></div>
          : <>
            <div className="nce-description">{definition?.description || "設定節點參數。"}</div>
            {kind === "manualTrigger" ? <ManualTriggerSettings initialText={initialText} onChange={onInitialTextChange} onReset={() => onInitialTextChange("[{}]")} />
              : Settings && <Settings config={config} onChange={onConfigChange} />}
          </>}
        {error && <p role="alert" className="nce-error-banner">{error}</p>}
        {saveStatus && <p role="status" className="nce-save-notice">{saveStatus}</p>}
      </div>
    </section>
  );
}
