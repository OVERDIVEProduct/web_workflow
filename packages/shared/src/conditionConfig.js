export const CONDITION_VERSION = 2;

const presence = { exists: null, notExists: null, empty: null, notEmpty: null };
const lengths = {
  lengthEq: "number", lengthNe: "number", lengthGt: "number",
  lengthGte: "number", lengthLt: "number", lengthLte: "number",
};

// Each entry gives the expected right operand type, or null for unary operators.
export const conditionOperators = Object.freeze({
  string: Object.freeze({
    ...presence, eq: "string", ne: "string", contains: "string",
    notContains: "string", startsWith: "string", notStartsWith: "string",
    endsWith: "string", notEndsWith: "string",
  }),
  number: Object.freeze({
    ...presence, eq: "number", ne: "number", gt: "number",
    gte: "number", lt: "number", lte: "number",
  }),
  dateTime: Object.freeze({
    ...presence, eq: "dateTime", ne: "dateTime", before: "dateTime",
    beforeOrEqual: "dateTime", after: "dateTime", afterOrEqual: "dateTime",
  }),
  boolean: Object.freeze({ ...presence, isTrue: null, isFalse: null, eq: "boolean", ne: "boolean" }),
  array: Object.freeze({ ...presence, contains: "scalar", notContains: "scalar", ...lengths }),
  object: Object.freeze({ ...presence }),
});

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const isIndex = (value) => Number.isSafeInteger(value) && value >= 0;

function validOperand(operand) {
  if (!isObject(operand)) return false;
  switch (operand.kind) {
    case "literal":
      // Workflow settings are serialized as JSON. Null is an explicit value.
      return Object.hasOwn(operand, "value") && operand.value !== undefined;
    case "path":
      return Array.isArray(operand.segments) && operand.segments.length > 0 &&
        Array.from(operand.segments).every((segment) =>
          typeof segment === "string" || isIndex(segment));
    case "expression":
      return typeof operand.value === "string" && operand.value.trim() !== "";
    default:
      return false;
  }
}

// Checks the persisted shape. Evaluation and coercion happen per item in the worker.
export function validateConditionConfig(config) {
  if (!isObject(config)) return "Condition config must be an object";
  if (!Object.hasOwn(config, "conditionVersion")) return null;
  if (config.conditionVersion !== CONDITION_VERSION) return "Unsupported condition version";
  if (config.combine !== "and" && config.combine !== "or") return "Invalid condition combinator";
  if (config.typeValidation !== "strict" && config.typeValidation !== "loose")
    return "Invalid condition type validation mode";
  if (typeof config.ignoreCase !== "boolean") return "Invalid condition case option";
  if (!Array.isArray(config.conditions) || config.conditions.length === 0)
    return "At least one condition is required";

  for (const [index, condition] of config.conditions.entries()) {
    const label = `Condition ${index + 1}`;
    if (!isObject(condition) || typeof condition.type !== "string" ||
        !Object.hasOwn(conditionOperators, condition.type))
      return `${label}: invalid type`;
    const operators = conditionOperators[condition.type];
    if (typeof condition.operator !== "string" || !Object.hasOwn(operators, condition.operator))
      return `${label}: invalid operator`;
    if (!validOperand(condition.left)) return `${label}: invalid left operand`;
    if (operators[condition.operator] === null) {
      if (Object.hasOwn(condition, "right")) return `${label}: unexpected right operand`;
    } else if (!validOperand(condition.right)) {
      return `${label}: invalid right operand`;
    }
  }
  return null;
}
