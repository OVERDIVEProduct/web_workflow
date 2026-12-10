import assert from "node:assert/strict";
import { test } from "node:test";
import {
  calculatePageDisplay,
  calculatePreviewLayout,
  defaultPreviewSettings,
} from "../src/features/workflow/preview/previewLayout.ts";

const bounds = { x: 0, y: 0, width: 200, height: 100 };
const custom = (width, height) => ({ preset: "custom", width, height });
const settings = {
  ...defaultPreviewSettings,
  pageSize: custom(1000, 600),
  margins: "none",
};
const actual = { ...settings, scale: { mode: "actual" } };
const closeTo = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} ≈ ${expected}`);

test("default settings are A4 landscape, fit, normal margins and no grid", () => {
  assert.deepEqual(defaultPreviewSettings, {
    pageSize: { preset: "A4" },
    orientation: "landscape",
    margins: "normal",
    scale: { mode: "fit" },
    showGrid: false,
  });
});

test("all paper presets use 96 CSS pixels per inch and digital presets use pixels", () => {
  const presets = {
    A3: [297, 420, "mm"], A4: [210, 297, "mm"], A5: [148, 210, "mm"],
    Letter: [215.9, 279.4, "mm"], "16:9": [1080, 1920, "px"], "4:3": [768, 1024, "px"],
  };
  for (const [preset, [short, long, unit]] of Object.entries(presets)) {
    const factor = unit === "mm" ? 96 / 25.4 : 1;
    for (const orientation of ["portrait", "landscape"]) {
      const result = calculatePreviewLayout({ ...settings, pageSize: { preset }, orientation }, null);
      assert.equal(result.status, "empty");
      closeTo(result.page.width, (orientation === "portrait" ? short : long) * factor);
      closeTo(result.page.height, (orientation === "portrait" ? long : short) * factor);
    }
  }
});

test("custom sizes honor orientation and reject missing, zero, negative and nonfinite dimensions", () => {
  assert.deepEqual(calculatePreviewLayout({ ...settings, orientation: "portrait" }, null).page, { width: 600, height: 1000 });
  for (const value of [undefined, 0, -1, NaN, Infinity, "200"]) {
    for (const pageSize of [custom(value, 200), custom(200, value)]) {
      assert.deepEqual(calculatePreviewLayout({ ...settings, pageSize }, null), { status: "invalid", reason: "page-size" });
    }
  }
});

test("normal margins inset each side by 10 mm, and consumed pages are invalid", () => {
  const inset = 10 * (96 / 25.4);
  const result = calculatePreviewLayout({ ...settings, margins: "normal" }, bounds);
  assert.deepEqual(result.clipRect, { x: inset, y: inset, width: 1000 - 2 * inset, height: 600 - 2 * inset });
  assert.deepEqual(calculatePreviewLayout(settings, bounds).clipRect, { x: 0, y: 0, width: 1000, height: 600 });
  for (const short of [20, 2 * inset]) {
    assert.deepEqual(calculatePreviewLayout({ ...settings, margins: "normal", pageSize: custom(200, short) }, bounds),
      { status: "invalid", reason: "margins" });
  }
});

test("fit uses one scale for the full measured bounds, with no clipping or offset", () => {
  const input = { x: -400, y: -200, width: 900, height: 800 };
  const result = calculatePreviewLayout({ ...settings, margins: "normal" }, input, { x: 99, y: 99 });
  assert.equal(result.status, "ready");
  assert.equal(result.overflows, false);
  assert.deepEqual(result.sourceOrigin, { x: -400, y: -200 });
  closeTo(result.contentScale, result.clipRect.height / input.height);
  closeTo(result.contentRect.width / input.width, result.contentRect.height / input.height);
  closeTo(result.contentRect.x, result.clipRect.x + (result.clipRect.width - result.contentRect.width) / 2);
  closeTo(result.contentRect.y, result.clipRect.y);
});

test("fit supports widely spaced content and degenerate line or point bounds", () => {
  const spread = calculatePreviewLayout(settings, { x: -1e12, y: -1e10, width: 2e12, height: 2e10 });
  assert.equal(spread.contentScale, 5e-10);
  assert.equal(spread.overflows, false);
  for (const [width, height, scale] of [[0, 200, 3], [200, 0, 5], [0, 0, 1]]) {
    const result = calculatePreviewLayout(settings, { x: 0, y: 0, width, height });
    assert.equal(result.status, "ready");
    assert.equal(result.contentScale, scale);
  }
});

test("actual size always uses 100 percent and custom accepts 10 through 200 percent", () => {
  for (const pageSize of [custom(50, 40), custom(1200, 900)]) {
    const result = calculatePreviewLayout({ ...actual, pageSize }, bounds);
    assert.equal(result.contentScale, 1);
    assert.equal(result.contentRect.width, bounds.width);
  }
  for (const percent of [10, 100, 200]) {
    const result = calculatePreviewLayout({ ...settings, scale: { mode: "custom", percent } }, bounds);
    assert.equal(result.contentScale, percent / 100);
    assert.equal(result.contentRect.width, bounds.width * percent / 100);
  }
  for (const percent of [undefined, 0, 9.9, 200.1, NaN, Infinity, "100"]) {
    assert.deepEqual(calculatePreviewLayout({ ...settings, scale: { mode: "custom", percent } }, bounds),
      { status: "invalid", reason: "scale" });
  }
});

test("actual and custom use a fixed page clip and move the content as a whole", () => {
  for (const scale of [{ mode: "actual" }, { mode: "custom", percent: 200 }]) {
    const options = { ...settings, scale };
    const centered = calculatePreviewLayout(options, bounds);
    const moved = calculatePreviewLayout(options, bounds, { x: 410, y: -20 });
    assert.equal(centered.overflows, false);
    assert.equal(moved.overflows, true);
    assert.deepEqual(moved.clipRect, centered.clipRect);
    assert.equal(moved.contentRect.x, centered.contentRect.x + 410);
    assert.equal(moved.contentRect.y, centered.contentRect.y - 20);
    assert.equal(moved.contentRect.width, centered.contentRect.width);
  }
  assert.equal(calculatePreviewLayout(actual, bounds, { x: 400, y: 0 }).overflows, false);
  assert.equal(calculatePreviewLayout({ ...actual, pageSize: custom(100, 60) }, bounds).overflows, true);
});

test("empty, malformed, and numerically unrepresentable layouts are explicit", () => {
  assert.equal(calculatePreviewLayout(settings, null).status, "empty");
  for (const input of [
    { ...bounds, x: NaN }, { ...bounds, y: Infinity }, { ...bounds, width: -1 },
    { ...bounds, height: NaN }, { ...bounds, x: Number.MAX_VALUE, width: Number.MAX_VALUE },
  ]) {
    assert.deepEqual(calculatePreviewLayout(settings, input), { status: "invalid", reason: "bounds" });
  }
  assert.deepEqual(calculatePreviewLayout(actual, bounds, { x: Infinity, y: 0 }), { status: "invalid", reason: "offset" });
  assert.deepEqual(calculatePreviewLayout(
    { ...settings, scale: { mode: "custom", percent: 200 } },
    { ...bounds, width: Number.MAX_VALUE },
  ), { status: "invalid", reason: "geometry" });
});

test("fitting the logical page to the screen leaves actual-size content unchanged", () => {
  const result = calculatePreviewLayout(actual, bounds);
  assert.deepEqual(calculatePageDisplay(result.page, { width: 500, height: 500 }),
    { x: 0, y: 100, width: 500, height: 300, displayScale: 0.5 });
  assert.deepEqual(calculatePageDisplay(result.page, { width: 2000, height: 1500 }),
    { x: 0, y: 150, width: 2000, height: 1200, displayScale: 2 });
  assert.equal(result.contentScale, 1);
  assert.equal(calculatePageDisplay(result.page, { width: 0, height: 600 }), null);
  assert.equal(calculatePageDisplay(result.page, { width: Infinity, height: 600 }), null);
});

test("calculation accepts frozen inputs and returns independent geometry", () => {
  const pageSize = Object.freeze(custom(1000, 600));
  const scale = Object.freeze({ mode: "actual" });
  const input = Object.freeze({ ...settings, pageSize, scale });
  const measured = Object.freeze({ ...bounds, x: -20 });
  const offset = Object.freeze({ x: 15, y: -20 });
  const result = calculatePreviewLayout(input, measured, offset);
  assert.equal(result.status, "ready");
  assert.notEqual(result.sourceOrigin, measured);
  assert.notEqual(result.page, pageSize);
  assert.deepEqual(measured, { ...bounds, x: -20 });
  assert.deepEqual(offset, { x: 15, y: -20 });
  assert.deepEqual(calculatePreviewLayout(input, measured, offset), result);
});
