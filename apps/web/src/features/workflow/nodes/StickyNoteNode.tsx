import { usePreferences } from "../../preferences/preferences";
import { t } from "../../preferences/translations";
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Handle, NodeResizeControl, Position, useInternalNode, useNodeConnections, type NodeProps } from "@xyflow/react";
import { useStickyNoteActions } from "./StickyNoteActions";
import type { WorkflowNode } from "../types/workflow";
import type { AnnotationStyle } from "../components/AnnotationPanel";
import { defaultShapeSize, minimumShapeSize, getShapeTextLayout, resizableShapeIndexes, shapes } from "../components/shapeOptions";
import { annotationHandleId, annotationPortEnabled, annotationSides, type AnnotationSide } from "../annotationConnections";
import { getTemplateTextPadding } from "../templates/catalog";
import MarkdownText from "../components/MarkdownText";
import { useShapeTextBounds } from "./useShapeTextBounds";
import ShapeResizeControls from "./ShapeResizeControls";
import StickyNotePaper from "../components/StickyNotePaper";

const templatePorts = {
  left: Position.Left, right: Position.Right, top: Position.Top, bottom: Position.Bottom,
} as const;
export const TemplateEditRequestContext = createContext<string | undefined>(undefined);

const resizeCorners = ["top-left", "top-right", "bottom-left", "bottom-right"] as const;
const minimumNoteSize = 96;

export default function StickyNoteNode({
  id,
  data,
  selected,
  isConnectable,
}: NodeProps<WorkflowNode>) {
  const { language } = usePreferences();
  const { finishText, commitText, canEdit, canResize, canResizeShape, resizeShape, stopCapture, onEditingChange, onDraftChange, readOnly } = useStickyNoteActions();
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
  const autoHeight = !geometry && kind === "text";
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
      aria-label={t(language, "editorSideConnectionType", { side: ({ left: t(language, "editorLeft"), right: t(language, "editorRight"), top: t(language, "editorTop"), bottom: t(language, "editorBottom") } as const)[side], type: type === "source" ? t(language, "editorStart") : t(language, "editorEnd") })} />;
  };
  const composing = useRef(false);
  const original = useRef(data.label);
  const [draft, setDraft] = useState(data.label);
  const acceptedDraft = useRef(data.label);
  const selectionBeforeInput = useRef({ start: 0, end: 0 });
  const [textFull, setTextFull] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const noteRef = useRef<HTMLDivElement>(null);
  const displayText = data.label || (geometry || readOnly || shape ? "" : kind === "text" ? t(language, "editorEnterText") : t(language, "editorStickyPlaceholder"));
  const content = <MarkdownText text={displayText} bullets={appearance.bullets} />;
  const textBounds = useShapeTextBounds({
    root: noteRef, index: kind === "shape" ? shapeIndex : undefined,
    width: geometry?.width ?? Math.max(minimumShapeSize, width ?? defaultShapeSize),
    height: geometry?.height ?? height ?? minimumHeight ?? defaultShapeSize,
    fixedSize: Boolean(geometry), editing, content: editing ? draft : data.label,
    fontFamily: appearance.fontFamily, fontSize: appearance.fontSize, bold: appearance.bold,
    bullets: appearance.bullets,
    link: appearance.link, strokeWidth: appearance.borderWidth ?? 1,
    templatePadding,
  });
  const wrapText = (body: ReactNode) => shape || geometry
    ? <div className="shape-text-region nowheel" style={textBounds.regionStyle}>
        {body}
        {shape && !geometry && !editing && !readOnly && !data.label && !appearance.link &&
          <span className="shape-placeholder"><span>{t(language, "editorShape")}</span></span>}
      </div>
    : body;

  useEffect(() => {
    if (!shape || editing || !node || !resizeShape) return;
    const currentWidth = geometry?.width ?? width ?? defaultShapeSize;
    const currentHeight = geometry?.height ?? height ?? defaultShapeSize;
    const next = textBounds.size;
    if (next.width <= currentWidth + 1 && next.height <= currentHeight + 1) return;
    resizeShape(id, { ...next, x: node.position.x + (currentWidth - next.width) / 2,
      y: node.position.y + (currentHeight - next.height) / 2 });
  }, [shape, editing, node, resizeShape, id, geometry, width, height, textBounds.size]);

  const acceptInput = (input: HTMLTextAreaElement) => {
    const value = input.value;
    if (shape && !textBounds.fits(textBounds.size.width, textBounds.size.height, value)) {
      input.value = acceptedDraft.current;
      const { start, end } = selectionBeforeInput.current;
      input.setSelectionRange(Math.min(start, input.value.length), Math.min(end, input.value.length));
      setDraft(acceptedDraft.current);
      setTextFull(true);
      return;
    }
    acceptedDraft.current = value;
    setDraft(value);
    setTextFull(false);
  };

  useEffect(() => {
    if (!editing) {
      original.current = data.label;
      composing.current = false;
      setDraft(data.label);
      acceptedDraft.current = data.label;
      setTextFull(false);
    }
  }, [data.label, editing]);

  useEffect(() => {
    if (requestedEdit && (!canEdit || canEdit(id))) {
      acceptedDraft.current = data.label;
      setEditing(true);
    }
  }, [requestedEdit, canEdit, id]);

  useEffect(() => {
    if (!editing) return;
    onEditingChange(id);
    return () => onEditingChange(undefined);
  }, [editing, id, onEditingChange]);

  // Until blur or explicit confirmation the graph has no knowledge of this draft.
  // Report only dirty transitions, never each keystroke or unfinished IME text.
  const dirty = editing && draft !== original.current;
  useLayoutEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    onDraftChange?.(true);
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("beforeunload", warn);
      onDraftChange?.(false);
    };
  }, [dirty, onDraftChange]);

  useEffect(() => {
    if (!editing) return;
    inputRef.current?.focus(requestedEdit ? { preventScroll: true } : undefined);
    if (requestedEdit) inputRef.current?.select();
  }, [editing, requestedEdit]);

  useLayoutEffect(() => {
    const input = inputRef.current;
    if ((!autoHeight && !geometry && !shape) || !editing || !input) return;
    input.style.height = "0px";
    input.style.height = `${input.scrollHeight}px`;
  }, [autoHeight, geometry, shape, editing, draft, width, appearance.fontFamily, appearance.fontSize, appearance.bold, shapeIndex]);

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
    if (!editing || !input || readOnly) return false;
    if (composing.current) {
      window.alert(t(language, "editorFinishComposition"));
      input.focus({ preventScroll: true });
      return false;
    }
    if ((canEdit && !canEdit(id)) || commitText(id, input.value, original.current) === false) {
      window.alert(t(language, "editorTextSaveError"));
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
      className={`sticky-note annotation-${kind} ${selected ? "selected" : ""}${geometry ? " template-annotation" : ""}${height === undefined ? "" : " sticky-note-sized"}${shape && resizeShape ? " shape-fixed-size" : ""}`}
      style={{ color: appearance.color, backgroundColor: shape || kind === "sticky" ? "transparent" : appearance.backgroundColor, opacity: appearance.opacity,
        fontFamily: appearance.fontFamily, fontSize: appearance.fontSize,
        textAlign: shape ? "center" : appearance.textAlign ?? (kind === "text" && !geometry ? "center" : undefined),
        padding: geometry || shape ? 0 : undefined,
        justifyContent: shapeLayout ? "center" : undefined,
        alignContent: shapeLayout ? "center" : undefined,
        fontWeight: appearance.bold ? 700 : undefined, textDecoration: appearance.strike ? "line-through" : undefined,
        borderRadius: appearance.borderRadius, borderWidth: shape || (geometry && kind !== "shape") ? 0 : appearance.borderWidth, borderColor: appearance.borderColor,
        width: shape ? textBounds.size.width : width,
        height: shape ? textBounds.size.height : height, minHeight: minimumHeight }}
      onDoubleClick={(event) => {
        event.stopPropagation();
        if (editing) return;
        if (canEdit && !canEdit(id)) return;
        acceptedDraft.current = data.label;
        setTextFull(false);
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
      title={readOnly ? t(language, "editorReadOnly") : editing ? (geometry ? t(language, "editorEnterToFinish") : t(language, "editorCtrlEnterToFinish")) : kind === "sticky" ? t(language, "editorStickyEditHint") : t(language, "editorTextEditHint")}
    >
      {kind === "sticky" && <StickyNotePaper backgroundColor={appearance.backgroundColor} />}
      {shape && <svg className="annotation-geometry" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        <path d={shape[1]} fill={appearance.backgroundColor ?? "#FFFFFF"} stroke={appearance.borderColor ?? "#444445"} strokeWidth={appearance.borderWidth ?? 1} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
      </svg>}
      {annotationSides.map(side => renderPort("target", side))}
      {wrapText(editing ? (
        <textarea
          ref={inputRef}
          aria-label={kind === "sticky" ? t(language, "editorStickyNoteContentMarkdown") : kind === "shape" ? t(language, "editorShapeTextMarkdown") : t(language, "editorTextContentMarkdown")}
          className="sticky-note-input nodrag nopan nowheel"
          readOnly={readOnly}
          value={draft}
          aria-describedby={shape && textFull ? `shape-text-limit-${id}` : undefined}
          onPaste={event => {
            if (!shape || composing.current) return;
            const input = event.currentTarget;
            const pasted = event.clipboardData.getData("text/plain").replace(/\r\n?/g, "\n");
            const candidate = input.value.slice(0, input.selectionStart) + pasted + input.value.slice(input.selectionEnd);
            if (!textBounds.fits(textBounds.size.width, textBounds.size.height, candidate)) {
              event.preventDefault();
              setTextFull(true);
            }
          }}
          onBeforeInput={event => {
            if (composing.current) return;
            const input = event.currentTarget;
            selectionBeforeInput.current = { start: input.selectionStart, end: input.selectionEnd };
          }}
          onCompositionStart={event => {
            composing.current = true;
            selectionBeforeInput.current = { start: event.currentTarget.selectionStart, end: event.currentTarget.selectionEnd };
          }}
          onCompositionEnd={event => {
            composing.current = false;
            acceptInput(event.currentTarget);
          }}
          onChange={event => {
            if (composing.current || (event.nativeEvent instanceof InputEvent && event.nativeEvent.isComposing)) setDraft(event.target.value);
            else acceptInput(event.currentTarget);
          }}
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
              if (requestedEdit && !readOnly) commitText(id, data.label);
            }
            if (event.key === "Enter" && (event.ctrlKey || event.metaKey || (geometry && !event.shiftKey))) {
              event.preventDefault();
              finish();
            }
          }}
          placeholder={shape ? "" : t(language, "editorTypeHere")}
        />
      ) : (
        <div className={`sticky-note-text${height === undefined ? "" : " nowheel"}`}>
          {content}
          {appearance.link && /^https?:\/\//i.test(appearance.link) &&
            <a className="nodrag nopan" href={appearance.link} target="_blank" rel="noopener noreferrer">{t(language, "editorOpenLink")}</a>}
        </div>
      ))}
      {shape && editing && textFull && <div id={`shape-text-limit-${id}`} className="shape-text-limit" role="status">
        {t(language, "editorEnlargeTheShapeOrShortenTheText")}
      </div>}
      {annotationSides.map(side => renderPort("source", side))}
      {resizableShape && selected && canResize && canResizeShape !== false && !editing && !data.templateGrouped &&
        <ShapeResizeControls id={id} size={textBounds.size} fits={textBounds.fits} />}
      {!geometry && (kind === "sticky" || kind === "text") && selected && canResize && canResizeShape !== false && !editing && resizeCorners.map((position) => (
        <NodeResizeControl
          key={position}
          position={position}
          className={`sticky-note-resize-control nopan${resizableShape ? " shape-resize-control" : ""}`}
          minWidth={kind === "text" ? defaultShapeSize : minimumNoteSize}
          minHeight={kind === "text" ? 40 : minimumNoteSize}
          onResizeStart={stopCapture}
          onResizeEnd={stopCapture}
        />
      ))}
    </div>
  );
}
