import { Webhook } from "lucide-react";
import { getPreferences } from "../../../preferences/preferences";
import { t } from "../../../preferences/translations";
import type { NodeDefinition } from "../nodeDefinition";
import { WebhookSettings } from "./TriggerSettings";

// Activation, credentials and execution state belong to the server, never to a shared node.
export const webhookTriggerDefinition: NodeDefinition = {
  isTrigger: true,
  toolTag: "TRIGGER",
  inputHandles: [],
  outputHandles: ["main"],
  kind: "webhookTrigger",
  name: "Webhook Trigger",
  displayName: "Webhook",
  runLabel: "Webhook Trigger",
  creationLabel: "Webhook Trigger",
  icon: "webhookTrigger",
  Icon: Webhook,
  toolOrder: 0.1,
  get description() { return t(getPreferences().language, "triggerActivationHelp"); },
  get toolName() { return t(getPreferences().language, "nodeWebhookTrigger"); },
  get toolSummary() { return t(getPreferences().language, "nodeWebhookTriggerSummary"); },
  defaultConfig: () => ({ method: "POST" }),
  initializeConfig: config => ({ method: "POST", ...config }),
  prepareConfig(config) {
    if (Object.keys(config).some(key => key !== "method"))
      return { config, error: t(getPreferences().language, "triggerExtraFields") };
    return config.method === "GET" || config.method === "POST"
      ? { config }
      : { config, error: t(getPreferences().language, "triggerMethodInvalid") };
  },
  Settings: WebhookSettings,
};
