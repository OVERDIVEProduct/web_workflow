import { usePreferences } from "../../../preferences/preferences";
import { t } from "../../../preferences/translations";
import MappingTarget from "../shared/MappingTarget";
type Config = Record<string, unknown>;

export default function LimitSettings({ config, onChange }: {
  config: Config;
  onChange: (patch: Config) => void;
}) {
  const { language } = usePreferences();
  return (
    <>
      <div className="nce-section-head">
        <h3>{t(language, "workflowNodeLimit")}</h3>
      </div>
      <div className="nce-control">
        <label>{t(language, "limitMaxItems")}</label>
        <MappingTarget label={t(language, "limitMaxItems")} kind="count" clearValue={()=>""} value={config.count ?? 10} fromMapping={m=>m.value} onChange={count=>onChange({count})}>
        <input
          aria-label={t(language, "limitMaxItems")} type="number"
          min={0}
          step={1}
          value={String(config.count ?? 10)}
          onChange={(e) =>
            onChange({
              count:
                e.target.value === ""
                  ? ""
                  : Number(e.target.value),
            })
          }
        />
        </MappingTarget>
      </div>
      <div className="nce-control">
        <label>{t(language, "limitKeep")}</label>
        <select
          value={String(config.position || "first")}
          onChange={(e) => onChange({ position: e.target.value })}
        >
          <option value="first">{t(language, "limitFirst")}</option>
          <option value="last">{t(language, "limitLast")}</option>
        </select>
      </div>
    </>
  );
}
