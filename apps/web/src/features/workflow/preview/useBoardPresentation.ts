import { useEffect, useRef, useState } from "react";

const idleDelay = 3000;

export function useBoardPresentation() {
  const surface = useRef<HTMLElement>(null);
  const exitButton = useRef<HTMLButtonElement>(null);
  const launchButton = useRef<HTMLButtonElement>(null);
  const session = useRef<{ surface: HTMLElement; entered: boolean }>(null);
  const idleTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [presenting, setPresenting] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);

  function clearIdle() {
    clearTimeout(idleTimer.current);
  }

  function revealControls() {
    if (!session.current) return;
    setControlsVisible(true);
    clearIdle();
    idleTimer.current = setTimeout(() => {
      if (document.activeElement !== exitButton.current) setControlsVisible(false);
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
    setPresenting(false);
  }

  function start() {
    const element = surface.current;
    if (!element || session.current) return;
    const current = { surface: element, entered: false };
    session.current = current;
    setPresenting(true);
    revealControls();

    // Call synchronously from the button click so transient activation is kept.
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

  useEffect(() => {
    const onFullscreenChange = () => {
      const current = session.current;
      if (!current) return;
      if (document.fullscreenElement === current.surface) current.entered = true;
      else if (current.entered) {
        session.current = null;
        clearIdle();
        setPresenting(false);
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
      setPresenting(false);
    };
    document.addEventListener("fullscreenchange", onFullscreenChange);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      document.removeEventListener("fullscreenchange", onFullscreenChange);
      window.removeEventListener("pagehide", onPageHide);
      discardSession();
    };
  }, []);

  useEffect(() => {
    if (presenting) surface.current?.focus({ preventScroll: true });
    else if (launchButton.current) launchButton.current.focus({ preventScroll: true });
  }, [presenting]);

  return { surface, exitButton, launchButton, presenting, controlsVisible, start, leave, revealControls };
}
