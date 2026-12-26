import { CalendarClock } from "lucide-react";
import { nextScheduleAt } from "../../../../../../../packages/shared/src/triggerSchedule.js";
import { getPreferences } from "../../../preferences/preferences";
import { t } from "../../../preferences/translations";
import type { NodeDefinition } from "../nodeDefinition";
import { ScheduleSettings } from "./ScheduleSettings";

const scheduleDefaults = {
  frequency: "minutes", interval: 15, timeZone: "Asia/Taipei",
  time: "09:00", weekday: 1, dayOfMonth: 1,
};

export const scheduleTriggerDefinition: NodeDefinition = {
  isTrigger: true,
  toolTag: "TRIGGER",
  inputHandles: [],
  outputHandles: ["main"],
  kind: "scheduleTrigger",
  name: "Schedule Trigger",
  get displayName() { return t(getPreferences().language, "nodeScheduleShort"); },
  get runLabel() { return t(getPreferences().language, "nodeScheduleTrigger"); },
  get creationLabel() { return t(getPreferences().language, "nodeScheduleTrigger"); },
  icon: "scheduleTrigger",
  Icon: CalendarClock,
  toolOrder: 0.2,
  get description() { return t(getPreferences().language, "scheduleActivationHelp"); },
  get toolName() { return t(getPreferences().language, "nodeScheduleTrigger"); },
  get toolSummary() { return t(getPreferences().language, "nodeScheduleTriggerSummary"); },
  defaultConfig: () => ({ ...scheduleDefaults }),
  initializeConfig: config => ({ ...scheduleDefaults, ...config }),
  prepareConfig(config) {
    if (Object.keys(config).some(key => !Object.hasOwn(scheduleDefaults, key)))
      return { config, error: t(getPreferences().language, "scheduleExtraFields") };
    try {
      nextScheduleAt(config, Date.now());
      return { config: { ...scheduleDefaults, ...config } };
    } catch {
      return { config, error: t(getPreferences().language, "triggerCalendarInvalid") };
    }
  },
  Settings: ScheduleSettings,
};
