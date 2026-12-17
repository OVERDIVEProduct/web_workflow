import { createElement, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { useBoardLock } from "../../src/features/workflow/useBoardLock";

// Retain real callbacks across commits to simulate late timer / blur events.
export function checkLockLifecycle() {
  const root = createRoot(document.createElement("div"));
  let lock!: ReturnType<typeof useBoardLock>;
  function Probe({ viewer, session }: { viewer: boolean; session: string }) {
    const state = useBoardLock("test", viewer, session);
    useLayoutEffect(() => { lock = state; });
    return null;
  }
  function render(viewer: boolean, session = "") {
    flushSync(() => root.render(createElement(Probe, { viewer, session })));
  }
  try {
    render(false);
    const delayed = lock.mayWrite;
    if (!delayed()) throw Error("editor cannot write");
    flushSync(() => {
      lock.toggle();
      if (delayed()) throw Error("write allowed during lock transition");
    });
    if (lock.mayWrite()) throw Error("write allowed while locked");
    flushSync(lock.toggle);
    if (!lock.mayWrite() || delayed()) throw Error("stale callback survived unlock");
    const current = lock.mayWrite;
    flushSync(lock.toggle);
    render(true);
    flushSync(lock.toggle);
    if (current() || lock.mayWrite()) throw Error("viewer obtained write access");
    render(false);
    const beforeReconnect = lock.mayWrite;
    render(false, "reconnected");
    if (beforeReconnect() || !lock.mayWrite()) throw Error("stale callback survived reconnect");
    const after = lock.mayWrite;
    root.unmount();
    if (after()) throw Error("callback survived board switch");
  } catch (error) {
    root.unmount();
    throw error;
  }
}
