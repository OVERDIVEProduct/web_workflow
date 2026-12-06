import { useLayoutEffect, useState, type CSSProperties, type RefObject } from "react";
import { fixedAspectShapeIndexes, getShapeTextLayout } from "../components/shapeOptions";

/** Normalized insets define an inscribed rectangle, including concave outlines. */
export function getShapeTextInsets(index: number) {
  const [top, right, bottom, left] = getShapeTextLayout(index).padding.map(value => value / 160);
  return {
    top, bottom,
    left: index === 6 ? Math.max(left, 0.37) : index === 18 ? 0.35 : left,
    right: index === 18 ? 0.35 : right,
  };
}

type Options = {
  root: RefObject<HTMLDivElement | null>;
  index?: number;
  width: number;
  height: number;
  fixedSize: boolean;
  editing: boolean;
  content: string;
  fontFamily?: string;
  fontSize?: number;
  bold?: boolean;
  bullets?: boolean;
  link?: string;
  strokeWidth: number;
  templatePadding?: number[];
};

export function useShapeTextBounds(options: Options) {
  const { root, index, width, height, fixedSize, editing, content,
    fontFamily, fontSize, bold, bullets, link, strokeWidth, templatePadding } = options;
  const [fitted, setFitted] = useState({ width, height });
  const insets = getShapeTextInsets(index ?? 1);
  const clearance = Math.max(0, strokeWidth) / 2 + 2;

  // Measure a temporary copy at the proposed width, without changing selection,
  // scroll position, focus, or the live textarea's caret/IME composition.
  function measure(proposedWidth: number) {
    const source = root.current?.querySelector<HTMLElement>(".shape-text-region > .sticky-note-text, .shape-text-region > textarea");
    if (!source || !root.current) return null;
    const copy = source.cloneNode(true) as HTMLElement;
    const region = source.parentElement!;
    const gutter = Math.max(0, region.offsetWidth - region.clientWidth);
    const available = Math.max(1, Math.floor(proposedWidth * (1 - insets.left - insets.right) - 2 * clearance - gutter));
    Object.assign(copy.style, {
      position: "fixed", left: "-100000px", top: "0", visibility: "hidden",
      width: `${available}px`, height: "auto", minHeight: "0", maxHeight: "none",
      overflow: "visible", pointerEvents: "none",
    });
    copy.setAttribute("aria-hidden", "true");
    copy.removeAttribute("id");
    copy.querySelectorAll("[id]").forEach(element => element.removeAttribute("id"));
    if (copy instanceof HTMLTextAreaElement && source instanceof HTMLTextAreaElement) {
      copy.value = source.value;
      copy.style.height = "0px";
    }
    region.appendChild(copy);
    try {
      return {
        width: Math.max(available, copy.scrollWidth),
        height: Math.max(copy.scrollHeight, copy.getBoundingClientRect().height),
        available, gutter,
      };
    } finally {
      copy.remove();
    }
  }

  function fits(proposedWidth: number, proposedHeight: number) {
    const measured = measure(proposedWidth);
    return !measured || (measured.width <= measured.available + 0.5 &&
      measured.height <= proposedHeight * (1 - insets.top - insets.bottom) - 2 * clearance + 0.5);
  }

  useLayoutEffect(() => {
    if (index === undefined || !root.current) return;
    let frame = 0;
    const refresh = () => {
      if (!root.current) return;
      const source = root.current.querySelector<HTMLElement>(".shape-text-region > .sticky-note-text, .shape-text-region > textarea");
      if (!source) return;
      let nextWidth = width;
      let nextHeight = height;
      if (!fixedSize) {
        for (let step = 0; step < 12; step++) {
          const measured = measure(nextWidth);
          if (!measured) break;
          const neededWidth = (measured.width + 2 * clearance + measured.gutter) / (1 - insets.left - insets.right);
          const neededHeight = (measured.height + 2 * clearance) / (1 - insets.top - insets.bottom);
          const scale = Math.max(1, neededWidth / nextWidth, neededHeight / nextHeight);
          if (scale <= 1.0001) break;
          if (fixedAspectShapeIndexes.has(index)) {
            nextWidth *= scale;
            nextHeight *= scale;
          } else {
            nextWidth = Math.max(nextWidth, neededWidth);
            nextHeight = Math.max(nextHeight, neededHeight);
          }
        }
      }
      const finalMeasurement = measure(nextWidth);
      if (finalMeasurement) {
        // Large glyphs can paint below their line box. Include that measured
        // extent in the flex item so centering cannot push the ink outside it.
        if (source instanceof HTMLTextAreaElement) source.style.height = `${finalMeasurement.height}px`;
        else source.style.minHeight = `${finalMeasurement.height}px`;
      }
      const next = { width: Math.ceil(nextWidth), height: Math.ceil(nextHeight) };
      setFitted(previous => previous.width === next.width && previous.height === next.height ? previous : next);
    };
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(refresh);
    };
    refresh();
    const source = root.current.querySelector(".shape-text-region > .sticky-note-text, .shape-text-region > textarea");
    const observer = new ResizeObserver(schedule);
    if (source) observer.observe(source);
    document.fonts.addEventListener("loadingdone", schedule);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      document.fonts.removeEventListener("loadingdone", schedule);
    };
  }, [root, index, width, height, fixedSize, editing, content, fontFamily, fontSize, bold, bullets, link, strokeWidth]);

  const regionStyle: CSSProperties = {
    top: `calc(${insets.top * 100}% + ${clearance}px)`,
    right: `calc(${insets.right * 100}% + ${clearance}px)`,
    bottom: `calc(${insets.bottom * 100}% + ${clearance}px)`,
    left: `calc(${insets.left * 100}% + ${clearance}px)`,
    justifyContent: fixedSize || getShapeTextLayout(index ?? 1).verticalAlign !== "top" ? "safe center" : "flex-start",
  };
  if (fixedSize && templatePadding) {
    const [top, right, bottom, left] = templatePadding;
    // Curved and sloping outlines retain their inscribed safe rectangle.
    const safe = index === 0 || index === 3 ? insets : { top: 0, right: 0, bottom: 0, left: 0 };
    Object.assign(regionStyle, {
      top: Math.min((height - 2) / 2, Math.max(top, safe.top * height + clearance)),
      right: Math.min((width - 2) / 2, Math.max(right, safe.right * width + clearance)),
      bottom: Math.min((height - 2) / 2, Math.max(bottom, safe.bottom * height + clearance)),
      left: Math.min((width - 2) / 2, Math.max(left, safe.left * width + clearance)),
    });
  }
  return { size: fixedSize ? { width, height } : fitted, regionStyle, fits };
}
