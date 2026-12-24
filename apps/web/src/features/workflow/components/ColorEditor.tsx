import { usePreferences } from "../../preferences/preferences";
import { t } from "../../preferences/translations";
import { useRef, useState, type PointerEvent } from "react";
import "./colorEditor.css";

const initialHistory = ["#FFFFFF", "#444445", "#F5DF73", "#F3A8AC", "#AADBC8", "#B2C8F6"];
const storageKey = "overdrive:recent-colors";
const hexPattern = /^#[0-9a-f]{6}$/i;
const clamp = (n: number) => Math.max(0, Math.min(1, n));

function hsv(hex: string) {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
  const v = Math.max(r, g, b), delta = v - Math.min(r, g, b);
  const sector = !delta ? 0 : v === r ? (g - b) / delta : v === g ? 2 + (b - r) / delta : 4 + (r - g) / delta;
  return { h: (sector * 60 + 360) % 360, s: v ? delta / v : 0, v };
}

function hexColor(h: number, s: number, v: number) {
  return "#" + [5, 3, 1].map(offset => {
    const k = (offset + h / 60) % 6;
    const channel = v * (1 - s * Math.max(0, Math.min(k, 4 - k, 1)));
    return Math.round(255 * channel).toString(16).padStart(2, "0");
  }).join("").toUpperCase();
}

function readHistory(): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(storageKey) ?? "null");
    if (Array.isArray(saved)) return [...new Set([...saved.filter(c => typeof c === "string" && hexPattern.test(c)), ...initialHistory])].slice(0, 6);
  } catch { /* Use the design palette when storage is unavailable. */ }
  return initialHistory;
}

export default function ColorEditor({color, opacity, palette, onBack, onColor, onOpacity}: {
  color: string; opacity: number; palette: string[]; onBack: () => void;
  onColor: (color: string) => void; onOpacity: (opacity: number) => void;
}) {
  const { language } = usePreferences();
  const [point, setPoint] = useState(() => hsv(color));
  const [draft, setDraft] = useState(color.toUpperCase());
  const [history, setHistory] = useState(readHistory);
  const nativePicker = useRef<HTMLInputElement>(null);
  function remember(hex: string) {
    const next = [hex, ...readHistory().filter(item => item !== hex)].slice(0, 6);
    setHistory(next);
    try { localStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* Keep in-session history. */ }
  }
  function select(hex: string) {
    const normalized = hex.toUpperCase();
    setDraft(normalized);
    setPoint(hsv(normalized));
    onColor(normalized);
    remember(normalized);
  }
  function move(next: typeof point, commit = false) {
    setPoint(next);
    const hex = hexColor(next.h, next.s, next.v);
    setDraft(hex);
    onColor(hex);
    if (commit) remember(hex);
  }
  function sample(e: PointerEvent<HTMLDivElement>, commit = false) {
    const rect = e.currentTarget.getBoundingClientRect();
    move({ h: point.h, s: clamp((e.clientX - rect.left) / rect.width), v: 1 - clamp((e.clientY - rect.top) / rect.height) }, commit);
  }
  async function eyedrop() {
    const Picker = (window as Window & { EyeDropper?: new () => {open(): Promise<{sRGBHex: string}>} }).EyeDropper;
    if (!Picker) { nativePicker.current?.click(); return; }
    try { select((await new Picker().open()).sRGBHex); } catch { /* User dismissed the picker. */ }
  }
  function swatches(colors: string[], name: string) {
    return <div className={name} role="group" aria-label={name === "color-history" ? t(language, "editorRecentColors") : t(language, "editorPresetColors")}>
      {colors.map(hex => <button key={hex} type="button" aria-label={hex} style={{backgroundColor: hex}} onClick={() => select(hex)} />)}
    </div>;
  }
  return <div className="color-editor">
    <h2><button type="button" aria-label={t(language, "editorBackToStyles")} onClick={onBack}><img src="/images/editor/color-back.svg" width="24" height="24" alt="" /></button>{t(language, "editorEditColor")}</h2>
    <div className="color-picker-area">
      <input className="color-hue" type="range" aria-label={t(language, "editorHue")} min="0" max="360" value={point.h} onChange={e => move({...point, h: Number(e.target.value)})}
        onPointerUp={() => remember(hexColor(point.h, point.s, point.v))} onKeyUp={() => remember(hexColor(point.h, point.s, point.v))} />
      <div className="color-plane" role="group" aria-label={t(language, "editorSaturationAndBrightness")} style={{backgroundColor: `hsl(${point.h} 100% 50%)`}}
        onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); sample(e); }}
        onPointerMove={e => { if (e.currentTarget.hasPointerCapture(e.pointerId)) sample(e); }}
        onPointerUp={e => sample(e, true)}>
        <i style={{left: `${point.s * 100}%`, top: `${(1 - point.v) * 100}%`}} />
        {(["s", "v"] as const).map(key => <input key={key} className="color-keyboard-range" type="range" aria-label={key === "s" ? t(language, "editorSaturation") : t(language, "editorBrightness")} min="0" max="100" value={Math.round(point[key] * 100)} onChange={e => move({...point, [key]: Number(e.target.value) / 100}, true)} />)}
      </div>
    </div>
    <div className="color-code-row"><button type="button" aria-label={t(language, "editorEyedropper")} onClick={eyedrop}><img src="/images/editor/eyedropper.svg" width="16" height="16" alt="" /></button>
      <input hidden ref={nativePicker} type="color" value={color} onChange={e => select(e.target.value)} />
      <label><i style={{backgroundColor: color}} /><input aria-label={t(language, "editorHexColor")} value={draft} onChange={e => setDraft(e.target.value)} onBlur={() => {
        const hex = "#" + draft.trim().replace(/^#/, "");
        if (hexPattern.test(hex)) select(hex); else setDraft(color.toUpperCase());
      }} onKeyDown={e => { if (e.key === "Enter") e.currentTarget.blur(); }} /></label>
    </div>
    <div className="color-opacity"><span>{t(language, "editorOpacity")}</span><input aria-label={t(language, "editorOpacitySlider")} type="range" min="0" max="100" value={opacity} onChange={e => onOpacity(Number(e.target.value))} />
      <label><input aria-label={t(language, "editorOpacityPercentage")} type="number" min="0" max="100" value={opacity} onChange={e => onOpacity(clamp(Number(e.target.value) / 100) * 100)} />%</label>
    </div>
    {swatches(history, "color-history")}
    {swatches(palette, "color-presets")}
  </div>;
}
