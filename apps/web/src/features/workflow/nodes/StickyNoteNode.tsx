import { useEffect, useRef, useState } from "react";
import { Handle, NodeResizeControl, Position, useInternalNode, type NodeProps } from "@xyflow/react";
import { useStickyNoteActions } from "./StickyNoteActions";
import type { WorkflowNode } from "../types/workflow";
import type { AnnotationStyle } from "../components/AnnotationPanel";
import { shapes } from "../components/shapeOptions";

const resizeCorners = ["top-left", "top-right", "bottom-left", "bottom-right"] as const;
const minimumNoteSize = 96;

export default function StickyNoteNode({
  id,
  data,
  selected,
}: NodeProps<WorkflowNode>) {
  const { commitText, canResize, stopCapture } = useStickyNoteActions();
  const { kind = "sticky", ...appearance } = (data.config ?? {}) as AnnotationStyle;
  const node = useInternalNode<WorkflowNode>(id);
  const width = kind === "sticky" ? node?.width : undefined;
  const height = kind === "sticky" ? node?.height : undefined;
  const shape = kind === "shape" && appearance.shapeIndex !== undefined ? shapes[appearance.shapeIndex] : undefined;
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(data.label);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const displayText = data.label || "雙擊輸入內容...";
  const content = appearance.bullets
    ? <ul>{displayText.split("\n").map((line, i) => <li key={i}>{line}</li>)}</ul> : displayText;

  useEffect(() => {
    if (!editing) setDraft(data.label);
  }, [data.label, editing]);

  useEffect(() => {
    if (editing) inputRef.current?.focus();
  }, [editing]);

  const finish = () => {
    if (!editing) return;
    setEditing(false);
    commitText(id, draft);
  };

  return (
    <div
      className={`sticky-note annotation-${kind} ${selected ? "selected" : ""} ${height === undefined ? "" : "sticky-note-sized"}`}
      style={{ color: appearance.color, backgroundColor: shape ? "transparent" : appearance.backgroundColor, opacity: appearance.opacity,
        fontFamily: appearance.fontFamily, fontSize: appearance.fontSize, textAlign: appearance.textAlign,
        fontWeight: appearance.bold ? 700 : undefined, textDecoration: appearance.strike ? "line-through" : undefined,
        borderRadius: appearance.borderRadius, borderWidth: shape ? 0 : appearance.borderWidth, borderColor: appearance.borderColor,
        width, height, minHeight: height }}
      onDoubleClick={(event) => {
        event.stopPropagation();
        setDraft(data.label);
        setEditing(true);
      }}
      title={editing ? "Ctrl+Enter 完成編輯" : "雙擊編輯便條紙"}
    >
      {shape && <svg className="annotation-geometry" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        <path d={shape[1]} fill={appearance.backgroundColor ?? "#FFFFFF"} stroke={appearance.borderColor ?? "#444445"} strokeWidth={appearance.borderWidth ?? 1} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
      </svg>}
      <Handle className={kind === 'sticky' ? 'note-port note-port-left' : undefined} type="target" position={Position.Left} id="in" />
      {kind === 'sticky' && <Handle className="note-port note-port-top" type="target" position={Position.Top} id="in-top" />}
      {editing ? (
        <textarea
          ref={inputRef}
          className="sticky-note-input nodrag nopan nowheel"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={finish}
          onKeyDown={(event) => {
            // 輸入模式不讓編輯器 Delete、複製貼上等快捷鍵接管。
            event.stopPropagation();
            if (event.key === "Escape") {
              event.preventDefault();
              setDraft(data.label);
              setEditing(false);
            }
            if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
              event.preventDefault();
              finish();
            }
          }}
          placeholder="輸入便條紙內容..."
        />
      ) : (
        <div className={`sticky-note-text${height === undefined ? "" : " nowheel"}`}>
          {appearance.link && /^https?:\/\//i.test(appearance.link)
            ? <a href={appearance.link} target="_blank" rel="noopener noreferrer">{content}</a> : content}
        </div>
      )}
      <Handle className={kind === 'sticky' ? 'note-port note-port-right' : undefined} type="source" position={Position.Right} id="out" />
      {kind === 'sticky' && <Handle className="note-port note-port-bottom" type="source" position={Position.Bottom} id="out-bottom" />}
      {kind === "sticky" && selected && canResize && !editing && resizeCorners.map((position) => (
        <NodeResizeControl
          key={position}
          position={position}
          className="sticky-note-resize-control nopan"
          minWidth={minimumNoteSize}
          minHeight={minimumNoteSize}
          onResizeStart={stopCapture}
          onResizeEnd={stopCapture}
        />
      ))}
    </div>
  );
}
