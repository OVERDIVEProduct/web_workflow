/** The same collaborator pointer is used by the editor and public feature tour. */
export default function CollaboratorCursor({ x, y, name, color = '#475569' }: {
  x: number; y: number; name: string; color?: string;
}) {
  return <div className="editor-remote-cursor" style={{ left: x, top: y, color }}>
    <svg width="15" height="20" viewBox="0 0 15 20" aria-hidden="true"><path d="M1 1 L1 16 L5 12 L9 19 L12 17 L8 10 L14 9 Z" fill="currentColor" stroke="white" /></svg>
    <span style={{ backgroundColor: color }}>{name}</span>
  </div>;
}
