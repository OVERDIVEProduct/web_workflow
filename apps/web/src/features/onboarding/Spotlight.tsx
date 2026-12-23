import { useLayoutEffect, useRef, useState } from 'react';
import type { Stage, Step } from './steps';
import './tour.css';

function visible(selector: string) {
  const element = selector.split(", ").map(part => document.querySelector<HTMLElement>(part))
    .find(node => node?.offsetWidth && node.offsetHeight && getComputedStyle(node).visibility === "visible");
  return element ?? null;
}

// Follow transforms (including the dock transition) as well as scroll and resize.
function place(target: HTMLElement | null, ring: HTMLElement, card: HTMLElement) {
  const w = innerWidth, h = innerHeight, gap = 14;
  const cw = card.offsetWidth, ch = card.offsetHeight;
  let x = (w - cw) / 2, y = (h - ch) / 2;
  if (target) {
    const r = target.getBoundingClientRect();
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    const canvas = target.matches('.editor-wrap');
    const width = canvas ? Math.min(r.width * .38, 260) : r.width;
    const height = canvas ? Math.min(r.height * .26, 150) : r.height;
    const left = cx - width / 2, top = cy - height / 2;
    Object.assign(ring.style, {left: left-4+'px', top: top-4+'px', width: width+8+'px', height: height+8+'px'});
    x = cx - cw / 2;
    y = cy - ch / 2;
    if (top + height + gap + ch <= h - 8) y = top + height + gap;
    else if (top - gap - ch >= 8) y = top - gap - ch;
    else if (left + width + gap + cw <= w - 8) x = left + width + gap;
    else if (left - gap - cw >= 8) x = left - gap - cw;
    else {
      const below = cy < h / 2;
      y = below ? top + height + gap : 8;
      card.style.maxHeight = Math.max(60, (below ? h - y : top - gap) - 8) + 'px';
    }
  }
  card.style.left = Math.max(8, Math.min(w - cw - 8, x)) + 'px';
  card.style.top = Math.max(8, Math.min(h - card.offsetHeight - 8, y)) + 'px';
}

type Props = { stage: Stage; steps: Step[]; finish: (skip: boolean) => void; pause: () => void };

export function Spotlight({ stage, steps, finish, pause }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const ring = useRef<HTMLDivElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const [list, setList] = useState<Step[]>([]);
  const [index, setIndex] = useState(0);
  const step = list[index];

  useLayoutEffect(() => {
    const start = performance.now();
    // An invitation or purchase dialog must retain control of the top layer.
    const timer = window.setInterval(() => {
      const blocked = document.querySelector(stage === "create" ? "dialog[open]:not(.board-dialog)" : "dialog[open]");
      if (blocked && blocked !== dialog.current) {
        if (performance.now() - start >= 1200) clearInterval(timer);
        return;
      }
      const found = steps.filter(([selector]) => !selector || visible(selector));
      if (found.length < steps.length && performance.now() - start < 1200) return;
      clearInterval(timer);
      if (!found.length || (stage === 'editor' && (!visible(".editor-dock") || !visible(".editor-wrap")))) return;
      if (stage === 'create' && !visible(steps[0][0])) return;
      setIndex(0);
      setList(found);
    }, 80);
    return () => clearInterval(timer);
  }, [steps, stage]);

  useLayoutEffect(() => {
    if (!list.length) return;
    const modal = dialog.current!;
    modal.showModal();
    return () => modal.close();
  }, [list]);

  useLayoutEffect(() => {
    if (!step) return;
    const selector = step[0];
    let frame = 0, missingSince = 0, previous = '';
    const update = () => {
      const target = selector ? visible(selector) : null;
      if (selector && !target) {
        missingSince ||= performance.now();
        if (performance.now() - missingSince > 800) {
          setList(list.filter(item => item !== step));
          setIndex(Math.max(0, Math.min(index, list.length - 2)));
          return;
        }
      } else {
        missingSince = 0;
        if (!previous) card.current!.scrollTop = 0;
        if (!previous) target?.scrollIntoView({block:'nearest', inline:'nearest', behavior:'instant'});
        const r = target?.getBoundingClientRect();
        const key = [innerWidth,innerHeight,r?.x,r?.y,r?.width,r?.height].join(',');
        if (previous !== key) {
          previous = key;
          card.current!.style.maxHeight = '';
          place(target, ring.current!, card.current!);
        }
      }
      frame = requestAnimationFrame(update);
    };
    update();
    return () => cancelAnimationFrame(frame);
  }, [step, list, index]);

  if (!step) return null;
  const last = index === list.length - 1;
  return <dialog ref={dialog} className="tour-layer" aria-labelledby="tour-title"
    onCancel={event => { event.preventDefault(); pause(); }}
    onKeyDown={event => event.stopPropagation()} onWheel={event => event.stopPropagation()}>
    <div ref={ring} className="tour-ring" hidden={!step[0]} />
    <div ref={card} className="tour-card">
      <div aria-live="polite">
        <strong>{index + 1} / {list.length}</strong>
        <h2 id="tour-title">{step[1]}</h2>
        <p>{step[2]}</p>
      </div>
      <footer>
        <button type="button" onClick={() => finish(true)}>Skip 跳過此組導覽</button>
        <button type="button" disabled={!index} onClick={() => setIndex(index - 1)}>上一步</button>
        <button type="button" className="primary-button" autoFocus onClick={() => last ? finish(false) : setIndex(index + 1)}>{last ? '完成' : '下一步'}</button>
      </footer>
    </div>
  </dialog>;
}
