export const FILTER_OUTPUT_HANDLES: readonly string[];
export const FILTER_RESULT_PORTS: readonly string[];
export function isInspectionOnlyPort(port: string): boolean;
export function connectableResultPorts(outputs?: Record<string, unknown>): string[];
export function legacyFilterEdges<T extends { id: string; source: string; target: string; sourceHandle?: string | null }>(nodes: readonly { id: string; type?: string }[], edges: readonly T[]): T[];
export function legacyFilterEdgeMessage(edge: { id: string; source: string; target: string; sourceHandle?: string | null }): string;
export function removeLegacyFilterEdges<T extends { id: string; type?: string }, E extends { id: string; source: string; target: string; sourceHandle?: string | null }, G extends { edgeIds: string[] }>(graph: { nodes: T[]; edges: E[]; groups?: G[] }): { nodes: T[]; edges: E[]; groups?: G[] };
