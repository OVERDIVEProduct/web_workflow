import { useEffect, useId, useRef, useState } from 'react';
import { getSmoothStepPath, Position } from '@xyflow/react';
import { getBoardFrame, type BoardFrame } from './heroTimeline';
import { WorkflowNodeVisual } from '../../features/workflow/nodes/WorkflowNodeCard';
import { shapes as shapePaths } from '../../features/workflow/components/shapeOptions';
import '../../features/workflow/components/editorChrome.css';
import './heroAnimation.css';

// Local presentation data only: no execution, collaboration or persistence.
const scenes = [
  { duration: 10000, kind: 'workflow' },
  { duration: 11000, kind: 'notes' },
  { duration: 10000, kind: 'branch' },
  { duration: 11000, kind: 'shapes' },
  { duration: 13000, kind: 'repair' },
] as const;
const clamp = (value: number) => Math.max(0, Math.min(1, value));
const typed = (value: string, time: number, start: number) => value.slice(0, Math.floor(Math.max(0, time - start) * 7));

function Wire({ path, progress, active = false, muted = false, marker }: {
  path: string; progress: number; active?: boolean; muted?: boolean; marker: string;
}) {
  return <g opacity={muted ? .35 : 1}>
    <path d={path} className="hero-wire" pathLength={1} strokeDasharray="1" strokeDashoffset={1 - clamp(progress)} markerEnd={progress >= 1 ? `url(#${marker})` : undefined} />
    {active && <path d={path} className="hero-data-flow" />}
  </g>;
}

function Workflow({ time, branch, repair, marker, initialScene }: { time: number; branch: boolean; repair: boolean; marker: string; initialScene: boolean }) {
  const failed = repair && time >= 4 && time < 8;
  const execution = repair && time >= 8 ? time - 5 : time;
  const nodes = branch
    ? [{ x: 10, y: 125, kind: 'manualTrigger' }, { x: 200, y: 125, kind: 'set' }, { x: 390, y: 125, kind: 'if' }, { x: 580, y: 80, kind: 'output' }]
    : [{ x: 20, y: 110, kind: 'manualTrigger' }, { x: 234, y: 110, kind: 'httpRequest' }, { x: 448, y: 110, kind: 'output' }];
  const complete = execution >= (branch ? 7 : 6) && !failed;
  return <>
    <g transform={branch ? 'translate(10 10) scale(.8)' : undefined}>
      {nodes.slice(1).map((node, index) => {
        const prev = nodes[index];
        const fromY = branch && index === 2 ? prev.y + 37 : prev.y + 56;
        const path = fromY === node.y + 56
          ? `M ${prev.x + 132} ${fromY} H ${node.x}`
          : `M ${prev.x + 132} ${fromY} H ${node.x - 24} Q ${node.x - 16} ${fromY} ${node.x - 16} ${fromY - 8} V ${node.y + 64} Q ${node.x - 16} ${node.y + 56} ${node.x - 8} ${node.y + 56} H ${node.x}`;
        return <Wire key={node.kind} path={path} progress={(time - 1.3 - index * .45) * 2} active={execution >= 3 + index && execution < 4.3 + index && !(failed && index > 0)} marker={marker} />;
      })}
      {branch && <><Wire path="M 522 207 H 540 Q 548 207 548 215 V 273 Q 548 281 556 281 H 646" progress={(time - 2.5) * 2} muted marker={marker} /><text x="560" y="306" className="hero-small">False · 未走此分支</text><text x="533" y="148" className="hero-small">True</text></>}
      {nodes.map((node, index) => {
        const start = 2.5 + index;
        const blocked = failed && index === 2;
        const state = failed && index === 1 ? 'error' : blocked || execution < start ? 'enable' : execution < start + 1 ? 'activate' : 'success';
        return <g key={node.kind} opacity={initialScene ? 1 : clamp((time - index * .4) * 3)}>
          <foreignObject x={node.x} y={node.y} width="132" height="112" className="hero-node-object">
            <WorkflowNodeVisual kind={node.kind} state={state} />
          </foreignObject>
          {node.kind !== 'output' && (node.kind === 'if'
            ? <><circle cx={node.x + 132} cy={node.y + 37} r="4" fill="#9ee5bb" stroke="white" /><circle cx={node.x + 132} cy={node.y + 82} r="4" fill="#eab091" stroke="white" /></>
            : <circle cx={node.x + 132} cy={node.y + 56} r="4" fill="#e8e8e9" stroke="white" />)}
          {index > 0 && <circle cx={node.x} cy={node.y + 56} r="4" fill="#e8e8e9" stroke="white" />}
          <text x={node.x + 66} y={node.y + 134} textAnchor="middle" className={`hero-small ${state === 'error' ? 'hero-error' : ''}`}>
            {state === 'error' ? '× 請求失敗' : state === 'success' ? '✓ 成功' : state === 'activate' ? '執行中…' : '待命'}
          </text>
        </g>;
      })}
    </g>
    {failed && <g><rect x="168" y="265" width="264" height="44" rx="8" fill="#fff" stroke="#e05454" /><text x="300" y="284" textAnchor="middle" className="hero-small hero-error">HTTP 請求失敗 · 檢查請求設定</text><text x="300" y="301" textAnchor="middle" className="hero-small">{time >= 6 ? 'URL 已修正，準備重新執行…' : 'URL：https://api.example.test / …'}</text></g>}
    {complete && <g><rect x="167" y="284" width="266" height="32" rx="8" fill="#edf5fc" /><text x="300" y="305" textAnchor="middle" className="hero-small">✓ {repair ? '重新執行成功' : '工作流執行成功'}　·　OUTPUT {'{ "ok": true }'}</text></g>}
  </>;
}

function BoardObject({ x, y, width = 160, height = 160, shape, text, blue = false, selected = false, holding = false }: {
  x: number; y: number; width?: number; height?: number; shape: boolean; text: string; blue?: boolean; selected?: boolean; holding?: boolean;
}) {
  return <g className="hero-board-object" style={{ transform: `translate(${x}px, ${y}px)` }}>
    {shape && <svg width={width} height={height} viewBox="0 0 100 100" preserveAspectRatio="none">
      <path d={shapePaths[2][1]} fill="#fff" stroke="#444445" strokeWidth="1" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
    </svg>}
    <foreignObject width={width} height={height} className="hero-note-object">
      <div className={`sticky-note ${shape ? 'annotation-shape' : 'annotation-sticky'} ${!shape && selected ? 'selected' : ''}`} data-hold={holding || undefined}
        style={{ width, height, minHeight: 0, background: 'transparent', padding: shape ? 15 : undefined, display: shape ? 'grid' : undefined, placeItems: shape ? 'center' : undefined, textAlign: shape ? 'center' : undefined, color: shape ? '#444445' : undefined }}>
        {!shape && <div className="sticky-note-paper-shadow"><div className="sticky-note-paper" style={{ background: blue ? '#A8DAFF' : 'var(--note-bg)' }} /></div>}
        <div className="sticky-note-text">{text}</div>
      </div>
    </foreignObject>
    {shape && selected && <g>
      <rect width={width} height={height} fill="none" stroke="#325fe6" strokeWidth="2" />
      {[[0, 0], [width / 2, 0], [width, 0], [width, height / 2], [width, height], [width / 2, height], [0, height], [0, height / 2]].map(([cx, cy], index) => <rect key={index} className="hero-resize-handle" data-corner={index} x={cx - 7} y={cy - 7} width="14" height="14" rx="3" fill="#fff" stroke="#325fe6" />)}
    </g>}
  </g>;
}

function DemoToolbar({ active }: { active: string }) {
  return <g className="hero-mini-toolbar" transform="translate(160 303)">
    <rect width="280" height="50" rx="16" fill="#fff" stroke="#e9e9ee" className="hero-toolbar-surface" />
    <path d="M 100 11 V 39" stroke="#e8e8ed" />
    {['select', 'pan', 'sticky', 'text', 'shape'].map((tool, index) => {
      const x = 7 + index * 52 + (index >= 2 ? 6 : 0);
      return <g key={tool} data-tool={tool} data-active={tool === active}>
        {tool === active && <rect x={x} y="5" width="44" height="40" rx="8" fill="#ede186" />}
        <image href={`/images/editor/${tool}.svg`} x={x + 10} y="13" width="24" height="24" style={tool === active ? { filter: 'brightness(0) invert(1)' } : undefined} />
      </g>;
    })}
  </g>;
}

function DemoCursor({ frame, opacity }: { frame: BoardFrame; opacity: number }) {
  const { x, y } = frame.cursor;
  const labelX = Math.max(8, Math.min(534, x + 17));
  let labelY = y + 27;
  if (labelY + 23 > 362 || (labelX < 448 && labelX + 58 > 152 && labelY + 23 > 295)) labelY = Math.min(y - 32, 272);
  labelY = Math.max(8, Math.min(339, labelY));
  return <g className="hero-demo-cursor" opacity={opacity} data-tip-x={x} data-tip-y={y} data-pressed={frame.pressed}>
    {(frame.pressed || frame.clicked) && <circle cx={x} cy={y} r="7" fill="#ede186" fillOpacity=".35" stroke="#c9b94f" />}
    {/* The original select.svg arrow tip is (4, 3), not the image origin. */}
    <image href="/images/editor/select.svg" x={x - 4} y={y - 3} width="24" height="24" />
    <g className="hero-cursor-label"><rect x={labelX} y={labelY} width="58" height="23" rx="6" fill="#ede186" /><text x={labelX + 29} y={labelY + 16} textAnchor="middle" className="hero-small">設計夥伴</text></g>
  </g>;
}

function Whiteboard({ frame, marker }: { frame: BoardFrame; marker: string }) {
  const { time, shapes, second, source, target, cursor } = frame;
  const endpoint = frame.connecting ? cursor : target;
  const [path] = getSmoothStepPath({ sourceX: source.x, sourceY: source.y, sourcePosition: Position.Right,
    targetX: endpoint.x, targetY: endpoint.y, targetPosition: Position.Left });
  return <g className="hero-board-frame" data-action={frame.resizing ? 'resize' : frame.dragging ? 'drag' : frame.connecting ? 'connect' : 'idle'}>
    {frame.dragging && time >= 5.5 && <path d="M 65 88 H 570" stroke="#2196f3" strokeWidth="1" />}
    {(frame.connected || frame.connecting) && <g className="hero-board-connection" data-end-x={endpoint.x} data-end-y={endpoint.y}><Wire path={path} progress={1} marker={marker} /></g>}
    {frame.placed && <BoardObject x={100} y={88} shape={shapes} text={typed(shapes ? '整理需求' : '收集團隊想法', time, 1.3)} />}
    {frame.direction && <g><circle cx="285" cy="168" r={frame.preview ? 10 : 4} fill={frame.preview ? '#f8eea8' : '#ede186'} stroke={frame.preview ? '#ede186' : '#fff'} />{frame.preview && <text x="285" y="173" textAnchor="middle" className="hero-board-text">→</text>}</g>}
    {frame.preview && <g opacity=".5"><BoardObject x={second.x} y={second.y} shape text="" /><Wire path={path} progress={1} marker={marker} /></g>}
    {frame.secondPlaced && <BoardObject {...second} shape={shapes} blue selected={frame.selected} holding={frame.dragging} text={typed(shapes ? '安排下一步' : '安排執行順序', time, 3.85)} />}
    {frame.connecting && <g>
      <circle cx={source.x} cy={source.y} r="6" fill="#f8eea8" stroke="#fff" />
      <circle cx={target.x} cy={target.y} r="6" fill={frame.snap ? '#f8eea8' : '#e8e8e9'} stroke={frame.snap ? '#ede186' : '#fff'} />
    </g>}
    {time >= 8.6 && <text x="300" y="279" textAnchor="middle" className="hero-small">✓ {shapes ? '從想法到流程，連起下一步' : '想法已整理，準備一起行動'}</text>}
  </g>;
}

export default function HeroAnimation() {
  const container = useRef<HTMLElement>(null);
  const [visible, setVisible] = useState(false);
  const marker = useId().replace(/[^a-zA-Z0-9_-]/g, '') + '-arrow';
  const [clock, setClock] = useState({ index: 0, elapsed: 0, initialScene: true });
  const [reduced, setReduced] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const [hidden, setHidden] = useState(document.hidden);
  useEffect(() => {
    const element = container.current;
    if (!element) return;
    if (!('IntersectionObserver' in window)) { setVisible(true); return; }
    const observer = new IntersectionObserver(entries => {
      setVisible(entries.some(entry => entry.isIntersecting));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => setReduced(media.matches);
    const visibility = () => setHidden(document.hidden);
    media.addEventListener('change', update);
    document.addEventListener('visibilitychange', visibility);
    return () => { media.removeEventListener('change', update); document.removeEventListener('visibilitychange', visibility); };
  }, []);
  useEffect(() => {
    if (reduced || hidden || !visible) return;
    let last = performance.now();
    const timer = window.setInterval(() => {
      const now = performance.now();
      const delta = Math.min(now - last, 250);
      last = now;
      setClock(current => {
        const elapsed = current.elapsed + delta;
        return elapsed >= scenes[current.index].duration
          ? { index: (current.index + 1) % scenes.length, elapsed: 0, initialScene: false }
          : { ...current, elapsed };
      });
    }, 50);
    return () => window.clearInterval(timer);
  }, [reduced, hidden, visible]);
  const scene = scenes[reduced ? 0 : clock.index];
  const elapsed = reduced ? 8000 : clock.elapsed;
  const time = elapsed / 1000;
  const boardTime = Math.max(0, time - .55);
  const board = scene.kind === 'notes' || scene.kind === 'shapes';
  const boardFrame = getBoardFrame(boardTime, scene.kind === 'shapes');
  const entrance = clock.initialScene ? 1 : clamp(elapsed / 550);
  const exit = clamp((elapsed - scene.duration + 550) / 550);
  return <figure ref={container} className="hero-animation" aria-label="工作流與白板工具動畫示範" data-paused={reduced || hidden || !visible}>
    <figcaption className="hero-demo-label">操作示範</figcaption>
    <div className="hero-animation-viewport">
      <div className="hero-animation-scene" data-scene={scene.kind} style={{ opacity: reduced ? 1 : entrance * (1 - exit), transform: `translateY(${reduced ? 0 : (1 - entrance) * 24 - exit * 36}px)` }}>
        <svg viewBox="0 0 600 370" aria-hidden="true">
          <defs><marker id={marker} viewBox="0 0 12 12" refX="11" refY="6" markerWidth="12" markerHeight="12" markerUnits="userSpaceOnUse" orient="auto"><path d="M 5 2 L 11 6 L 5 10" fill="none" stroke="#b1b1b7" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" /></marker></defs>
          {board ? <Whiteboard frame={boardFrame} marker={marker} /> : <Workflow initialScene={clock.initialScene} time={time} branch={scene.kind === 'branch'} repair={scene.kind === 'repair'} marker={marker} />}
        </svg>
      </div>
      {board && <svg viewBox="0 0 600 370" className="hero-toolbar-layer" aria-hidden="true"><DemoToolbar active={boardFrame.activeTool} /></svg>}
      {board && <svg viewBox="0 0 600 370" className="hero-cursor-layer" aria-hidden="true"><DemoCursor frame={boardFrame} opacity={clamp((elapsed - 550) / 150) * clamp((scene.duration - elapsed - 550) / 150)} /></svg>}
    </div>
  </figure>;
}
