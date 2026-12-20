import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { LOGO_WIDTH, logoAssets } from '../../src/components/ui/animatedBrandLogoData.ts';

const fixture = 'virtual:animated-brand-logo-test';
const fixtureId = '\0' + fixture;
const route = '/__animated-brand-logo-test';
const html = '<!doctype html><html><head><meta charset="utf-8"><style>body{margin:0;background:#e5e5e5}#root{padding:80px;box-sizing:border-box}</style></head><body><div id="root"></div><script type="module" src="/@id/__x00__' + fixture + '"></script></body></html>';
const server = await createServer({
  root: fileURLToPath(new URL('../../', import.meta.url)),
  server: { host: '127.0.0.1', port: 0 },
  plugins: [{
    name: 'animated-brand-logo-test-only',
    resolveId(id) { if (id === fixture || id === fixtureId) return fixtureId; },
    load(id) {
      if (id !== fixtureId) return;
      return `
        import React from 'react';
        import { createRoot } from 'react-dom/client';
        import AnimatedBrandLogo from '/src/components/ui/AnimatedBrandLogo.tsx';
        const root = createRoot(document.getElementById('root'));
        window.logoCompletions = 0;
        window.renderLogos = (items = [{}]) => root.render(React.createElement(React.Fragment, null,
          items.map((props, key) => React.createElement(AnimatedBrandLogo, {
            width: 1316, ...props, key, onComplete: () => window.logoCompletions++,
          }))));
        window.renderLogos();
      `;
    },
    configureServer(vite) {
      vite.middlewares.use(route, async (_request, response, next) => {
        try {
          response.setHeader('Content-Type', 'text/html');
          response.end(await vite.transformIndexHtml(route, html));
        } catch (error) { next(error); }
      });
    },
  }],
});
let browser;
try {
  for (const [name, dimensions] of Object.entries(logoAssets)) {
    const asset = await readFile(new URL('../../public/images/brand/animation/' + name, import.meta.url), 'utf8');
    assert.ok(asset.includes('<svg'), name + ' must be an SVG');
    assert.ok(asset.includes('width="' + dimensions.width + '"'), name + ' intrinsic width');
    assert.ok(asset.includes('height="' + dimensions.height + '"'), name + ' intrinsic height');
  }
  await server.listen();
  browser = await chromium.launch({
    headless: true,
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'msedge' }),
  });
  const page = await browser.newPage({ viewport: { width: 1476, height: 340 }, reducedMotion: 'no-preference' });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('http://127.0.0.1:' + server.httpServer.address().port + route);
  const logo = page.getByRole('img', { name: 'OVERDRIVE', exact: true });
  await logo.waitFor();
  await page.evaluate(async () => {
    const urls = [...document.querySelectorAll('svg.animated-brand-logo image')].map(image => image.href.baseVal);
    await Promise.all([...new Set(urls)].map(url => new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = resolve;
      image.onerror = () => reject(new Error('Asset failed: ' + url));
      image.src = url;
    })));
  });

  const samples = [];
  const screenshotDir = process.env.LOGO_SCREENSHOT_DIR;
  if (screenshotDir) await mkdir(screenshotDir, { recursive: true });
  for (const time of [0, 200, 600, 1000, 1400, 1800]) {
    const sample = await logo.evaluate(async (svg, time) => {
      const animations = svg.getAnimations({ subtree: true });
      for (const animation of animations) { animation.pause(); animation.currentTime = time; }
      await new Promise(requestAnimationFrame);
      const d = svg.querySelector('[data-logo-letter="D"] image');
      const o = svg.querySelector('[data-logo-letter="O"] image');
      const bounds = svg.getBoundingClientRect();
      const fits = [...svg.querySelectorAll('[data-logo-letter] image')].every(image => {
        const rect = image.getBoundingClientRect();
        return rect.x >= bounds.x - 0.1 && rect.right <= bounds.right + 0.1;
      });
      return {
        time, animationCount: animations.length, fits,
        x: d.getBoundingClientRect().x, oX: o.getBoundingClientRect().x,
        dWidth: d.width.baseVal.value, dHeight: d.height.baseVal.value,
        oWidth: o.width.baseVal.value, oHeight: o.height.baseVal.value,
      };
    }, time);
    samples.push(sample);
    if (screenshotDir && [0, 1000, 1800].includes(time)) await page.screenshot({ path: join(screenshotDir, 'logo-' + time + '.png') });
  }
  assert.ok(samples[0].animationCount > 20);
  assert.ok(samples.every(sample => sample.fits), 'glyphs must stay inside the responsive SVG');
  for (let i = 1; i < samples.length; i++) {
    assert.ok(samples[i].x >= samples[i - 1].x, 'D must move continuously to the right');
    assert.equal(samples[i].oX, samples[0].oX, 'O anchor must stay fixed');
    for (const property of ['dWidth', 'dHeight', 'oWidth', 'oHeight']) assert.equal(samples[i][property], samples[0][property], property + ' must not deform');
  }
  assert.equal(Math.round(await logo.evaluate(svg => svg.getBoundingClientRect().width)), LOGO_WIDTH);
  await page.evaluate(() => { window.logoCompletions = 0; window.renderLogos([{ width: 320, replayKey: 1 }]); });
  await page.waitForFunction(() => window.logoCompletions === 1);
  await page.waitForTimeout(80);
  assert.equal(await page.evaluate(() => window.logoCompletions), 1);
  assert.equal(Math.round(await logo.evaluate(svg => svg.getBoundingClientRect().width)), 320);

  await page.evaluate(() => window.renderLogos([{ replayKey: 2 }, { replayKey: 3 }]));
  await page.waitForFunction(() => document.querySelectorAll('.animated-brand-logo').length === 2);
  const ids = await page.locator('.animated-brand-logo [id]').evaluateAll(nodes => nodes.map(n => n.id));
  assert.equal(new Set(ids).size, ids.length, 'multiple instances need unique clip/mask ids');

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.evaluate(() => window.renderLogos([{ replayKey: 4 }]));
  await page.waitForFunction(() => document.querySelectorAll('.animated-brand-logo').length === 1);
  assert.equal(await logo.evaluate(svg => svg.getAnimations({ subtree: true }).length), 0);
  const finalD = await logo.locator('[data-logo-letter="D"] image').first().evaluate(image => image.getBoundingClientRect().x);
  assert.ok(Math.abs(finalD - samples.at(-1).x) < 0.01, 'reduced motion must show the final logo');

  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ result: 'passed', samples, assets: Object.keys(logoAssets).length,
    checks: ['asset geometry', 'continuous positions', 'unchanged glyph sizes', 'replay/completion', 'responsive width', 'unique masks', 'reduced motion'] }));
} finally {
  await browser?.close();
  await server.close();
}

