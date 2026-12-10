import { calculatePreviewLayout, defaultPreviewSettings, type PreviewSettings } from "./previewLayout.ts";

export type PreviewPreferences = PreviewSettings & Readonly<{ offset?: { x: number; y: number } }>;

type PreferenceStorage = Pick<Storage, "getItem" | "setItem">;
const presets = ["A3", "A4", "A5", "Letter", "16:9", "4:3", "custom"];
const keyFor = (accountId: string | null) =>
  `overdrive:board-preview:v1:${accountId ? `account:${accountId}` : "guest"}`;

export function isValidPreviewSettings(value: unknown): value is PreviewPreferences {
  if (!value || typeof value !== "object") return false;
  const settings = value as Partial<PreviewPreferences>;
  return (settings.orientation === "portrait" || settings.orientation === "landscape")
    && (settings.margins === "normal" || settings.margins === "none")
    && typeof settings.showGrid === "boolean"
    && !!settings.pageSize && presets.includes(settings.pageSize.preset)
    && !!settings.scale && ["fit", "actual", "custom"].includes(settings.scale.mode)
    && calculatePreviewLayout(settings as PreviewSettings, null).status !== "invalid"
    && (settings.offset === undefined
      || (!!settings.offset && [settings.offset.x, settings.offset.y].every(Number.isFinite)));
}

export function loadPreviewSettings(accountId: string | null, storage?: PreferenceStorage): PreviewPreferences {
  try {
    const saved: unknown = JSON.parse((storage ?? localStorage).getItem(keyFor(accountId)) ?? "null");
    if (isValidPreviewSettings(saved)) return saved;
  } catch {
    // Storage may be unavailable or contain a malformed value.
  }
  return defaultPreviewSettings;
}

export function savePreviewSettings(accountId: string | null, settings: PreviewPreferences, storage?: PreferenceStorage) {
  if (!isValidPreviewSettings(settings)) return;
  try {
    (storage ?? localStorage).setItem(keyFor(accountId), JSON.stringify(settings));
  } catch {
    // The current preview can continue using its in-memory settings.
  }
}
