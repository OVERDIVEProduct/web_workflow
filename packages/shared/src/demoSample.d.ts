export const demoStationsUrl: string;
export function demoStationRequest<T extends {
  type?: string;
  data?: { config?: Record<string, unknown> };
}>(nodes: readonly T[]): T | undefined;
