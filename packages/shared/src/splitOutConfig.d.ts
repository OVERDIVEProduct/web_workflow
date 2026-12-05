import type { JsonObject } from "./workflowData.js";

export interface SplitOutConfig {
  fieldPath: string;
  includeOtherFields: boolean;
  [key: string]: unknown;
}

export function parseSplitOutFieldPath(path: unknown): (string | number)[] | null;
export function normalizeSplitOutConfig(config?: Record<string, unknown>): SplitOutConfig;
export function validateSplitOutConfig(config?: Record<string, unknown>): { config: SplitOutConfig; error?: string };
export function readSplitOutField(value: unknown, segments: (string | number)[]): unknown;
export function replaceSplitOutField(source: JsonObject, segments: (string | number)[], value: unknown): JsonObject;
