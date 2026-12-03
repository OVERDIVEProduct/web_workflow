import {
  CONDITION_VERSION,
  type ConditionOperand,
  type ConditionType,
  type TypedConditionConfig,
} from "../../../../../../../packages/shared/src/conditionConfig.js";

export type OperandDraft = ConditionOperand | { kind: "invalid"; source: "literal" | "path"; text: string; valueType?: string };
export type ConditionDraft = {
  type: ConditionType | "";
  operator: string;
  left: OperandDraft;
  right?: OperandDraft;
};
export type ConditionForm = Omit<TypedConditionConfig, "conditions"> & {
  conditions: ConditionDraft[];
};

export function newConditionConfig(): ConditionForm {
  return {
    conditionVersion: CONDITION_VERSION,
    combine: "and",
    typeValidation: "strict",
    ignoreCase: false,
    conditions: [{ type: "string", operator: "exists", left: { kind: "path", segments: [] } }],
  };
}

export function operandFromLegacyField(field: string): OperandDraft {
  const name = field.trim();
  if (name === "$json") return { kind: "expression", value: "{{$json}}" };
  if (/^{{.*}}$/s.test(name)) return { kind: "expression", value: name };
  if (name.startsWith("$json.") || name.startsWith("$json["))
    return { kind: "expression", value: `{{${name}}}` };
  return { kind: "expression", value: name ? `{{$json.${name}}}` : "" };
}
