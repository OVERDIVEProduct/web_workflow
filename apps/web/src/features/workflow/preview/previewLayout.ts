type Size = Readonly<{ width: number; height: number }>;
type Point = Readonly<{ x: number; y: number }>;
type Rect = Point & Size;

const cssPixelsPerMillimeter = 96 / 25.4;

const presetSizes = {
  A3: { width: 297 * cssPixelsPerMillimeter, height: 420 * cssPixelsPerMillimeter },
  A4: { width: 210 * cssPixelsPerMillimeter, height: 297 * cssPixelsPerMillimeter },
  A5: { width: 148 * cssPixelsPerMillimeter, height: 210 * cssPixelsPerMillimeter },
  Letter: { width: 215.9 * cssPixelsPerMillimeter, height: 279.4 * cssPixelsPerMillimeter },
  "16:9": { width: 1920, height: 1080 },
  "4:3": { width: 1024, height: 768 },
} satisfies Record<string, Size>;

export type PreviewPageSize =
  | Readonly<{ preset: keyof typeof presetSizes }>
  | Readonly<{ preset: "custom"; width: number; height: number }>;

export type PreviewScale =
  | Readonly<{ mode: "fit" | "actual" }>
  | Readonly<{ mode: "custom"; percent: number }>;

export type PreviewSettings = Readonly<{
  pageSize: PreviewPageSize;
  orientation: "portrait" | "landscape";
  margins: "normal" | "none";
  scale: PreviewScale;
  showGrid: boolean;
}>;

export const defaultPreviewSettings = {
  pageSize: { preset: "A4" },
  orientation: "landscape",
  margins: "normal",
  scale: { mode: "fit" },
  showGrid: false,
} as const satisfies PreviewSettings;

type InvalidLayout = Readonly<{
  status: "invalid";
  reason: "page-size" | "margins" | "scale" | "bounds" | "offset" | "geometry";
}>;
type PageLayout = Readonly<{ page: Size; clipRect: Rect }>;
type ContentLayout = PageLayout & Readonly<{
  status: "ready";
  contentScale: number;
  sourceOrigin: Point;
  contentRect: Rect;
  overflows: boolean;
}>;
type PreviewLayout = InvalidLayout | (PageLayout & { status: "empty" }) | ContentLayout;

function isPositiveFinite(value: number) {
  return Number.isFinite(value) && value > 0;
}

/**
 * Bounds use board coordinates and must enclose all visible geometry, including
 * stroke, arrowheads and labels. Null means the board has no visible content.
 * Offset uses page pixels from the centered placement and applies only outside Fit.
 */
export function calculatePreviewLayout(
  settings: PreviewSettings,
  bounds: Rect | null,
  offset: Point = { x: 0, y: 0 },
): PreviewLayout {
  const size = settings.pageSize.preset === "custom" ? settings.pageSize : presetSizes[settings.pageSize.preset];
  if (!isPositiveFinite(size.width) || !isPositiveFinite(size.height)) {
    return { status: "invalid", reason: "page-size" };
  }

  const shortSide = Math.min(size.width, size.height);
  const longSide = Math.max(size.width, size.height);
  const page = settings.orientation === "portrait"
    ? { width: shortSide, height: longSide }
    : { width: longSide, height: shortSide };
  const inset = settings.margins === "normal" ? 10 * cssPixelsPerMillimeter : 0;
  const clipRect = { x: inset, y: inset, width: page.width - 2 * inset, height: page.height - 2 * inset };
  if (clipRect.width <= 0 || clipRect.height <= 0) {
    return { status: "invalid", reason: "margins" };
  }

  const { scale } = settings;
  if (scale.mode === "custom" && (!Number.isFinite(scale.percent) || scale.percent < 10 || scale.percent > 200)) {
    return { status: "invalid", reason: "scale" };
  }
  if (bounds === null) return { status: "empty", page, clipRect };
  if (
    ![bounds.x, bounds.y, bounds.width, bounds.height, bounds.x + bounds.width, bounds.y + bounds.height].every(Number.isFinite)
    || bounds.width < 0 || bounds.height < 0
  ) {
    return { status: "invalid", reason: "bounds" };
  }

  let contentScale = 1;
  if (scale.mode === "custom") contentScale = scale.percent / 100;
  if (scale.mode === "fit" && (bounds.width > 0 || bounds.height > 0)) {
    // A line with zero extent on one axis only needs to fit on the other axis.
    contentScale = Math.min(
      bounds.width > 0 ? clipRect.width / bounds.width : Infinity,
      bounds.height > 0 ? clipRect.height / bounds.height : Infinity,
    );
  }

  const displacement = scale.mode === "fit" ? { x: 0, y: 0 } : offset;
  if (![displacement.x, displacement.y].every(Number.isFinite)) {
    return { status: "invalid", reason: "offset" };
  }

  const width = bounds.width * contentScale;
  const height = bounds.height * contentScale;
  const clearanceX = (clipRect.width - width) / 2;
  const clearanceY = (clipRect.height - height) / 2;
  const x = clipRect.x + clearanceX + displacement.x;
  const y = clipRect.y + clearanceY + displacement.y;
  if (
    !isPositiveFinite(contentScale)
    || ![width, height, x, y, x + width, y + height].every(Number.isFinite)
    || (bounds.width > 0 && width === 0)
    || (bounds.height > 0 && height === 0)
  ) {
    return { status: "invalid", reason: "geometry" };
  }

  return {
    status: "ready",
    page,
    clipRect,
    contentScale,
    // Convert a board point to page coordinates by subtracting this origin,
    // multiplying by contentScale, then adding contentRect's position.
    sourceOrigin: { x: bounds.x, y: bounds.y },
    contentRect: { x, y, width, height },
    overflows: scale.mode !== "fit"
      && (Math.abs(displacement.x) > clearanceX || Math.abs(displacement.y) > clearanceY),
  };
}

/** Fit a complete logical page into a display area without changing its contents. */
export function calculatePageDisplay(page: Size, available: Size): (Rect & { displayScale: number }) | null {
  if (![page.width, page.height, available.width, available.height].every(isPositiveFinite)) return null;

  const displayScale = Math.min(available.width / page.width, available.height / page.height);
  const width = page.width * displayScale;
  const height = page.height * displayScale;
  if (![displayScale, width, height].every(isPositiveFinite)) return null;

  return {
    x: (available.width - width) / 2,
    y: (available.height - height) / 2,
    width,
    height,
    displayScale,
  };
}
