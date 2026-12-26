import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { expect } from 'playwright/test';

const fixture = 'virtual:editor-toolbar-test';
const fixtureId = '\0' + fixture;
const route = '/__editor-toolbar-test';
const server = await createServer({
  root: fileURLToPath(new URL('../../', import.meta.url)),
  server: { host: '127.0.0.1', port: 0 },
  plugins: [{
    name: 'editor-toolbar-test-only',
    resolveId(id) { if (id === fixture || id === fixtureId) return fixtureId; },
    load(id) {
      if (id !== fixtureId) return;
      return `
        import React from 'react';
        import { createRoot } from 'react-dom/client';
        import { EditorToolbar } from '/src/features/workflow/components/EditorChrome.tsx';
        import { updatePreferences } from '/src/features/preferences/preferences.ts';
        import '/src/styles/global.css';
        import '/src/features/workflow/components/editorChrome.css';
        window.toolbarActions = [];
        window.setToolbarPosition = toolbarPosition => updatePreferences({ toolbarPosition });
        function Fixture() {
          const [options, setOptions] = React.useState({ mode: 'select', panelOpen: false });
          window.setToolbarOptions = changes => setOptions(previous => ({ ...previous, ...changes }));
          const action = (name, changes = {}) => {
            window.toolbarActions.push(name);
            window.setToolbarOptions(changes);
          };
          return React.createElement(EditorToolbar, {
            ...options,
            onMode: mode => action(mode, { mode, activeAnnotation: undefined, commentMode: false }),
            onAnnotation: activeAnnotation => action(activeAnnotation, { activeAnnotation, commentMode: false }),
            onStartComment: () => action('comment', { commentMode: true }),
            onTogglePanel: () => action('nodes', { panelOpen: !options.panelOpen }),
            onToggleTemplatePanel: () => action('template', { templatePanelOpen: !options.templatePanelOpen }),
            onImport: () => action('import'), onExport: () => action('export'),
          });
        }
        createRoot(document.getElementById('root')).render(React.createElement(Fixture));
      `;
    },
    configureServer(vite) {
      vite.middlewares.use(route, async (_request, response, next) => {
        try {
          response.setHeader('Content-Type', 'text/html');
          response.end(await vite.transformIndexHtml(route, '<!doctype html><html><head><meta charset="utf-8"><style>#root{position:relative;height:100dvh;background:#fafafa}</style></head><body><div id="root"></div><script type="module" src="/@id/__x00__' + fixture + '"></script></body></html>'));
        } catch (error) { next(error); }
      });
    },
  }],
});
let browser;
try {
  await server.listen();
  browser = await chromium.launch({ headless: true, channel: 'msedge' });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => localStorage.removeItem('overdrive:preferences'));
  await page.goto('http://127.0.0.1:' + server.httpServer.address().port + route);
  const toolbar = page.getByRole('toolbar', { name: '白板工具' });
  const button = name => toolbar.getByRole('button', { name, exact: true });
  await toolbar.waitFor();
  await toolbar.locator('img').evaluateAll(images => Promise.all(images.map(image => image.decode())));
  assert.equal(await toolbar.getAttribute('aria-orientation'), 'vertical');
  const bounds = await toolbar.boundingBox();
  assert.equal(bounds.width, 60);
  assert.equal(bounds.height, 534);
  const sizes = await toolbar.locator('button').evaluateAll(buttons => buttons.map(button => {
    const { width, height } = button.getBoundingClientRect(); return [width, height];
  }));
  assert.equal(sizes.length, 10);
  assert.ok(sizes.every(([width, height]) => width === 44 && height === 40));
  assert.deepEqual(await toolbar.locator('.editor-dock-divider').evaluateAll(lines => lines.map(line => line.getBoundingClientRect().width)), [48, 48]);
  const background = locator => locator.evaluate(element => getComputedStyle(element).backgroundColor);
  assert.equal(await background(button('選取')), 'rgb(237, 225, 134)');
  await button('移動畫布').hover();
  assert.equal(await background(button('移動畫布')), 'rgb(232, 232, 233)');
  await button('移動畫布').focus();
  assert.equal(await button('移動畫布').evaluate(element => getComputedStyle(element).outlineWidth), '2px');
  await button('移動畫布').click();
  assert.equal(await button('移動畫布').getAttribute('aria-pressed'), 'true');
  for (const name of ['新增便條紙', '文字', '圖形', '新增留言']) {
    await button(name).click();
    assert.equal(await button(name).getAttribute('aria-pressed'), 'true');
  }
  for (const name of ['範本', '節點工具']) {
    await button(name).click();
    assert.equal(await button(name).getAttribute('aria-expanded'), 'true');
    assert.equal(await background(button(name)), 'rgb(237, 225, 134)');
    assert.equal(await button(name).locator('img').evaluate(image => getComputedStyle(image).filter), 'brightness(0) invert(1)');
  }
  await button('匯入白板 JSON').click();
  await button('匯出白板 JSON').click();
  assert.deepEqual(await page.evaluate(() => window.toolbarActions), ['pan', 'sticky', 'text', 'shape', 'comment', 'template', 'nodes', 'import', 'export']);
  await page.evaluate(() => window.setToolbarOptions({ readOnly: true }));
  for (const name of ['新增便條紙', '文字', '圖形', '匯入白板 JSON']) await expect(button(name)).toBeDisabled();
  await expect(button('移動畫布')).toBeEnabled();
  await expect(button('匯出白板 JSON')).toBeEnabled();
  await page.evaluate(() => window.setToolbarOptions({ readOnly: false }));
  await expect(button('新增便條紙')).toBeEnabled();

  if (process.env.TOOLBAR_SCREENSHOT_DIR) {
    await mkdir(process.env.TOOLBAR_SCREENSHOT_DIR, { recursive: true });
    await page.screenshot({ path: join(process.env.TOOLBAR_SCREENSHOT_DIR, 'toolbar-side.png') });
  }
  await page.setViewportSize({ width: 1280, height: 540 });
  assert.equal(await toolbar.evaluate(element => element.scrollHeight > element.clientHeight), false);
  const compactDock = await toolbar.boundingBox();
  const compactExport = await button('匯出白板 JSON').boundingBox();
  assert.ok(compactExport.y + compactExport.height <= compactDock.y + compactDock.height);
  await page.setViewportSize({ width: 375, height: 400 });
  assert.equal((await toolbar.boundingBox()).width, 60);
  assert.equal(await toolbar.evaluate(element => element.scrollHeight > element.clientHeight), true);
  await button('匯出白板 JSON').scrollIntoViewIfNeeded();
  const shortDock = await toolbar.boundingBox();
  const last = await button('匯出白板 JSON').boundingBox();
  assert.ok(last.y >= shortDock.y && last.y + last.height <= shortDock.y + shortDock.height);
  await page.evaluate(() => window.setToolbarPosition('bottom'));
  await page.waitForFunction(() => document.querySelector('.editor-dock').dataset.position === 'bottom');
  assert.equal(await toolbar.getAttribute('aria-orientation'), 'horizontal');
  await button('匯出白板 JSON').scrollIntoViewIfNeeded();
  const bottomDock = await toolbar.boundingBox();
  assert.equal(bottomDock.height, 60);
  assert.ok(bottomDock.x >= 0 && bottomDock.x + bottomDock.width <= 375);
  assert.equal(await toolbar.evaluate(element => element.scrollWidth > element.clientWidth), true);
  assert.deepEqual(errors, []);
  console.log('PASS: Figma toolbar geometry, assets, states, callbacks, read-only and small-screen scrolling.');
} finally {
  await browser?.close();
  await server.close();
}
