import { useLayoutEffect, useRef } from "react";
import { Braces, CircleHelp } from "lucide-react";
import HttpRequestEditor, { type Config as HttpConfig } from "../../nodes/httpRequest/HttpRequestEditor";
import ManualTriggerSettings from "../../nodes/manualTrigger/ManualTriggerSettings";
import { DemoPrivateFields } from "../../demo/DemoPrivateFields";
import DiscordSettings from "../../nodes/discord/DiscordSettings";
import type { DiscordSelection } from "../../nodes/discord/DiscordConnection";
import type { DiscordConfig } from "../../../../../../../packages/shared/src/discordMessage.js";
import type { WorkflowNode } from "../../types/workflow";
import { getNodeDefinition, getNodeNamePlaceholder } from "../../nodes/registry";
import { usePreferences } from "../../../preferences/preferences";
import { t, type TranslationKey } from "../../../preferences/translations";

type Config = Record<string, unknown>;
type Props = {
  apiBase: string;
  discordBoardId?: string;
  onDiscordConnection: (selection?: DiscordSelection) => void;
  readOnly: boolean;
  kind: string;
  node: WorkflowNode;
  onNodeLabelChange: (label: string) => void;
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
  const { language } = usePreferences();
  const {
    kind, node, workflowId, config, onConfigChange, initialText,
    onInitialTextChange, tab, onTabChange, jsonMode, raw, onRawChange,
    onToggleAdvanced, error, saveStatus,
  } = props;
  // Node plug-ins render different native controls, including dynamic field rows.
  // Scope the UI restriction to the form so tabs and result viewers stay usable.
  const form = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const root = form.current;
    if (!root || !props.readOnly) return;
    const restrict = () => {
      root.querySelectorAll("input,textarea,button,select,[contenteditable=true]").forEach(field => {
        if (field instanceof HTMLTextAreaElement || (field instanceof HTMLInputElement &&
          !["checkbox", "radio", "range", "color", "file", "button", "submit", "reset"].includes(field.type))) {
          if (!field.readOnly) field.readOnly = true;
        } else if (field instanceof HTMLButtonElement || field instanceof HTMLInputElement || field instanceof HTMLSelectElement) {
          if (!field.disabled) field.disabled = true;
        } else if (field instanceof HTMLElement) field.contentEditable = "false";
      });
    };
    restrict();
    const observer = new MutationObserver(restrict);
    observer.observe(root, { childList: true, subtree: true, attributeFilter: ["disabled", "readonly", "contenteditable"] });
    return () => observer.disconnect();
  }, [props.readOnly]);
  const definition = getNodeDefinition(kind);
  const descriptionKey: Partial<Record<string, TranslationKey>> = {
    manualTrigger: "nodeManualTriggerSummary", httpRequest: "nodeHttpRequestSummary",
    filter: "nodeFilterSummary", if: "nodeIfSummary", set: "nodeSetSummary",
    sort: "nodeSortSummary", limit: "nodeLimitSummary", splitOut: "nodeSplitOutSummary",
    output: "nodeOutputSummary",
  };
  const Settings = definition?.Settings;
  return (
    <section className="nce-main">
      {kind === "discord" ? <div className="nce-tabs discord-heading">
        <img src="/images/editor/node-discord.svg" width={22} height={22} alt="" />
        {t(language, "nodeDiscord")}
      </div> : <div className="nce-tabs">
        <button className={tab === "Parameters" ? "active" : ""} onClick={() => onTabChange("Parameters")}>{t(language, "workflowParameters")}</button>
        <button className={tab === "Settings" ? "active" : ""} onClick={() => onTabChange("Settings")}>{t(language, "workflowSettings")}</button>
        {kind !== "httpRequest" && (
          <button className="nce-advanced" onClick={onToggleAdvanced}>
            <Braces size={15} />
            {t(language, jsonMode ? "workflowFormMode" : "workflowAdvancedJson")}
          </button>
        )}
      </div>}
      {kind === "discord" && (
        <div className="nce-scroll">
          <DiscordSettings
            apiBase={props.apiBase}
            boardId={props.discordBoardId}
            readOnly={props.readOnly}
            config={config as DiscordConfig}
            onChange={onConfigChange}
            onConnection={props.onDiscordConnection}
          />
        </div>
      )}
      <div ref={form} key={String(props.readOnly)} className="nce-scroll">
        <div className="nce-control">
          <label htmlFor="workflow-node-label">{t(language, "workflowNodeName")}</label>
          <input
            id="workflow-node-label"
            className="nce-field-control"
            value={node.data.label}
            placeholder={getNodeNamePlaceholder(kind, language)}
            readOnly={props.readOnly}
            onChange={(event) => props.onNodeLabelChange(event.target.value)}
          />
        </div>
        {kind === "webhookTrigger" && !props.readOnly && <DemoPrivateFields kind="hook" />}
        {kind === "httpRequest" ? (
          <HttpRequestEditor
            workflowId={workflowId}
            nodeId={node.id}
            embedded
            onClose={() => {}}
            initialConfig={config}
            activeTab={tab}
            onConfigChange={(value: HttpConfig) =>
              onConfigChange(value as unknown as Config, true)
            }
          />
        ) : kind === "discord" ? null : jsonMode ? (
          <div className="nce-control">
            <label>{t(language, "workflowAdvancedJson")}</label>
            <textarea
              className="nce-json nce-field-control"
              value={raw}
              spellCheck={false}
              onChange={(event) => onRawChange(event.target.value)}
            />
          </div>
        ) : tab === "Settings" ? (
          <div className="nce-message">
            <CircleHelp size={20} />
            <div>
              <strong>{t(language, "workflowExecutionSettings")}</strong>
              <p>{t(language, "workflowDefaultExecutionSettings")}</p>
            </div>
          </div>
        ) : (
          <>
            <div className="nce-description">{descriptionKey[kind] ? t(language, descriptionKey[kind]!) : (language === "zh-TW" ? definition?.description || "設定節點參數。" : "Configure node parameters.")}</div>
            {kind === "manualTrigger" ? <ManualTriggerSettings initialText={initialText} onChange={onInitialTextChange} onReset={() => onInitialTextChange("[{}]")} />
              : Settings && <Settings config={config} onChange={onConfigChange} />}
          </>
        )}
        {error && <p role="alert" className="nce-error-banner">{error}</p>}
        {saveStatus && <p role="status" className="nce-save-notice">{saveStatus}</p>}
      </div>
    </section>
  );
}
