import { RotateCcw } from "lucide-react";
import { useId } from "react";
import { usePreferences } from "../../../preferences/preferences";
import { t } from "../../../preferences/translations";
import type { Config } from "./httpRequestTypes";

export default function HttpRequestNodeSettings({ config, update, onReset }: {
  config: Config;
  update: (patch: Partial<Config>) => void;
  onReset: () => void;
}) {
  const { language } = usePreferences();
  const timeoutId = useId();
  return <>
    <h3>{t(language, "httpNodeSettings")}</h3>
    <label htmlFor={timeoutId}>{t(language, "httpTimeoutMs")}</label>
    <input id={timeoutId} type="number" min={1000} max={60000} value={config.timeout} onChange={(event) => update({ timeout: Number(event.target.value) })} />
    <p className="hint">{t(language, "httpSettingsHint")}</p>
    <button type="button" className="add" onClick={onReset}><RotateCcw size={15} /> {t(language, "httpResetYouBike")}</button>
  </>;
}
