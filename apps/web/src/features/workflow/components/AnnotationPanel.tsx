import { usePreferences } from "../../preferences/preferences";
import { t } from "../../preferences/translations";
import { useEffect, useId, useImperativeHandle, useRef, useState, type Ref } from "react";
import type { CSSProperties } from "react";
import ColorEditor from "./ColorEditor";
import ColorOpenButton from "./ColorOpenButton";
import { shapes } from "./shapeOptions";
import StickyNoteDragPreview, { type StickyNoteDropTarget } from "./StickyNoteDragPreview";

export type AnnotationKind = "sticky" | "text" | "shape";
export type AnnotationStyle = {
  kind?: AnnotationKind;
  backgroundColor?: string;
  color?: string;
  opacity?: number;
  fontFamily?: string;
  fontSize?: number;
  minimumHeight?: number;
  bold?: boolean;
  strike?: boolean;
  bullets?: boolean;
  link?: string;
  textAlign?: CSSProperties["textAlign"];
  borderRadius?: number;
  shapeIndex?: number;
  borderWidth?: number;
  borderColor?: string;
};

const palette = ["#FFFFFF", "#E6E6E6", "#FFAFA3", "#FFD3A8", "#FFE299",
  "#B3EFBD", "#B3F4EF", "#A8DAFF", "#D3BDFF", "#FFA8DB"];
const alignments = [["left", "editorAlignLeft"], ["center", "editorCenter"], ["right", "editorAlignRight"], ["justify", "editorJustifyWithLastLineLeft"]] as const;

export function AnnotationPanel({ beforeLock, style, onChange: commitChange, onBack, disabled = false, readOnly = false, stickyCreation }: {
  beforeLock?: Ref<() => boolean>;
  style: AnnotationStyle;
  onChange: (change: AnnotationStyle) => void;
  onBack: () => void;
  disabled?: boolean;
  readOnly?: boolean;
  stickyCreation?: {
    disabled: boolean;
    getDropTarget: (point: { x: number; y: number }) => StickyNoteDropTarget | undefined;
    onCreate: (target: StickyNoteDropTarget, style: AnnotationStyle) => void;
  };
}) {
  const { language } = usePreferences();
  const [colorField, setColorField] = useState<"backgroundColor" | "color" | "borderColor" | null>(null);
  const [editingLink, setEditingLink] = useState(false);
  const [linkError, setLinkError] = useState("");
  const linkErrorId = useId();
  useEffect(() => {
    if (disabled) { setColorField(null); setEditingLink(false); }
  }, [disabled]);
  const sticky = !style.kind || style.kind === "sticky";
  const onChange = (change: AnnotationStyle) => {
    if (readOnly) return;
    if (!disabled || (sticky && Object.keys(change).every(key => key === "backgroundColor" || key === "opacity"))) commitChange(change);
  };
  const link = useRef<HTMLInputElement>(null);
  useImperativeHandle(beforeLock, () => () => {
    const input = link.current;
    if (!input || input.value === input.defaultValue) return true;
    if (!input.reportValidity()) return false;
    if (disabled || readOnly) return false;
    onChange({ link: input.value.trim() });
    return true;
  });
  const background = style.backgroundColor ?? (style.kind === "shape" ? "#FFFFFF" : "#FFF2A8");
  const foreground = style.color ?? (style.kind === "sticky" || !style.kind ? "#625629" : "#444445");
  const stroke = style.borderColor ?? "#444445";
  const opacity = Math.round((style.opacity ?? 1) * 100);
  const currentColor = colorField === "color" ? foreground : colorField === "borderColor" ? stroke : background;
  const shapeIndex = style.shapeIndex ?? (style.borderRadius === 80 ? 0 : style.borderRadius ? 2 : 1);
  const textAlign = style.kind === "shape" ? "center" : style.textAlign ?? (style.kind === "text" ? "center" : "left");
  const colors = (field: NonNullable<typeof colorField>, label: string, value: string) =>
    <div className="annotation-color-row"><span>{label}</span><button type="button" onClick={() => setColorField(field)} aria-label={t(language, "editorEditLabel", { label })}><i style={{ backgroundColor: value }} />＋</button></div>;
  return <aside className={`editor-tool-panel annotation-panel${sticky ? " annotation-panel-sticky" : ""}`} aria-label={t(language, "editorStyleSettings")}>
    {colorField ? <fieldset className="annotation-edit-controls" disabled={readOnly || (disabled && !(sticky && colorField === "backgroundColor"))}><ColorEditor color={currentColor === "transparent" ? "#FFFFFF" : currentColor} opacity={opacity} palette={palette}
      onBack={() => setColorField(null)} onColor={color => onChange({ [colorField]: color })}
      onOpacity={value => onChange({ opacity: value / 100 })} /></fieldset> : <>
      <div className="style-panel-heading">
        <ColorOpenButton onBack={onBack} />
        <h2>{style.kind === "text" ? t(language, "editorTextFormatting") : style.kind === "shape" ? t(language, "editorShapeSettings") : t(language, "boardModeStickyNotes")}</h2>
      </div>
      {readOnly ? <p className="annotation-selection-hint" role="status">{t(language, "editorReadOnlyStyle")}</p> : disabled && <p className="annotation-selection-hint" role="status">{t(language, "editorSelectToEdit", { kind: style.kind === "shape" ? t(language, "editorShape") : style.kind === "text" ? t(language, "text") : t(language, "editorNote") })}</p>}
      <fieldset className="annotation-edit-controls annotation-fill-controls" disabled={readOnly || (disabled && !sticky)}>
      {style.kind !== "text" && <>
        {style.kind !== "shape" && <>{colors("backgroundColor", t(language, "editorFillColor"), background)}
        <div className="annotation-palette">{palette.map(color => <button key={color} type="button" aria-label={color} aria-pressed={color === background} style={{ backgroundColor: color }} onClick={() => onChange({ backgroundColor: color })} />)}</div>
        </>}
        {style.kind === "shape" && <>
          <div className="shape-color-chips" role="group" aria-label={t(language, "editorFillColor")}>
            <button aria-label={t(language, "editorNoFill")} title={t(language, "editorNoFill")} aria-pressed={background === "transparent"} onClick={() => onChange({backgroundColor:"transparent"})}><img src="/images/editor/shape-no-color.svg" width="24" height="24" alt="" /></button>
            {["#FFFFFF","#444445","#F5DF73","#F3A8AC","#AADBC8","#97E1EE","#B2C8F6"].map(color =>
              <button key={color} aria-label={color} aria-pressed={background === color} style={{backgroundColor:color}} onClick={() => onChange({backgroundColor:color})} />)}
            <button aria-label={t(language, "editorEditFillColor")} onClick={() => setColorField("backgroundColor")}><img src="/images/navigation/board-add.svg" width="24" height="24" alt="" /></button>
          </div>
          <div className="shape-options" role="group" aria-label={t(language, "editorShape")}>
            {shapes.map(([name], index) => <button key={name} type="button" title={t(language, name)} aria-label={t(language, name)}
              aria-pressed={shapeIndex === index}
              onClick={() => onChange({shapeIndex:index})}><img width="23" height="23" src={`/images/editor/shape-${index}.svg`} alt="" /></button>)}
          </div>
          <div className="shape-stroke-controls">
            <label>{t(language, "editorStrokeWidth")}<span><input type="number" aria-label={t(language, "editorStrokeWidth")} min={0} max={20} value={style.borderWidth ?? 1} onChange={e => onChange({ borderWidth: Math.max(0, Math.min(20, Number(e.target.value))) })} /> px</span></label>
            <div>{t(language, "editorStrokeColor")}<div className="shape-color-chips" role="group" aria-label={t(language, "editorStrokeColor")}>
              <button title={t(language, "editorNoStroke")} aria-label={t(language, "editorNoStroke")} aria-pressed={stroke === "transparent"} onClick={() => onChange({borderColor:"transparent"})}><img src="/images/editor/shape-no-color.svg" width="24" height="24" alt="" /></button>
              <button title={t(language, "editorDarkGrayStroke")} aria-label={t(language, "editorDarkGrayStroke")} style={{backgroundColor:"#444445"}} onClick={() => onChange({borderColor:"#444445"})} />
              <button title={t(language, "editorEditStrokeColor")} aria-label={t(language, "editorEditStrokeColor")} onClick={() => setColorField("borderColor")}><img src="/images/navigation/board-add.svg" width="24" height="24" alt="" /></button>
            </div></div>
          </div>
          <hr className="shape-divider" />
        </>}
      </>}
      </fieldset>
      <fieldset className="annotation-edit-controls" disabled={readOnly || disabled}>
      <section className="annotation-text-controls" aria-label={t(language, "editorTextFormatting")}>
        <h2>{t(language, "editorTextFormatting")}</h2>
        <div className="shape-color-chips" role="group" aria-label={t(language, "editorTextColor")}>
          {["#FFFFFF","#444445","#F5DF73","#F3A8AC","#AADBC8","#97E1EE","#B2C8F6"].map(color =>
            <button key={color} aria-label={color} aria-pressed={color === foreground} style={{backgroundColor:color}} onClick={() => onChange({color})} />)}
          <button title={t(language, "editorEditTextColor")} aria-label={t(language, "editorEditTextColor")} onClick={() => setColorField("color")}><img src="/images/navigation/board-add.svg" width="24" height="24" alt="" /></button>
        </div>
        <div className="annotation-font-row">
          <select aria-label={t(language, "editorFont")} value={style.fontFamily ?? "Noto Sans TC"} onChange={e => onChange({fontFamily:e.target.value})}><option>Noto Sans TC</option><option>Inter</option></select>
          <label><input aria-label={t(language, "editorFontSize")} type="number" min={8} max={96} key={style.fontSize ?? 14} defaultValue={style.fontSize ?? 14}
            onBlur={e => { const size = Math.max(8, Math.min(96, Number(e.target.value) || 14)); e.target.value = String(size); onChange({fontSize:size}); }}
            onKeyDown={e => { if (e.key === "Enter") e.currentTarget.blur(); }} />px</label>
        </div>
        <div className="annotation-align" role="group" aria-label={t(language, "editorTextStyle")}>
          {([["bold",t(language, "markdownBold")],["strike",t(language, "editorStrikethrough")],["bullets",t(language, "editorBulletedList")]] as const).map(([key,label]) =>
            <button key={key} title={label} aria-label={label} aria-pressed={!!style[key]} onClick={() => onChange({[key]:!style[key]})}><img src={`/images/editor/text-${key}.svg`} width="16" height="16" alt="" /></button>)}
          <button title={t(language, "markdownLink")} aria-label={t(language, "markdownLink")} aria-expanded={editingLink} aria-pressed={!!style.link} onClick={() => { setLinkError(""); setEditingLink(!editingLink); }}><img src="/images/editor/text-link.svg" width="16" height="16" alt="" /></button>
        </div>
        {editingLink && <form className="annotation-link-form" onSubmit={e => { e.preventDefault(); const input = e.currentTarget.elements.namedItem("url") as HTMLInputElement; onChange({link:input.value.trim()}); setLinkError(""); setEditingLink(false); }}>
          <input ref={link} className="annotation-link-input" aria-label={t(language, "editorLinkURL")} aria-invalid={linkError ? true : undefined} aria-describedby={linkError ? linkErrorId : undefined}
            name="url" type="url" pattern="https?://.+" defaultValue={style.link ?? ""} placeholder="https://" autoFocus
            onInvalid={e => setLinkError(e.currentTarget.validationMessage)}
            onInput={e => { if (linkError) setLinkError(e.currentTarget.validity.valid ? "" : e.currentTarget.validationMessage); }} />
          <button type="submit" className="annotation-link-apply">{t(language, "editorApply")}</button>
          {linkError && <p id={linkErrorId} className="annotation-link-error" role="alert">{linkError}</p>}
        </form>}
        <div role="group" aria-label={t(language, "editorTextAlignment")} className="annotation-align">{alignments.map(([value, label]) => <button type="button" key={value} title={t(language, label)} aria-label={t(language, label)} aria-pressed={textAlign === value} disabled={style.kind === "shape" && value !== "center"} onClick={() => onChange({ textAlign: value })}><img src={`/images/editor/text-${value}.svg`} width="16" height="16" alt="" /></button>)}</div>
      </section>
      </fieldset>
      {(style.kind === "sticky" || !style.kind) && stickyCreation && <StickyNoteDragPreview style={style} {...stickyCreation} />}
    </>}
  </aside>;
}
