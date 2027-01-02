// Pause the original click, then replay it so React Router and link handlers
// keep their existing behavior. The replay bypasses this guard exactly once.
export function createConfirmedNavigation(confirm: (signal: AbortSignal) => Promise<boolean>, signal: AbortSignal) {
  let replaying = false;
  let pending = false;
  return (event: MouseEvent, anchor: HTMLAnchorElement) => {
    if (replaying) return;
    event.preventDefault();
    event.stopPropagation();
    if (pending || signal.aborted) return;
    pending = true;
    const href = anchor.href;
    const source = window.location.href;
    void confirm(signal).then(accepted => {
      if (!accepted || signal.aborted || !anchor.isConnected || anchor.href !== href || window.location.href !== source) return;
      replaying = true;
      try { anchor.click(); }
      finally { replaying = false; }
    }).finally(() => { pending = false; });
  };
}
