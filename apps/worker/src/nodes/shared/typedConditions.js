import { conditionOperators } from "../../../../../packages/shared/src/conditionConfig.js";
import { resolve } from "./expression.js";

const decimal = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
const isoDateTime = /^(\d{4})-(\d{2})-(\d{2})T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const isScalar = (value) => value === null || typeof value === "string" ||
  typeof value === "boolean" || Number.isFinite(value);

function dateMillis(value, loose) {
  if (loose && Number.isSafeInteger(value)) return new Date(value).getTime();
  const match = typeof value === "string" && value.match(isoDateTime);
  if (!match) return NaN;
  const [, yearText, monthText, dayText] = match;
  const year = Number(yearText), month = Number(monthText), day = Number(dayText);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (month < 1 || month > 12 || day < 1 || day > days[month - 1]) return NaN;
  return Date.parse(value);
}

function normalize(value, type, loose) {
  switch (type) {
    case "string":
      if (typeof value === "string") return value;
      if (loose && (typeof value === "boolean" || Number.isFinite(value))) return String(value);
      break;
    case "number": {
      const number = loose && typeof value === "string" && decimal.test(value.trim())
        ? Number(value) : value;
      if (Number.isFinite(number)) return number;
      break;
    }
    case "boolean":
      if (typeof value === "boolean") return value;
      if (loose) {
        const token = typeof value === "string" ? value.trim().toLowerCase() : value;
        if (token === "true" || token === 1) return true;
        if (token === "false" || token === 0) return false;
      }
      break;
    case "dateTime": {
      const time = dateMillis(value, loose);
      if (Number.isFinite(time)) return time;
      break;
    }
    case "array":
    case "object": {
      let parsed = value;
      if (loose && typeof value === "string") {
        try {
          parsed = JSON.parse(value);
        } catch {
          break;
        }
      }
      if (type === "array" ? Array.isArray(parsed) : isObject(parsed)) return parsed;
      break;
    }
    case "scalar":
      if (isScalar(value)) return value;
      break;
  }
  throw Error(loose ? "value cannot be converted" : "value has the wrong type");
}

function readOperand(operand, json, runId, context, expressionContext = {}) {
  if (operand.kind === "literal") return operand.value;
  if (operand.kind === "path") {
    return operand.segments.reduce((value, segment) =>
      value !== null && typeof value === "object" &&
      (typeof segment !== "number" || Array.isArray(value)) && Object.hasOwn(value, segment)
        ? value[segment] : undefined, json);
  }
  try {
    return resolve(operand.value, json, runId, expressionContext);
  } catch (error) {
    throw Error(`${context}: ${error.message}`);
  }
}

function compare(operator, left, right) {
  switch (operator) {
    case "eq": return left === right;
    case "ne": return left !== right;
    case "gt": return left > right;
    case "gte": return left >= right;
    case "lt": return left < right;
    case "lte": return left <= right;
    case "startsWith": return left.startsWith(right);
    case "notStartsWith": return !left.startsWith(right);
    case "endsWith": return left.endsWith(right);
    case "notEndsWith": return !left.endsWith(right);
  }
  throw Error(`Unsupported comparison operator: ${operator}`);
}

const dateComparison = { before: "lt", beforeOrEqual: "lte", after: "gt", afterOrEqual: "gte" };
const fold = (value, ignoreCase) =>
  ignoreCase && typeof value === "string" ? value.toLowerCase() : value;

function evaluate(rule, json, runId, itemIndex, index, { typeValidation, ignoreCase }, expressionContext) {
  const { type, operator } = rule;
  const rightType = conditionOperators[type][operator];
  const label = `Item ${itemIndex + 1}, condition ${index + 1}`;
  const leftLabel = `${label}, left (expected ${type})`;
  const rightLabel = `${label}, right (expected ${rightType})`;
  const left = readOperand(rule.left, json, runId, leftLabel, expressionContext);
  if (operator === "exists") return left != null;
  if (operator === "notExists") return left == null;

  const loose = typeValidation === "loose";
  const convert = (value, expected, context) => {
    try {
      return normalize(value, expected, loose);
    } catch (error) {
      throw Error(`${context}: ${error.message}`);
    }
  };

  if (operator === "empty" || operator === "notEmpty") {
    let empty = left == null ||
      (loose && type === "number" && typeof left === "string" && left.trim() === "");
    if (!empty) {
      const value = convert(left, type, leftLabel);
      empty = type === "object" ? Object.keys(value).length === 0 :
        (type === "array" || type === "string") && value.length === 0;
    }
    return operator === "empty" ? empty : !empty;
  }

  if (rightType === null) {
    if (left == null) return false;
    return convert(left, type, leftLabel) === (operator === "isTrue");
  }

  const right = readOperand(rule.right, json, runId, rightLabel, expressionContext);
  if (left == null || right == null) return false;
  const a = convert(left, type, leftLabel);
  const b = convert(right, rightType, rightLabel);
  if (operator.startsWith("length")) {
    if (!Number.isInteger(b) || b < 0)
      throw Error(`${rightLabel}: array length must be a nonnegative integer`);
    return compare(operator.slice(6).toLowerCase(), a.length, b);
  }
  if (operator === "contains" || operator === "notContains") {
    const needle = fold(b, ignoreCase);
    const found = type === "array" ? a.some((value) => fold(value, ignoreCase) === needle) :
      fold(a, ignoreCase).includes(needle);
    return operator === "contains" ? found : !found;
  }
  if (type === "string") return compare(operator, fold(a, ignoreCase), fold(b, ignoreCase));
  return compare(Object.hasOwn(dateComparison, operator) ? dateComparison[operator] : operator, a, b);
}

export function matchesTyped(json, config, runId, itemIndex, expressionContext = {}) {
  const check = (rule, index) => evaluate(rule, json, runId, itemIndex, index, config, expressionContext);
  return config.combine === "or" ? config.conditions.some(check) : config.conditions.every(check);
}
