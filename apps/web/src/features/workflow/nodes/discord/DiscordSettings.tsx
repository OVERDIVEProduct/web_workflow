import { useContext, useRef, useState } from "react";
import { Image, Type } from "lucide-react";
import { discordTemplates } from "../../../../../../../packages/shared/src/discordTemplates.js";
import { containsDiscordWebhook, getDiscordMentionMode, isDiscordBroadcast, type DiscordConfig } from "../../../../../../../packages/shared/src/discordMessage.js";
import Checkbox from "../../../../components/ui/Checkbox";
import { usePreferences } from "../../../preferences/preferences";
import { t, type TranslationKey } from "../../../preferences/translations";
import { ConditionFieldMapping, type InputFieldReference } from "../shared/conditionFieldMapping";
import { mapParameter } from "../shared/parameterMapping";
import DiscordConnection, { type DiscordSelection } from "./DiscordConnection";
import { DemoPrivateFields, useDemoInputs } from "../../demo/DemoPrivateFields";
import "./discord.css";

const templateLabels = {
  live: "discordTemplateLive",
  commute: "discordTemplateCommute",
  highOrder: "discordTemplateHighOrder",
  stock: "discordTemplateStock",
  signup: "discordTemplateSignup",
  incident: "discordTemplateIncident",
} as const satisfies Record<keyof typeof discordTemplates, TranslationKey>;

type Props = {
  apiBase: string;
  boardId?: string;
  readOnly: boolean;
  config: DiscordConfig;
  onChange: (patch: Partial<DiscordConfig>) => void;
  onConnection: (selection?: DiscordSelection) => void;
};

export default function DiscordSettings({ apiBase, boardId, readOnly, config, onChange, onConnection }: Props) {
  const { language } = usePreferences();
  const demo = useDemoInputs();
  const mapping = useContext(ConditionFieldMapping);
  const [error, setError] = useState<TranslationKey>();
  const [template, setTemplate] = useState("");
  const title = useRef<HTMLInputElement>(null);
  const content = useRef<HTMLTextAreaElement>(null);
  const mentionMode = getDiscordMentionMode(config);
  const broadcast = isDiscordBroadcast(mentionMode);

  function update(field: "title" | "content" | "imageUrl", text: string) {
    if (readOnly) return;
    if (containsDiscordWebhook(text)) {
      setError("discordWebhookNotAllowed");
      return;
    }
    setError(undefined);
    onChange({ [field]: text });
  }

  function insert(field: "title" | "content", reference?: InputFieldReference | null) {
    const input = field === "title" ? title.current : content.current;
    if (!input || !reference || readOnly) return;
    if (reference.source && !reference.source.directInput) return setError("discordDirectOnly");
    // A direct upstream key is evaluated for each input item, never as a $node expression.
    const result = mapParameter({ ...reference, source: undefined }, "httpValue");
    if (!result.ok || typeof result.mapped.value !== "string") return setError("discordInvalidTemplate");
    const value = config[field];
    const text = result.mapped.value;
    const start = input.selectionStart ?? value.length;
    const next = value.slice(0, start) + text + value.slice(input.selectionEnd ?? start);
    if (next.length > input.maxLength) return setError("discordMessageTooLong");
    update(field, next);
    input.focus();
    requestAnimationFrame(() => input.setSelectionRange(start + text.length, start + text.length));
  }

  return (
    <div className="discord-settings">
      {demo && !readOnly ? <DemoPrivateFields kind="discord" /> : !readOnly && boardId
        ? <DiscordConnection key={boardId} apiBase={apiBase} boardId={boardId} selectedId={config.connectionId}
            memberIds={Array.isArray(config.memberIds) ? config.memberIds : []}
            mentionMode={mentionMode} onConnection={onConnection} onChange={onChange} />
        : <p className="discord-notice">{t(language, readOnly && config.connectionId ? "discordLinked" : "discordForbidden")}</p>}
      {!readOnly && <div className="discord-field">
        <label htmlFor="discord-template">{t(language, "discordTemplates")}</label>
        <div className="discord-row">
          <select id="discord-template" className="nce-field-control" value={template}
            onChange={event => setTemplate(event.target.value)} aria-describedby="discord-template-hint">
            <option value="">{t(language, "discordChooseTemplate")}</option>
            {Object.entries(templateLabels).map(([key, label]) =>
              <option key={key} value={key}>{t(language, label)}</option>)}
          </select>
          <button type="button" className="discord-add" disabled={!template} onClick={() => {
            if (!Object.hasOwn(templateLabels, template)) return;
            onChange(discordTemplates[template as keyof typeof discordTemplates]);
            setTemplate("");
            setError(undefined);
          }}>{t(language, "discordApplyTemplate")}</button>
        </div>
        <p id="discord-template-hint">{t(language, "discordTemplateHint")}</p>
      </div>}
      <div className="discord-field">
        <span id="discord-format">{t(language, "discordFormat")}</span>
        <div className="discord-format" role="group" aria-labelledby="discord-format">
          <button type="button" aria-pressed={config.format === "text"} onClick={() => onChange({ format: "text" })}>
            <Type size={16} aria-hidden />{t(language, "discordText")}
          </button>
          <button type="button" aria-pressed={config.format === "embed"} onClick={() => onChange({ format: "embed" })}>
            <Image size={16} aria-hidden />{t(language, "discordEmbed")}
          </button>
        </div>
      </div>
      <label className="discord-field" data-field-drop={mapping?.dragging || undefined}>
        {t(language, "discordTitle")}
        <input className="nce-field-control" ref={title} value={config.title} maxLength={256}
          placeholder={t(language, "discordTitleHint")} onChange={event => update("title", event.target.value)}
          onDragOver={mapping?.over} onDrop={event => insert("title", mapping?.drop(event))} />
      </label>
      <div className="discord-field" data-field-drop={mapping?.dragging || undefined}>
        <div className="discord-row">
          <label htmlFor="discord-content">{t(language, "discordContent")}</label>
          {mapping?.selected && <button type="button" className="discord-add"
            onClick={() => insert("content", mapping.selected)}>{t(language, "discordInsertField")}</button>}
        </div>
        <textarea className="nce-field-control" id="discord-content" ref={content} value={config.content} readOnly={readOnly}
          placeholder={t(language, "discordContentHint")} maxLength={4096} spellCheck={false}
          onChange={event => update("content", event.target.value)}
          onDragOver={mapping?.over} onDrop={event => insert("content", mapping?.drop(event))} />
        {!readOnly && <p>{t(language, "discordDragHint")}</p>}
      </div>
      {error && <p role="alert" className="discord-error">{t(language, error)}</p>}
      <div className="discord-field">
        <label className="discord-option">
          <Checkbox checked={broadcast || config.combine} disabled={broadcast || readOnly || (!!demo && config.combine)}
            onChange={event => onChange({ combine: event.target.checked })} />
          {t(language, demo ? "discordCombine" : "discordCombineBatches")}
        </label>
        {broadcast ? <p>{t(language, "discordCombineRequired")}</p>
          : !config.combine && <p>{t(language, "discordSeparate")}</p>}
      </div>
      <details>
        <summary>{t(language, "discordAdvanced")}</summary>
        {config.format === "embed" && <>
          <label className="discord-field">
            {t(language, "discordImage")}
            <input type="url" className="nce-field-control" autoComplete="off" spellCheck={false}
              maxLength={2048} value={config.imageUrl} placeholder="https://…"
              onChange={event => update("imageUrl", event.target.value)} />
            <p>{t(language, "discordImageHint")}</p>
          </label>
          <label className="discord-option">
            {t(language, "discordColor")}
            <input type="color" value={config.color} onChange={event => onChange({ color: event.target.value })} />
            <code>{config.color}</code>
          </label>
        </>}
        <label className="discord-option">
          <Checkbox checked={config.showRank} onChange={event => onChange({ showRank: event.target.checked })} />
          {t(language, "discordRank")}
        </label>
        <label className="discord-option">
          <Checkbox checked={config.showTime} onChange={event => onChange({ showTime: event.target.checked })} />
          {t(language, "discordTime")}
        </label>
      </details>
    </div>
  );
}
