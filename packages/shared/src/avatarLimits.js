export const avatarLimits = Object.freeze({
  inputBytes: 2 * 1024 * 1024, requestBytes: 3_000_000,
  width: 4096, height: 4096, pixels: 16_000_000, outputEdge: 512,
  outputBytes: 2 * 1024 * 1024, timeoutMs: 5000,
  concurrency: 2, queue: 4, memoryBytes: 512 * 1024 * 1024, cpuSeconds: 3,
});
