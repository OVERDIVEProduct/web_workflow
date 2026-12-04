import type { JsonValue } from "./workflowData.js";

export const CONDITION_VERSION: 2;
export type ConditionType = "string" | "number" | "dateTime" | "boolean" | "array" | "object";
export type ConditionOperand =
  | { kind: "literal"; value: JsonValue }
  | { kind: "path"; segments: (string | number)[] }
  | { kind: "expression"; value: string };

export interface TypedCondition {
  type: ConditionType;
  operator: string;
  left: ConditionOperand;
  right?: ConditionOperand;
}

export interface TypedConditionConfig {
  conditionVersion: typeof CONDITION_VERSION;
  combine: "and" | "or";
  typeValidation: "strict" | "loose";
  ignoreCase: boolean;
  conditions: TypedCondition[];
}

export const conditionOperators: Readonly<Record<ConditionType, Readonly<
  Partial<Record<string, "string" | "number" | "dateTime" | "boolean" | "scalar" | null>>
>>>;
export function validateConditionConfig(config: unknown): string | null;
