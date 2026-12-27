import { useId, useMemo } from "react";
import { nextScheduleAt } from "../../../../../../../packages/shared/src/triggerSchedule.js";
import { usePreferences } from "../../../preferences/preferences";
import { t } from "../../../preferences/translations";
import type { NodeSettingsProps } from "../nodeDefinition";

const frequencies = [
  ["minutes", "triggerMinutes"], ["hours", "triggerHours"], ["daily", "triggerDaily"],
  ["weekly", "triggerWeekly"], ["monthly", "triggerMonthly"],
] as const;

export function ScheduleSettings({ config, onChange }: NodeSettingsProps) {
  const { language } = usePreferences();
  const id = useId();
  const frequency = config.frequency;
  const zoneNames = useMemo(() => ["UTC", ...(Intl.supportedValuesOf?.("timeZone") ?? ["Asia/Taipei"])], []);
  const weekday = useMemo(() => new Intl.DateTimeFormat(language, { weekday: "long", timeZone: "UTC" }), [language]);
  // A draft preview is independent of the enabled schedule's server-side next run.
  const preview = useMemo(() => {
    try {
      const date = new Date(nextScheduleAt(config, Date.now())).toLocaleString(language, {
        timeZone: String(config.timeZone), dateStyle: "medium", timeStyle: "long",
      });
      return t(language, "triggerFirstRun", { date });
    } catch {
      return null;
    }
  }, [config, language]);

  return <>
    <div className="nce-control">
      <label htmlFor={id + "-frequency"}>{t(language, "triggerFrequency")}</label>
      <select id={id + "-frequency"} className="nce-field-control" value={String(frequency)}
        onChange={event => onChange({ frequency: event.target.value })}>
        {frequencies.map(([value, key]) => <option key={value} value={value}>{t(language, key)}</option>)}
      </select>
    </div>
    {frequency === "minutes" || frequency === "hours" ? <div className="nce-control">
      <label htmlFor={id + "-interval"}>{t(language, frequency === "minutes" ? "triggerEveryMinutes" : "triggerEveryHours")}</label>
      <input id={id + "-interval"} className="nce-field-control" type="number" min={1} step={1}
        value={String(config.interval ?? "")}
        onChange={event => onChange({ interval: event.target.value === "" ? "" : event.target.valueAsNumber })} />
    </div> : <>
      {frequency === "weekly" && <div className="nce-control">
        <label htmlFor={id + "-weekday"}>{t(language, "triggerWeekday")}</label>
        <select id={id + "-weekday"} className="nce-field-control" value={String(config.weekday)}
          onChange={event => onChange({ weekday: Number(event.target.value) })}>
          {[1, 2, 3, 4, 5, 6, 0].map(day => <option key={day} value={day}>
            {weekday.format(Date.UTC(2023, 0, 1 + day))}
          </option>)}
        </select>
      </div>}
      {frequency === "monthly" && <div className="nce-control">
        <label htmlFor={id + "-day"}>{t(language, "triggerDayOfMonth")}</label>
        <input id={id + "-day"} className="nce-field-control" type="number" min={1} max={31} step={1}
          value={String(config.dayOfMonth ?? "")}
          onChange={event => onChange({ dayOfMonth: event.target.value === "" ? "" : event.target.valueAsNumber })} />
        <small>{t(language, "triggerMonthSkip")}</small>
      </div>}
      <div className="nce-control">
        <label htmlFor={id + "-time"}>{t(language, "triggerTime")}</label>
        <input id={id + "-time"} className="nce-field-control" type="time" step={60}
          value={String(config.time ?? "")} onChange={event => onChange({ time: event.target.value })} />
      </div>
    </>}
    <div className="nce-control">
      <label htmlFor={id + "-zone"}>{t(language, "triggerTimeZone")}</label>
      <input id={id + "-zone"} className="nce-field-control" list={id + "-zones"} autoComplete="off"
        value={String(config.timeZone ?? "")} onChange={event => onChange({ timeZone: event.target.value })} />
      <datalist id={id + "-zones"}>{zoneNames.map(zone => <option key={zone} value={zone} />)}</datalist>
    </div>
    {preview && <p className="nce-description" aria-live="polite">{preview}</p>}
  </>;
}
