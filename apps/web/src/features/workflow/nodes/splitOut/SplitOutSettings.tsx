import { usePreferences } from "../../../preferences/preferences";
import { t } from "../../../preferences/translations";
import MappingTarget from "../shared/MappingTarget";
import Checkbox from "../../../../components/ui/Checkbox";
import type { NodeConfig, NodeSettingsProps } from "../nodeDefinition";

export default function SplitOutSettings({ config, onChange }: NodeSettingsProps) {
  const { language } = usePreferences();
  return (
    <>
      <div className="nce-section-head">
        <h3>{t(language, "splitTitle")}</h3>
        <span>{t(language, "splitDescription")}</span>
      </div>
      <div className="nce-control">
        <label htmlFor="split-out-field-path">{t(language, "splitPath")}</label>
        <MappingTarget label={t(language, "splitPath")} kind="arrayPath" clearValue={()=>""} value={String(config.fieldPath ?? config.field ?? "")} fromMapping={m=>String(m.value)} onChange={fieldPath=>onChange({fieldPath})}>
        <input
          id="split-out-field-path"
          placeholder={t(language, "splitPlaceholder")}
          value={String(config.fieldPath ?? config.field ?? "")}
          onChange={(event) => onChange({ fieldPath: event.target.value } satisfies NodeConfig)}
        />
        </MappingTarget>
      </div>
      <label className="nce-check">
        <Checkbox
          checked={config.includeOtherFields !== false}
          onChange={(event) => onChange({ includeOtherFields: event.target.checked })}
        />{" "}
        {t(language, "splitKeep")}
      </label>
      <p className="nce-footnote">{t(language, "splitHint")}</p>
    </>
  );
}
