import { defaultDiscordConfig, getDiscordMentionMode, validateDiscordConfig } from "../../../../../../../packages/shared/src/discordMessage.js";
import { getPreferences } from "../../../preferences/preferences";
import { t } from "../../../preferences/translations";
import type { NodeDefinition } from "../nodeDefinition";
import { discordErrorKey } from "./discordErrors";

export const discordDefinition: NodeDefinition = {
  kind: "discord",
  name: "Discord",
  displayName: "Discord",
  runLabel: "Discord",
  creationLabel: "Discord",
  toolTag: "ACTION",
  get toolName() { return t(getPreferences().language, "nodeDiscord"); },
  get toolSummary() { return t(getPreferences().language, "discordNodeDescription"); },
  get description() { return t(getPreferences().language, "discordNodeDescription"); },
  toolOrder: 1.1,
  icon: "discord",
  inputHandles: ["input"],
  outputHandles: ["main"],
  defaultConfig() {
    const { language } = getPreferences();
    // Store the selected language at creation. Opening another member's node never rewrites the message.
    return { ...defaultDiscordConfig, title: t(language, "discordDefaultTitle"), content: t(language, "discordDefaultContent") };
  },
  // Older boards store member references without an explicit audience.
  initializeConfig: config => ({ ...defaultDiscordConfig, ...config, mentionMode: getDiscordMentionMode(config) }),
  prepareConfig(config) {
    const code = validateDiscordConfig(config);
    return code
      ? { config, error: t(getPreferences().language, discordErrorKey(code) ?? "discordInvalidConfig") }
      : { config };
  },
};
