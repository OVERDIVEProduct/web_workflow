import type { WorkflowItem } from "./workflowData.js";

export interface PinnedData {
  version: 1;
  outputItemsByPort: Record<string, WorkflowItem[]>;
  sourceRunId?: string;
  pinnedAt?: string;
}

export const MAX_PINNED_DATA_BYTES: number;
export const MAX_WORKFLOW_PINNED_DATA_BYTES: number;
export function validatePinnedDataCollection(values: Array<PinnedData | undefined>): string | null;
export function validatePinnedData(value: unknown, outputHandles: string[], maxItems?: number): string | null;
export function createPinnedData(outputItemsByPort: Record<string, unknown[]>, sourceRunId?: string): PinnedData;
