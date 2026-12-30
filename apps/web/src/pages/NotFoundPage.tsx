import { usePageTitle } from '../app/PageTitles';
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { Link } from "react-router";
import { ROUTES } from "../app/routes";
import { usePreferences } from '../features/preferences/preferences';
import { t } from '../features/preferences/translations';
import { accountChanged, getRegisteredAccountId, loadCurrentAccount } from "../features/profile/api/registrationApi";
import StickyNotePaper from "../features/workflow/components/StickyNotePaper";
import "./notFoundPage.css";

const width = 860;
const height = 400;
type Note = { x: number; y: number; size: number; z: number };
type Gesture = { index: number; pointerId: number; x: number; y: number; original: Note; target: HTMLButtonElement };
const four = [
  [127, 50, 57], [102, 77, 45], [79, 107, 41], [57, 138, 35],
  [33, 163, 43], [13, 190, 49], [52, 203, 41], [88, 201, 36],
  [120, 198, 45], [155, 196, 37], [175, 213, 36],
  [150, 66, 48], [150, 116, 49], [135, 158, 45],
  [132, 221, 46], [145, 246, 40],
];
const initialNotes: Note[] = [
  ...four.map(([x, y, size]) => ({ x: x + 56, y: y + 25, size })),
  ...Array.from({ length: 15 }, (_, i) => {
    const angle = -Math.PI / 2 + i * Math.PI * 2 / 15;
    const size = [48, 42, 51, 58, 39][i % 5];
    return { x: 430 + Math.cos(angle) * 70 - size / 2, y: 196 + Math.sin(angle) * 101 - size / 2, size };
  }),
  ...four.map(([x, y, size]) => ({ x: x + 576, y: y + 25, size })),
].map((note, z) => ({ ...note, z }));

function constrain(note: Note, x: number, y: number): Note {
  return { ...note, x: Math.max(4, Math.min(width - note.size - 4, x)), y: Math.max(4, Math.min(height - note.size - 4, y)) };
}

export default function NotFoundPage() {
  usePageTitle('pageTitleNotFound');
  const { language } = usePreferences();
  const [notes, setNotes] = useState(initialNotes);
  const [holding, setHolding] = useState<number>();
  const [scale, setScale] = useState(0);
  const [signedIn, setSignedIn] = useState(false);
  const [authReady, setAuthReady] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const stage = useRef<HTMLDivElement>(null);
  const gesture = useRef<Gesture | undefined>(undefined);
  const keyboardOrigin = useRef<{ index: number; note: Note } | undefined>(undefined);
  const top = useRef(initialNotes.length);

  function cancel() {
    const active = gesture.current;
    gesture.current = undefined;
    if (active) {
      setNotes(current => current.map((note, index) => index === active.index ? active.original : note));
      if (active.target.hasPointerCapture(active.pointerId)) active.target.releasePointerCapture(active.pointerId);
    }
    setHolding(undefined);
  }

  useLayoutEffect(() => {
    const element = stage.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      cancel();
      setScale(Math.min(entry.contentRect.width / width, entry.contentRect.height / height, 1));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    let active = true;
    const refresh = () => {
      void loadCurrentAccount().then(profile => {
        if (active) setSignedIn(Boolean(profile));
      }).catch(() => { if (active) setSignedIn(false); })
        .finally(() => { if (active) setAuthReady(true); });
    };
    refresh();
    const changed = () => setSignedIn(Boolean(getRegisteredAccountId()));
    window.addEventListener(accountChanged, changed);
    window.addEventListener("storage", changed);
    return () => {
      active = false;
      window.removeEventListener(accountChanged, changed);
      window.removeEventListener("storage", changed);
    };
  }, []);

  useEffect(() => {
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape" && gesture.current) { event.preventDefault(); cancel(); }
    };
    window.addEventListener("blur", cancel);
    window.addEventListener("keydown", escape);
    return () => {
      window.removeEventListener("blur", cancel);
      window.removeEventListener("keydown", escape);
      const active = gesture.current;
      gesture.current = undefined;
      if (active?.target.hasPointerCapture(active.pointerId)) active.target.releasePointerCapture(active.pointerId);
    };
  }, []);

  function start(event: PointerEvent<HTMLButtonElement>, index: number) {
    if (event.button !== 0 || gesture.current || !scale) return;
    event.preventDefault();
    event.currentTarget.focus({ preventScroll: true });
    keyboardOrigin.current = undefined;
    event.currentTarget.setPointerCapture(event.pointerId);
    gesture.current = { index, pointerId: event.pointerId, x: event.clientX, y: event.clientY, original: notes[index], target: event.currentTarget };
    const z = ++top.current;
    setNotes(current => current.map((note, i) => i === index ? { ...note, z } : note));
    setHolding(index);
  }

  function move(event: PointerEvent<HTMLButtonElement>) {
    const active = gesture.current;
    if (!active || active.pointerId !== event.pointerId) return;
    const x = active.original.x + (event.clientX - active.x) / scale;
    const y = active.original.y + (event.clientY - active.y) / scale;
    setNotes(current => current.map((note, i) => i === active.index ? constrain(note, x, y) : note));
  }

  function release(event: PointerEvent<HTMLButtonElement>) {
    if (gesture.current?.pointerId !== event.pointerId) return;
    move(event);
    gesture.current = undefined;
    setHolding(undefined);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  }

  function key(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (gesture.current) return;
    if (event.key === "Escape" && keyboardOrigin.current?.index === index) {
      event.preventDefault();
      const original = keyboardOrigin.current.note;
      setNotes(current => current.map((note, i) => i === index ? original : note));
      keyboardOrigin.current = undefined;
      return;
    }
    const direction = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, number[]>)[event.key];
    if (!direction || !scale) return;
    event.preventDefault();
    if (keyboardOrigin.current?.index !== index) keyboardOrigin.current = { index, note: notes[index] };
    const step = (event.shiftKey ? 20 : 5) / scale;
    const z = ++top.current;
    setNotes(current => current.map((note, i) => i === index ? constrain({ ...note, z }, note.x + direction[0] * step, note.y + direction[1] * step) : note));
  }

  function reset() {
    cancel();
    keyboardOrigin.current = undefined;
    top.current = initialNotes.length;
    setNotes(initialNotes);
    setAnnouncement("reset");
  }

  return <main className="not-found-page" aria-labelledby="not-found-title">
    <h1 id="not-found-title" className="not-found-sr-only">{t(language, 'notFoundTitle')}</h1>
    <div ref={stage} className="not-found-stage" role="group" aria-label={t(language, 'notFoundStage')} aria-describedby="not-found-help">
      <div className="not-found-canvas" style={{ width, height, transform: `translate(-50%, -50%) scale(${scale})` }}>
        {notes.map((note, index) => <button key={index} type="button"
          className="sticky-note annotation-sticky not-found-note" data-hold={holding === index}
          style={{ left: note.x, top: note.y, width: note.size, height: note.size, zIndex: note.z }}
          aria-label={t(language, 'notFoundNote', { index: index + 1, count: notes.length })} aria-describedby="not-found-help"
          onPointerDown={event => start(event, index)} onPointerMove={move} onPointerUp={release}
          onPointerCancel={cancel} onLostPointerCapture={() => { if (gesture.current?.index === index) cancel(); }}
          onKeyDown={event => key(event, index)} onBlur={() => { keyboardOrigin.current = undefined; }}>
          <StickyNotePaper />
        </button>)}
      </div>
    </div>
    <div className="not-found-content">
      <p className="not-found-message">{t(language, 'notFoundMessage')}</p>
      <p id="not-found-help" className="not-found-help">{t(language, 'notFoundHelp')}</p>
      <div className="not-found-actions">
        {authReady ? <Link className="button-link" to={signedIn ? ROUTES.dashboard : ROUTES.home}>{t(language, 'notFoundBack')}</Link>
          : <button className="primary-button" disabled>{t(language, 'notFoundBack')}</button>}
      </div>
      <span className="not-found-sr-only" role="status">{announcement ? t(language, 'notFoundResetDone') : ''}</span>
    </div>
    <button type="button" className="not-found-reset" onClick={reset}>{t(language, 'notFoundReset')}</button>
  </main>;
}
