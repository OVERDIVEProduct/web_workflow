import type { ExecutionVersion } from "../../api/executionSnapshot";
export type RunEntry = {
  id: string;
  runId?: string;
  startedAt?: string;
  finishedAt?: string;
  errorCode?: string;
  reused?: boolean;
  usedPinnedData?: boolean;
  nodeType?: string;
  stepConfigKey?: string;
  snapshotVersion?: ExecutionVersion;
  status: string;
  inputItems: unknown[];
  outputItemsByPort: Record<string, unknown[]>;
  durationMs?: number;
  error?: string;
  httpResponses?: Array<{
    statusCode: number;
    statusText: string;
    durationMs: number;
    responseBytes: number;
    contentType: string;
  }>;
};

export type StepEntry = RunEntry & {
  sourceEdgeId?: string | null;
  sourceNodeRunId?: string | null;
};

export type SourceRun = StepEntry & { nodeId: string };

export type ViewerRunGroup = { id: string; status: string; finishedAt?: string; targetNodeId?: string; snapshotVersion?: ExecutionVersion; nodeRuns: SourceRun[]; snapshotEdges?: { id: string; source: string; target: string; sourceHandle?: string | null }[]; staleNodeIds: ReadonlySet<string> };
