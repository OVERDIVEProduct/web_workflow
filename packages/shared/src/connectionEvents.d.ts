export type ConnectionEventLog = { write: (event: string, fields?: Record<string, unknown>) => void; close: () => void };
export function safeConnectionEvent(service: string, event: string, input?: Record<string, unknown>): Record<string, unknown> | null;
export function createConnectionEventLog(directory: string, service: string, options?: { maxBytes?: number; maxPerWindow?: number; now?: () => number }): ConnectionEventLog;
