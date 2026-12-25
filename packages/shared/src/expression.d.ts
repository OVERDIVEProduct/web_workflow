export function parseExpressionPath(path: string): (string | number)[];
export function validateExpression(text: unknown): boolean;
export function maskExpressionTokens(text: string): string;
export function resolveExpression(raw: unknown, json: unknown, runId?: string, context?: object): unknown;
export function previewExpression(raw: string, item: unknown, context?: {
  sourceNodeRunId?: string | null;
  nodeRuns?: Array<{ id: string; nodeId: string; runId?: string; status?: string; outputItemsByPort: Record<string, unknown[]> }>;
  runId?: string;
  workflowId?: string;
}): { available: boolean; value?: unknown };

export function resolveMappedParameter(raw: unknown, mode: unknown, json: unknown, runId?: string, context?: object): unknown;
export function remapExpressionNodeIds<T>(raw: T, ids: ReadonlyMap<string, string>): T;
export function remapParameterExpressions<T>(kind: string, config: T, ids: ReadonlyMap<string, string>): T;
