type Point = { x: number; y: number };
const progress = (time: number, start: number, end: number) => {
  const p = Math.max(0, Math.min(1, (time - start) / (end - start)));
  return p * p * (3 - 2 * p);
};
const move = (time: number, stops: readonly (readonly [number, number, number])[]): Point => {
  for (let i = 1; i < stops.length; i++) {
    const a = stops[i - 1], b = stops[i];
    if (time <= b[0]) {
      const p = progress(time, a[0], b[0]);
      return { x: a[1] + (b[1] - a[1]) * p, y: a[2] + (b[2] - a[2]) * p };
    }
  }
  const last = stops[stops.length - 1];
  return { x: last[1], y: last[2] };
};

/** One frame drives the pointer hotspot, objects, handles, ports and tool state. */
export function getBoardFrame(time: number, shapes: boolean) {
  const drag = shapes ? 1 : progress(time, 4.8, 5.6);
  const resize = shapes ? progress(time, 6.35, 7.35) : 0;
  const second = { x: 350 + 20 * drag, y: 108 - 20 * drag, width: 160 + 30 * resize, height: 160 - 35 * resize };
  const source = { x: 260, y: 168 };
  const target = { x: second.x, y: second.y + second.height / 2 };
  const handle = { x: second.x + second.width, y: second.y + second.height };
  let cursor = shapes
    ? move(time, [[0, 403, 328], [.5, 403, 328], [1.1, 180, 168], [2.6, 180, 168], [3.2, 285, 168], [3.8, 285, 168], [4.4, 450, 168], [5.4, 450, 168], [6.2, 530, 248], [6.35, 530, 248], [7.35, 560, 213], [7.5, 560, 213], [8.2, 560, 260]])
    : move(time, [[0, 299, 328], [.5, 299, 328], [1.1, 180, 168], [2.5, 180, 168], [3, 299, 328], [3.2, 299, 328], [3.65, 430, 188], [4.8, 430, 188], [5.6, 450, 168], [5.8, 450, 168], [6.3, 260, 168], [6.4, 260, 168], [7.3, 370, 168], [7.5, 370, 168], [8.2, 560, 260]]);
  const resizing = shapes && time >= 6.35 && time <= 7.5;
  const dragging = !shapes && time >= 4.8 && time <= 5.6;
  const connecting = !shapes && time >= 6.4 && time < 7.45;
  if (resizing) cursor = handle;
  if (dragging) cursor = { x: second.x + 80, y: second.y + 80 };
  const clickTimes = shapes ? [.3, 1.1, 3.65, 5.4] : [.3, 1.1, 3.1, 3.65];
  return {
    time, shapes, second, source, target, handle, cursor, resizing, dragging, connecting,
    pressed: resizing || dragging || connecting,
    clicked: clickTimes.some(t => time >= t && time < t + .15),
    placed: time >= 1.1,
    secondPlaced: time >= 3.65,
    selected: shapes ? time >= 5.4 && time < 8.3 : dragging,
    preview: shapes && time >= 3.2 && time < 3.65,
    direction: shapes && time >= 2.6 && time < 3.65,
    connected: shapes ? time >= 3.65 : time >= 7.45,
    snap: connecting && Math.hypot(cursor.x - target.x, cursor.y - target.y) <= 12,
    activeTool: time < .3 ? 'select' : time < 1.15 ? shapes ? 'shape' : 'sticky'
      : !shapes && time >= 3.1 && time < 3.7 ? 'sticky' : 'select',
  };
}
export type BoardFrame = ReturnType<typeof getBoardFrame>;
