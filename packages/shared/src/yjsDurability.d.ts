export const YJS_DURABILITY_MESSAGE: 4;
export const YJS_DURABILITY_TIMEOUT_MS: number;
export function projectYjsGraph(doc: unknown, includeGroups?: boolean): unknown;
export type DurabilityReceipt = { id: number; updateSeq: number; boardRevision: number; moduleRevisions: Record<string, number> };
export class DurabilityTracker {
  generation: number;
  confirmed: number;
  sequence: number;
  inflight: { id: number; generation: number } | null;
  online: boolean;
  receipt: DurabilityReceipt | null;
  change(): void;
  reconnect(): void;
  synced(): void;
  begin(): { id: number; generation: number } | null;
  acknowledge(receipt: unknown): boolean;
  get dirty(): boolean;
  get saved(): boolean;
}
