import { t } from "../../../preferences/translations";
import { getPreferences } from "../../../preferences/preferences";
import { validateConditionConfig } from "../../../../../../../packages/shared/src/conditionConfig.js";
import { invalidFieldValue } from "./FieldValue";
import { fieldPath } from "./fieldPath";
import { conditionValidationMessage } from "./conditionInput";
import { needsValue, type Rule } from "./ConditionEditor";
import type { NodeConfig } from "../nodeDefinition";

export function prepareConditionConfig(config: NodeConfig) {
  if (Object.hasOwn(config, "conditionVersion")) {
    const issue = validateConditionConfig(config);
    return issue
      ? { config, error: conditionValidationMessage(issue, getPreferences().language) }
      : { config };
  }
  const rules = config.conditions as Rule[] | undefined;
  if (
    !Array.isArray(rules) ||
    !rules.length ||
    rules.some((rule) => typeof rule?.field !== "string" || !fieldPath(rule.field))
  )
    return { config, error: t(getPreferences().language, "validationConditionFields") };
  if (
    rules.some(
      (rule) => rule.value === invalidFieldValue && needsValue(rule.operator),
    )
  )
    return { config, error: t(getPreferences().language, "validationComparisonValue") };
  if (rules.some((rule) => rule.value === invalidFieldValue)) {
    return {
      config: {
        ...config,
        conditions: rules.map((rule) =>
          rule.value === invalidFieldValue ? { ...rule, value: "" } : rule,
        ),
      },
    };
  }
  return { config };
}
