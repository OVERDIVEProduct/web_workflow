import assert from "node:assert/strict";
import { test } from "node:test";
import { defaultPreviewSettings } from "../src/features/workflow/preview/previewLayout.ts";
import { loadPreviewSettings, savePreviewSettings } from "../src/features/workflow/preview/previewPreferences.ts";

function memoryStorage() {
  const values = new Map();
  return { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) };
}

test("preferences persist per account and keep guests separate", () => {
  const storage = memoryStorage();
  const settings = { ...defaultPreviewSettings, showGrid: true, scale: { mode: "custom", percent: 150 }, offset: { x: -20, y: 15 } };
  savePreviewSettings("abc", settings, storage);
  assert.deepEqual(loadPreviewSettings("abc", storage), settings);
  assert.deepEqual(loadPreviewSettings("other", storage), defaultPreviewSettings);
  assert.deepEqual(loadPreviewSettings(null, storage), defaultPreviewSettings);
});

test("malformed, old, and invalid settings safely fall back; invalid writes keep last valid value", () => {
  for (const value of ["broken", '{"orientation":"portrait"}', JSON.stringify({
    ...defaultPreviewSettings, pageSize: { preset: "custom", width: 10, height: 10 },
  })]) {
    assert.deepEqual(loadPreviewSettings(null, { getItem: () => value }), defaultPreviewSettings);
  }
  const storage = memoryStorage();
  const settings = { ...defaultPreviewSettings, showGrid: true };
  savePreviewSettings(null, settings, storage);
  savePreviewSettings(null, { ...settings, scale: { mode: "custom", percent: 201 } }, storage);
  assert.deepEqual(loadPreviewSettings(null, storage), settings);
});

test("storage read errors and quota failures do not escape", () => {
  const storage = {
    getItem() { throw new Error("Blocked"); },
    setItem() { throw new Error("Quota exceeded"); },
  };
  assert.deepEqual(loadPreviewSettings("abc", storage), defaultPreviewSettings);
  assert.doesNotThrow(() => savePreviewSettings("abc", defaultPreviewSettings, storage));
});
