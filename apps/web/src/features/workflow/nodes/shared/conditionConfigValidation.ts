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
      ? { config, error: conditionValidationMessage(issue) }
      : { config };
  }
  const rules = config.conditions as Rule[] | undefined;
  if (
    !Array.isArray(rules) ||
    !rules.length ||
    rules.some((rule) => typeof rule?.field !== "string" || !fieldPath(rule.field))
  )
    return { config, error: "請至少設定一條有效的條件欄位" };
  if (
    rules.some(
      (rule) => rule.value === invalidFieldValue && needsValue(rule.operator),
    )
  )
    return { config, error: "請修正無效的比較值。" };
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
