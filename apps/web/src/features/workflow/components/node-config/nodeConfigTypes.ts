export type RunEntry = {
  id: string;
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
