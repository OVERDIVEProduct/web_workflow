// Preserve the current document while backing off; a new connection must resync it.
export function createCollaborationRetry(
  provider: { shouldConnect: boolean; connect: () => void },
  random = Math.random,
) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let attempts = 0, disposed = false;
  const cancel = () => { clearTimeout(timer); timer = undefined; };
  return {
    schedule(code?: number) {
      cancel();
      if (disposed) return;
      provider.shouldConnect = false;
      if (code !== undefined && code >= 4400 && code < 4500) return;
      const delay = Math.min(15_000, 1000 * 2 ** Math.min(attempts++, 4)) + random() * 500;
      timer = setTimeout(() => { timer = undefined; if (!disposed) provider.connect(); }, delay);
    },
    confirmed() { attempts = 0; cancel(); },
    dispose() { disposed = true; cancel(); },
  };
}
