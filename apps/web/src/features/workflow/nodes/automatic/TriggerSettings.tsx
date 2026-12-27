import { useId } from "react";
import { usePreferences } from "../../../preferences/preferences";
import { t } from "../../../preferences/translations";
import type { NodeSettingsProps } from "../nodeDefinition";

export function WebhookSettings({ config, onChange }: NodeSettingsProps) {
  const { language } = usePreferences();
  const id = useId();
  return <div className="nce-control">
    <label htmlFor={id}>{t(language, "triggerMethod")}</label>
    <select id={id} className="nce-field-control" value={String(config.method)}
      onChange={event => onChange({ method: event.target.value })}>
      <option>GET</option>
      <option>POST</option>
    </select>
    <small>{t(language, "triggerPayload")}</small>
  </div>;
}
