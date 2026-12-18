import { useLayoutEffect, useRef, useState } from "react";

const idleDelay = 3000;

export function useBoardPresentation(onClose: () => void) {
  const surface = useRef<HTMLElement>(null);
  const exitButton = useRef<HTMLButtonElement>(null);
  const close = useRef(onClose);
  useLayoutEffect(() => { close.current = onClose; }, [onClose]);
  const session = useRef<{ surface: HTMLElement; entered: boolean }>(null);
  const idleTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [controlsVisible, setControlsVisible] = useState(true);

  function clearIdle() {
    clearTimeout(idleTimer.current);
  }

  function revealControls() {
    if (!session.current) return;
    setControlsVisible(true);
    clearIdle();
    idleTimer.current = setTimeout(() => {
      if (document.activeElement === exitButton.current) return;
      if (surface.current?.querySelector(".board-presentation-controls:is(:hover, :active, :has(:focus-visible))")) return;
      setControlsVisible(false);
    }, idleDelay);
  }

  function leave() {
    const current = session.current;
    if (!current) return;
    if (document.fullscreenElement === current.surface) {
      void document.exitFullscreen().catch(revealControls);
      return;
    }
    session.current = null;
    clearIdle();
    close.current();
  }

  function start() {
    const element = surface.current;
    if (!element || session.current) return;
    const current = { surface: element, entered: false };
    session.current = current;
    element.focus({ preventScroll: true });
    revealControls();

    if (typeof element.requestFullscreen !== "function") return;
    try {
      void element.requestFullscreen().then(() => {
        if (session.current !== current && document.fullscreenElement === element) {
          return document.exitFullscreen?.();
        }
      }).catch(() => { /* Keep the same presentation on the modal surface. */ });
    } catch {
      // An unavailable or interrupted request still leaves the modal visible.
    }
  }

  useLayoutEffect(() => {
    // Wait for the parent dialog to open and skip the StrictMode trial mount.
    let active = true;
    queueMicrotask(() => { if (active) start(); });
    const onFullscreenChange = () => {
      const current = session.current;
      if (!current) return;
      if (document.fullscreenElement === current.surface) current.entered = true;
      else if (current.entered) {
        session.current = null;
        clearIdle();
        close.current();
      }
    };
    const discardSession = () => {
      const current = session.current;
      session.current = null;
      clearIdle();
      if (current && document.fullscreenElement === current.surface) void document.exitFullscreen?.().catch(() => {});
    };
    const onPageHide = () => {
      discardSession();
      close.current();
    };
    document.addEventListener("fullscreenchange", onFullscreenChange);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      active = false;
      document.removeEventListener("fullscreenchange", onFullscreenChange);
      window.removeEventListener("pagehide", onPageHide);
      discardSession();
    };
  }, []);

  return { surface, exitButton, controlsVisible, leave, revealControls };
}
