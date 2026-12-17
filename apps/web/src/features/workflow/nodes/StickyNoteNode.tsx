import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Handle, NodeResizeControl, Position, useInternalNode, useNodeConnections, type NodeProps } from "@xyflow/react";
import { useStickyNoteActions } from "./StickyNoteActions";
import type { WorkflowNode } from "../types/workflow";
import type { AnnotationStyle } from "../components/AnnotationPanel";
import { fixedAspectShapeIndexes, getShapeTextLayout, resizableShapeIndexes, shapes } from "../components/shapeOptions";
import { annotationHandleId, annotationPortEnabled, annotationSides, type AnnotationSide } from "../annotationConnections";
import { getTemplateTextPadding } from "../templates/catalog";
import MarkdownText from "../components/MarkdownText";
import { useShapeTextBounds } from "./useShapeTextBounds";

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
  const { finishText, commitText, canEdit, canResize, stopCapture, onEditingChange, readOnly } = useStickyNoteActions();
  const requestedEdit = useContext(TemplateEditRequestContext) === id;
  const { kind = "sticky", ...appearance } = (data.config ?? {}) as AnnotationStyle;
  const geometry = data.templateGeometry;
  const connections = useNodeConnections({ id });
  const connectedHandles = new Set(connections.map(connection =>
    connection.source === id ? connection.sourceHandle : connection.targetHandle));
  const node = useInternalNode<WorkflowNode>(id);
  const shapeIndex = appearance.shapeIndex ?? (appearance.borderRadius === 80 ? 0 : appearance.borderRadius ? 2 : 1);
  const shapeLayout = kind === "shape" ? getShapeTextLayout(shapeIndex) : undefined;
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
  const templateShape = kind !== "shape" ? (kind === "sticky" ? "note" : "text")
    : (["ellipse", "rectangle", "rounded", "diamond"] as const)[shapeIndex];
  const templatePadding = geometry && templateShape
    ? getTemplateTextPadding(templateShape, data.templateTextScale ?? 1,
      data.timelineRole === "milestone" || (shapeIndex === 0 && !data.label)) : undefined;
  const [editing, setEditing] = useState(false);
  const renderPort = (type: "source" | "target", side: AnnotationSide) => {
    if (!node) return null;
    const handleId = annotationHandleId(node, type, side);
    const enabled = Boolean(isConnectable && !editing && annotationPortEnabled(node, type, side));
    return <Handle key={`${type}-${side}`} type={type} position={templatePorts[side]} id={handleId}
      className={`annotation-port ${geometry ? "template-annotation-port " : ""}${portClass(side) ?? ""}${connectedHandles.has(handleId) ? " connected" : ""}`}
      isConnectable={enabled} isConnectableStart={enabled && type === "source"} isConnectableEnd={enabled && type === "target"}
      tabIndex={enabled && type === "source" ? 0 : -1}
      aria-label={`${({ left: "左", right: "右", top: "上", bottom: "下" } as const)[side]}側${type === "source" ? "起點" : "終點"}連接點`} />;
  };
  const composing = useRef(false);
  const original = useRef(data.label);
  const [draft, setDraft] = useState(data.label);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const noteRef = useRef<HTMLDivElement>(null);
  const displayText = data.label || (geometry || readOnly ? "" : "雙擊輸入內容...");
  const content = <MarkdownText text={displayText} bullets={appearance.bullets} />;
  const textBounds = useShapeTextBounds({
    root: noteRef, index: kind === "shape" ? shapeIndex : undefined,
    width: geometry?.width ?? Math.max(minimumShapeSize, width ?? minimumShapeSize),
    height: geometry?.height ?? minimumHeight ?? minimumShapeSize,
    fixedSize: Boolean(geometry), editing, content: editing ? draft : displayText,
    fontFamily: appearance.fontFamily, fontSize: appearance.fontSize, bold: appearance.bold,
    bullets: appearance.bullets,
    link: appearance.link, strokeWidth: appearance.borderWidth ?? 1,
    templatePadding,
  });
  const wrapText = (body: ReactNode) => shape || geometry
    ? <div className="shape-text-region nowheel" style={textBounds.regionStyle}>{body}</div>
    : body;

  useEffect(() => {
    if (!editing) {
      original.current = data.label;
      composing.current = false;
      setDraft(data.label);
    }
  }, [data.label, editing]);

  useEffect(() => {
    if (requestedEdit && (!canEdit || canEdit(id))) setEditing(true);
  }, [requestedEdit, canEdit, id]);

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
    if ((!autoHeight && !geometry) || !editing || !input) return;
    input.style.height = "0px";
    input.style.height = `${input.scrollHeight}px`;
  }, [autoHeight, geometry, editing, draft, width, appearance.fontFamily, appearance.fontSize, appearance.bold, shapeIndex]);

  useEffect(() => {
    if (!editing) return;
    const blurOutside = (event: PointerEvent) => {
      // The lock button asks the editor to finish synchronously, before changing permissions.
      if (event.target instanceof Element && event.target.closest("[data-board-lock]")) return;
      if (event.target instanceof Node && !noteRef.current?.contains(event.target)) {
        inputRef.current?.blur();
      }
    };
    document.addEventListener("pointerdown", blurOutside, true);
    return () => document.removeEventListener("pointerdown", blurOutside, true);
  }, [editing]);

  const finish = () => {
    const input = inputRef.current;
    if (!editing || !input) return false;
    if (composing.current) {
      window.alert("輸入法仍在組字，請先完成選字再鎖定。");
      input.focus({ preventScroll: true });
      return false;
    }
    if ((canEdit && !canEdit(id)) || commitText(id, input.value, original.current) === false) {
      window.alert("文字尚未儲存，請確認白板權限、連線或協作者的修改。可先複製輸入內容。");
      return false;
    }
    setEditing(false);
    return true;
  };
  useLayoutEffect(() => {
    if (!editing || !finishText) return;
    finishText.current = finish;
    return () => { if (finishText.current === finish) finishText.current = null; };
  });

  return (
    <div
      ref={noteRef}
      data-shape={shape?.[0]}
      className={`sticky-note annotation-${kind} ${selected ? "selected" : ""}${geometry ? " template-annotation" : ""}${height === undefined ? "" : " sticky-note-sized"}`}
      style={{ color: appearance.color, backgroundColor: shape || kind === "sticky" ? "transparent" : appearance.backgroundColor, opacity: appearance.opacity,
        fontFamily: appearance.fontFamily, fontSize: appearance.fontSize,
        textAlign: appearance.textAlign ?? shapeLayout?.textAlign ?? (kind === "text" && !geometry ? "center" : undefined),
        padding: geometry ? 0 : shapeLayout?.padding.map(value => `${value}px`).join(" "),
        justifyContent: shapeLayout ? (shapeLayout.verticalAlign === "top" ? "flex-start" : "center") : undefined,
        alignContent: shapeLayout ? (shapeLayout.verticalAlign === "top" ? "start" : "center") : undefined,
        fontWeight: appearance.bold ? 700 : undefined, textDecoration: appearance.strike ? "line-through" : undefined,
        borderRadius: appearance.borderRadius, borderWidth: shape || (geometry && kind !== "shape") ? 0 : appearance.borderWidth, borderColor: appearance.borderColor,
        width: shape ? textBounds.size.width : width,
        height: shape ? textBounds.size.height : height, minHeight: minimumHeight }}
      onDoubleClick={(event) => {
        event.stopPropagation();
        if (editing) return;
        if (canEdit && !canEdit(id)) return;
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
      title={readOnly ? "唯讀" : editing ? (geometry ? "Enter 完成編輯" : "Ctrl+Enter 完成編輯") : kind === "sticky" ? "雙擊編輯便條紙（支援 Markdown）" : "雙擊編輯文字（支援 Markdown）"}
    >
      {kind === "sticky" && <div className="sticky-note-paper-shadow" aria-hidden="true">
        <div className="sticky-note-paper" style={{ backgroundColor: appearance.backgroundColor ?? "var(--note-bg)" }} />
      </div>}
      {shape && <svg className="annotation-geometry" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        <path d={shape[1]} fill={appearance.backgroundColor ?? "#FFFFFF"} stroke={appearance.borderColor ?? "#444445"} strokeWidth={appearance.borderWidth ?? 1} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
      </svg>}
      {annotationSides.map(side => renderPort("target", side))}
      {wrapText(editing ? (
        <textarea
          ref={inputRef}
          aria-label={kind === "sticky" ? "便條紙內容（Markdown）" : kind === "shape" ? "形狀文字內容（Markdown）" : "文字內容（Markdown）"}
          className="sticky-note-input nodrag nopan nowheel"
          value={draft}
          onCompositionStart={() => { composing.current = true; }}
          onCompositionEnd={event => {
            composing.current = false;
            setDraft(event.currentTarget.value);
          }}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={(event) => {
            if (!composing.current && !event.currentTarget.parentElement?.contains(event.relatedTarget)) finish();
          }}
          onKeyDown={(event) => {
            // 輸入模式不讓編輯器 Delete、複製貼上等快捷鍵接管。
            event.stopPropagation();
            if (composing.current || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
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
      ))}
      {annotationSides.map(side => renderPort("source", side))}
      {!geometry && (kind === "sticky" || kind === "text" || resizableShape) && selected && canResize && !editing && resizeCorners.map((position) => (
        <NodeResizeControl
          key={position}
          position={position}
          className={`sticky-note-resize-control nopan${resizableShape ? " shape-resize-control" : ""}`}
          minWidth={kind === "text" || resizableShape ? minimumShapeSize : minimumNoteSize}
          minHeight={kind === "text" ? 40 : resizableShape ? minimumShapeSize : minimumNoteSize}
          keepAspectRatio={kind === "shape" && fixedAspectShapeIndexes.has(shapeIndex)}
          shouldResize={resizableShape ? (_, next) => textBounds.fits(next.width, next.height) : undefined}
          onResizeStart={stopCapture}
          onResizeEnd={stopCapture}
        />
      ))}
    </div>
  );
}
