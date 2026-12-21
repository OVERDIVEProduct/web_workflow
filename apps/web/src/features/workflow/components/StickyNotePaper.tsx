/** Shared paper layer for board notes, drag previews and the 404 composition. */
export default function StickyNotePaper({ backgroundColor = "var(--note-bg)" }: { backgroundColor?: string }) {
  return <div className="sticky-note-paper-shadow" aria-hidden="true">
    <div className="sticky-note-paper" style={{ backgroundColor }} />
  </div>;
}
