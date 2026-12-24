import { usePreferences } from "../../preferences/preferences";
import { t } from "../../preferences/translations";
import { useEffect, useState } from "react";
import { MarkerType } from "@xyflow/react";
import type { WorkflowEdge } from "../types/workflow";
import ColorEditor from "./ColorEditor";
import ColorOpenButton from "./ColorOpenButton";
import { arrowFontSize, minimumArrowFontSize, maximumArrowFontSize } from "../arrowLabelStyle";
import "./arrowPanel.css";

export const arrowNames = ["editorNone", "editorOpenArrow", "editorReverseTriangle", "editorTriangle", "editorCircle", "editorDiamond"] as const;
const colors = ["#FFFFFF", "#444445", "#F5DF73", "#F3A8AC", "#AADBC8", "#97E1EE", "#B2C8F6"];
export function arrowValue(edge: WorkflowEdge, side: "start" | "end"): number {
  const value = edge.data?.[side === "start" ? "arrowStart" : "arrowEnd"];
  if (typeof value === "number" && Number.isInteger(value) && value >= 0 && value < arrowNames.length) return value;
  const marker = side === "start" ? edge.markerStart : edge.markerEnd;
  return typeof marker === "object" ? marker.type === MarkerType.ArrowClosed ? 3 : 1 : 0;
}

export default function ArrowPanel({ edge, onChange: commit, onBack, readOnly = false }: {
  readOnly?: boolean;
  edge: WorkflowEdge; onChange: (change: Partial<WorkflowEdge>) => void; onBack: () => void;
}) {
  const { language } = usePreferences();
  const onChange = (change: Partial<WorkflowEdge>) => { if (!readOnly) commit(change); };
  const [editingColor, setEditingColor] = useState(false);
  const fontSize = arrowFontSize(edge);
  const [fontDraft, setFontDraft] = useState(String(fontSize));
  useEffect(() => { setFontDraft(String(fontSize)); }, [edge.id, fontSize, readOnly]);
  function commitFontSize() {
    const next = Number(fontDraft);
    if (!readOnly && fontDraft.trim() && Number.isInteger(next) && next >= minimumArrowFontSize && next <= maximumArrowFontSize) {
      if (next !== fontSize) onChange({ labelStyle: { ...edge.labelStyle, fontSize: next } });
      setFontDraft(String(next));
    } else setFontDraft(String(fontSize));
  }
  const linked = edge.data?.arrowLinked === true;
  const color = String(edge.style?.stroke ?? "#444445");
  const start = arrowValue(edge, "start"), end = arrowValue(edge, "end");
  const path = edge.type === "overdrive" ? edge.data?.arrowPath ?? 0 : edge.type === "straight" ? 2 : edge.type === "smoothstep" || edge.type === "step" ? 0 : 1;
  function selectArrow(side: "start" | "end", value: number) {
    onChange({ type: "overdrive", markerStart: undefined, markerEnd: undefined,
      data: { ...edge.data, arrowPath: path, arrowStart: side === "start" || linked ? value : start,
        arrowEnd: side === "end" || linked ? value : end } });
  }
  return <aside className="editor-tool-panel annotation-panel arrow-panel" aria-label={t(language, "editorArrowStyle")}>
    {editingColor && !readOnly ? <ColorEditor color={color} opacity={Math.round(Number(edge.style?.opacity ?? 1) * 100)} palette={colors}
      onBack={() => setEditingColor(false)} onColor={stroke => onChange({style: {...edge.style, stroke}})}
      onOpacity={opacity => onChange({style: {...edge.style, opacity: opacity / 100}})} /> : <>
      <div className="style-panel-heading"><ColorOpenButton onBack={onBack} /><h2>{t(language, "editorArrowStyle")}</h2></div>
      <div className="arrow-text-row">
        <input disabled={readOnly} className="arrow-text" aria-label={t(language, "editorArrowText")} placeholder={t(language, "editorEnterText")} value={String(edge.label ?? "")} onChange={e => onChange({label: e.target.value})} />
        <label className="arrow-font-size" title={t(language, "editorArrowTextSize")}>
          <input type="number" aria-label={t(language, "editorArrowTextSize")} disabled={readOnly}
            min={minimumArrowFontSize} max={maximumArrowFontSize} step={1} value={fontDraft}
            onChange={event => setFontDraft(event.target.value)} onBlur={commitFontSize}
            onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); event.currentTarget.blur(); } }} />
          <span aria-hidden="true">px</span>
        </label>
      </div>
      {readOnly && <p className="annotation-selection-hint" role="status">{t(language, "editorReadOnlyConnection")}</p>}
      <fieldset className="annotation-edit-controls" disabled={readOnly}>
      <section className="arrow-lines" aria-label={t(language, "editorLineStyle")}>
        <h3>{t(language, "editorLineStyle")}</h3>
        <label className="arrow-width">{t(language, "editorLineWidth")}
          <input type="number" aria-label={t(language, "editorLineWidth")} min={1} max={12} value={Number(edge.style?.strokeWidth ?? 2)}
            onChange={event => {
              const strokeWidth = Number(event.target.value);
              if (Number.isFinite(strokeWidth) && strokeWidth >= 1 && strokeWidth <= 12)
                onChange({ style: { ...edge.style, strokeWidth } });
            }} />
          <span>px</span>
        </label>
        <div className="arrow-colors" role="group" aria-label={t(language, "editorLineColor")}>
          {colors.map(stroke => <button type="button" key={stroke} aria-label={t(language, "editorLineColor") + " " + stroke} aria-pressed={color.toUpperCase() === stroke}
            style={{backgroundColor: stroke}} onClick={() => onChange({style: {...edge.style, stroke}})} />)}
          <button type="button" aria-label={t(language, "editorEditLineColor")} onClick={() => setEditingColor(true)}><img src="/images/navigation/board-add.svg" width="24" height="24" alt="" /></button>
        </div>
        <div className="arrow-paths" role="group" aria-label={t(language, "editorConnectionPath")}>
          {([t(language, "editorElbow"), t(language, "editorCurve"), t(language, "editorStraight")] as const).map((label, index) => <button type="button" key={index} title={label} aria-label={label}
            aria-pressed={path === index}
            onClick={() => onChange({type: "overdrive", data: {...edge.data, arrowPath: index}})}><img src={`/images/editor/arrow-line-${index}.svg`} width="23" height="19" alt="" /></button>)}
        </div>
      </section>
      <section className="arrow-heads" aria-label={t(language, "editorArrowheads")}>
        <div className="arrow-head-heading"><h3>{t(language, "editorArrowStyle")}</h3>
          <img src={`/images/editor/arrow-start-${start}.svg`} width="23" height="19" alt={t(language, "editorSideLabel", { side: t(language, "editorStart"), label: t(language, arrowNames[start]) })} />
          <button type="button" className="arrow-link-toggle" title={linked ? t(language, "editorUnlinkArrowheads") : t(language, "editorLinkArrowheads")} aria-label={t(language, "editorLinkArrowheads")} aria-pressed={linked}
            onClick={() => onChange({type: "overdrive", markerStart: undefined, markerEnd: undefined,
              data: {...edge.data, arrowPath: path, arrowLinked: !linked, arrowStart: start, arrowEnd: linked ? end : start}})}>
            <span className="arrow-link-icon" aria-hidden="true" style={{ maskImage: `url(${linked ? "/images/editor/text-link.svg" : "/images/editor/arrow-unlink-0.svg"})` }} /></button>
          <img src={`/images/editor/arrow-end-${end}.svg`} width="23" height="19" alt={t(language, "editorSideLabel", { side: t(language, "editorEnd"), label: t(language, arrowNames[end]) })} />
        </div>
        {(linked ? ["start"] as const : ["start", "end"] as const).map(side => <div className="arrow-options" key={side} role="group" aria-label={linked ? t(language, "editorBothEnds") : side === "start" ? t(language, "editorStartArrow") : t(language, "editorEndArrow")}>
          {arrowNames.map((label, index) => <button type="button" key={label} title={t(language, label)} aria-label={t(language, "editorSideLabel", { side: side === "start" ? t(language, "editorStart") : t(language, "editorEnd"), label: t(language, label) })}
            aria-pressed={(side === "start" ? start : end) === index} onClick={() => selectArrow(side, index)}>
            <img src={`/images/editor/arrow-${side}-${index}.svg`} width="23" height="19" alt="" /></button>)}
        </div>)}
      </section>
      </fieldset>
    </>}
  </aside>;
}
