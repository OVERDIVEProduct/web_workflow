import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Handle, NodeResizeControl, Position, useInternalNode, type NodeProps } from "@xyflow/react";
import { useStickyNoteActions } from "./StickyNoteActions";
import type { WorkflowNode } from "../types/workflow";
import type { AnnotationStyle } from "../components/AnnotationPanel";
import { fixedAspectShapeIndexes, resizableShapeIndexes, shapes } from "../components/shapeOptions";
import { templateHandleId } from "../templates/instantiate";
import MarkdownText from "../components/MarkdownText";

const templatePorts = {
  left: Position.Left, right: Position.Right, top: Position.Top, bottom: Position.Bottom,
} as const;
export const TemplateEditRequestContext = createContext<string | undefined>(undefined);

const resizeCorners = ["top-left", "top-right", "bottom-left", "bottom-right"] as const;
const minimumNoteSize = 96;
const minimumShapeSize = 160;

export default function StickyNoteNode({
  id,
  data,
  selected,
  isConnectable,
}: NodeProps<WorkflowNode>) {
  const { commitText, canResize, stopCapture, onEditingChange } = useStickyNoteActions();
  const requestedEdit = useContext(TemplateEditRequestContext) === id;
  const { kind = "sticky", ...appearance } = (data.config ?? {}) as AnnotationStyle;
  const geometry = data.templateGeometry;
  const templateShapeConnectable = Boolean(isConnectable && kind === "shape" && !data.templateGrouped &&
    (!data.learningCell || data.learningCell.order === 0));
  const node = useInternalNode<WorkflowNode>(id);
  const shapeIndex = appearance.shapeIndex ?? (appearance.borderRadius === 80 ? 0 : appearance.borderRadius ? 2 : 1);
  const resizableShape = kind === "shape" && resizableShapeIndexes.has(shapeIndex);
  const autoHeight = !geometry && (kind === "text" || kind === "shape");
  const explicitSize = !geometry && (kind === "sticky" || kind === "text" || resizableShape);
  const width = explicitSize ? node?.width : undefined;
  const height = explicitSize && !autoHeight ? node?.height : undefined;
  const minimumHeight = autoHeight
    ? Math.max(kind === "text" ? 40 : minimumShapeSize,
      appearance.minimumHeight ?? (typeof node?.style?.height === "number" ? node.style.height : 0))
    : height;
  const shape = kind === "shape"
    ? shapes[shapeIndex] ?? shapes[1]
    : undefined;
  const portClass = (side: keyof typeof templatePorts) => kind === "shape"
    ? `shape-port shape-port-${side}` : geometry ? undefined : `note-port note-port-${side}`;
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(data.label);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const noteRef = useRef<HTMLDivElement>(null);
  const displayText = data.label || (geometry ? "" : "雙擊輸入內容...");
  const content = <MarkdownText text={displayText} bullets={appearance.bullets} />;

  useEffect(() => {
    if (!editing) setDraft(data.label);
  }, [data.label, editing]);

  useEffect(() => {
    if (requestedEdit) setEditing(true);
  }, [requestedEdit]);

  useEffect(() => {
    if (!editing) return;
    onEditingChange(id);
    return () => onEditingChange(undefined);
  }, [editing, id, onEditingChange]);

  useEffect(() => {
    if (!editing) return;
    inputRef.current?.focus(requestedEdit ? { preventScroll: true } : undefined);
    if (requestedEdit) inputRef.current?.select();
  }, [editing, requestedEdit]);

  useLayoutEffect(() => {
    const input = inputRef.current;
    if (!autoHeight || !editing || !input) return;
    input.style.height = "0px";
    input.style.height = `${input.scrollHeight}px`;
  }, [autoHeight, editing, draft, width, appearance.fontFamily, appearance.fontSize, appearance.bold]);

  useEffect(() => {
    if (!editing) return;
    const blurOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !noteRef.current?.contains(event.target)) {
        inputRef.current?.blur();
      }
    };
    document.addEventListener("pointerdown", blurOutside, true);
    return () => document.removeEventListener("pointerdown", blurOutside, true);
  }, [editing]);

  const finish = () => {
    if (!editing) return;
    setEditing(false);
    commitText(id, draft);
  };

  return (
    <div
      ref={noteRef}
      data-shape={shape?.[0]}
      className={`sticky-note annotation-${kind} ${selected ? "selected" : ""}${geometry ? " template-annotation" : ""}${height === undefined ? "" : " sticky-note-sized"}`}
      style={{ color: appearance.color, backgroundColor: shape ? "transparent" : appearance.backgroundColor, opacity: appearance.opacity,
        fontFamily: appearance.fontFamily, fontSize: appearance.fontSize, textAlign: appearance.textAlign ?? (kind === "shape" || (kind === "text" && !geometry) ? "center" : undefined),
        fontWeight: appearance.bold ? 700 : undefined, textDecoration: appearance.strike ? "line-through" : undefined,
        borderRadius: appearance.borderRadius, borderWidth: shape || (geometry && kind !== "shape") ? 0 : appearance.borderWidth, borderColor: appearance.borderColor,
        width, height, minHeight: minimumHeight }}
      onDoubleClick={(event) => {
        event.stopPropagation();
        if (editing) return;
        setDraft(data.label);
        setEditing(true);
      }}
      onPointerDown={(event) => {
        if (!editing) return;
        event.stopPropagation();
        // 點擊內距或連接點時保留焦點；文字框內沿用原生游標／選字行為。
        if (event.target !== inputRef.current) {
          event.preventDefault();
          inputRef.current?.focus();
        }
      }}
      title={editing ? (geometry ? "Enter 完成編輯" : "Ctrl+Enter 完成編輯") : kind === "sticky" ? "雙擊編輯便條紙（支援 Markdown）" : "雙擊編輯文字（支援 Markdown）"}
    >
      {shape && <svg className="annotation-geometry" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        <path d={shape[1]} fill={appearance.backgroundColor ?? "#FFFFFF"} stroke={appearance.borderColor ?? "#444445"} strokeWidth={appearance.borderWidth ?? 1} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
      </svg>}
      {geometry ? (Object.keys(templatePorts) as (keyof typeof templatePorts)[]).map(side => (
        <Handle key={side} className={`template-annotation-port ${portClass(side) ?? ""}`} type="target"
          isConnectable={templateShapeConnectable && (side === "left" || (side === "top" && !data.learningCell))}
          position={templatePorts[side]} id={templateHandleId("target", side)} />
      )) : <>
        <Handle className={portClass('left')} type="target" position={Position.Left} id="in" />
        <Handle className={portClass('top')} type="target" position={Position.Top} id="in-top" />
      </>}
      {editing ? (
        <textarea
          ref={inputRef}
          aria-label={kind === "sticky" ? "便條紙內容（Markdown）" : kind === "shape" ? "形狀文字內容（Markdown）" : "文字內容（Markdown）"}
          className="sticky-note-input nodrag nopan nowheel"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={(event) => {
            if (!event.currentTarget.parentElement?.contains(event.relatedTarget)) finish();
          }}
          onKeyDown={(event) => {
            // 輸入模式不讓編輯器 Delete、複製貼上等快捷鍵接管。
            event.stopPropagation();
            if (event.nativeEvent.isComposing) return;
            if (event.key === "Escape") {
              event.preventDefault();
              setDraft(data.label);
              setEditing(false);
              if (requestedEdit) commitText(id, data.label);
            }
            if (event.key === "Enter" && (event.ctrlKey || event.metaKey || (geometry && !event.shiftKey))) {
              event.preventDefault();
              finish();
            }
          }}
          placeholder="請輸入內容文字"
        />
      ) : (
        <div className={`sticky-note-text${height === undefined ? "" : " nowheel"}`}>
          {content}
          {appearance.link && /^https?:\/\//i.test(appearance.link) &&
            <a className="nodrag nopan" href={appearance.link} target="_blank" rel="noopener noreferrer">開啟連結</a>}
        </div>
      )}
      {geometry ? (Object.keys(templatePorts) as (keyof typeof templatePorts)[]).map(side => (
        <Handle key={side} className={`template-annotation-port ${portClass(side) ?? ""}`} type="source"
          isConnectable={templateShapeConnectable && (side === "right" || (side === "bottom" && !data.learningCell))}
          position={templatePorts[side]} id={templateHandleId("source", side)} />
      )) : <>
        <Handle className={portClass('right')} type="source" position={Position.Right} id="out" />
        <Handle className={portClass('bottom')} type="source" position={Position.Bottom} id="out-bottom" />
      </>}
      {!geometry && (kind === "sticky" || kind === "text" || resizableShape) && selected && canResize && !editing && resizeCorners.map((position) => (
        <NodeResizeControl
          key={position}
          position={position}
          className={`sticky-note-resize-control nopan${resizableShape ? " shape-resize-control" : ""}`}
          minWidth={kind === "text" || resizableShape ? minimumShapeSize : minimumNoteSize}
          minHeight={kind === "text" ? 40 : resizableShape ? minimumShapeSize : minimumNoteSize}
          keepAspectRatio={kind === "shape" && fixedAspectShapeIndexes.has(shapeIndex)}
          onResizeStart={stopCapture}
          onResizeEnd={stopCapture}
        />
      ))}
    </div>
  );
}
