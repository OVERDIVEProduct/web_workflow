import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';

const server = await createServer({ root: fileURLToPath(new URL('../../', import.meta.url)), server: { host: '127.0.0.1', port: 0 } });
let browser;
try {
  await server.listen();
  browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
  for (const viewport of [{ width: 1895, height: 875 }, { width: 1440, height: 900 }, { width: 900, height: 700 }, { width: 390, height: 760 }]) {
    const page = await browser.newPage({ viewport });
    await page.route('**/backend/**', route => route.fulfill({status:404, json:{}}));
    page.on('pageerror', error => console.error('browser page error:', error.message));
    await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/demo`);
    await page.getByRole('region', { name: '範例白板' }).waitFor();
    const toolsButton = page.getByRole('button', { name: '節點工具', exact: true });
    if (viewport.width <= 740) {
      await toolsButton.waitFor();
      assert.equal(await toolsButton.getAttribute('aria-expanded'), 'false');
      await page.locator('.editor-durability-status[data-saved=true]').waitFor();
      assert.ok(await page.evaluate(()=>{
        const status = document.querySelector('.editor-durability-status').getBoundingClientRect();
        const dock = document.querySelector('.editor-dock').getBoundingClientRect();
        const output = document.querySelector('.react-flow__node-output').getBoundingClientRect();
        return status.right <= dock.left && output.right <= dock.left;
      }));
      await toolsButton.click();
    }
    await page.getByRole('heading', { name: '節點工具' }).waitFor();
    await page.locator('.demo-board-header .editor-session-menu summary[aria-label="在線協作者"]').waitFor();
    assert.equal(await page.locator('.demo-board-navigation').count(), 1);
    assert.equal(await page.locator('.demo-board-navigation').getByText('範例白板', { exact: true }).count(), 1);
    assert.equal(await page.locator('.demo-board-navigation').getByText('DEMO', { exact: true }).count(), 1);
    assert.equal(await page.locator('.demo-board-navigation').getByText('本機保存', { exact: true }).count(), 1);
    assert.equal(await page.getByText('本機範例白板', { exact: true }).count(), 0);
    await page.locator('.demo-board-navigation').getByRole('button', { name: '預覽' }).waitFor();
    await page.locator('.demo-board-navigation').getByRole('button', { name: '執行工作流程' }).waitFor();
    const layout = await page.evaluate(() => {
      const bounds = selector => document.querySelector(selector)?.getBoundingClientRect().toJSON();
      return { navigation: bounds('.demo-board-navigation'), header: bounds('.demo-board-header'), editor: bounds('.workflow-page'), tools: bounds('.editor-tool-panel'), avatar: bounds('.demo-board-header .editor-user-avatar'), headerWidth: document.querySelector('.demo-board-header')?.scrollWidth, headerClientWidth: document.querySelector('.demo-board-header')?.clientWidth, pageHeight: document.documentElement.scrollHeight, viewportHeight: innerHeight };
    });
    assert.ok(layout.navigation && layout.header && layout.editor && layout.tools, '範例白板主要區塊須存在');
    assert.ok(layout.header.top >= layout.navigation.top && layout.header.bottom <= layout.navigation.bottom + 1, '操作列須位於同一層導覽列');
    assert.ok(layout.navigation.bottom <= layout.editor.top + 1, '導覽列不得重疊畫布');
    assert.ok(layout.tools.top >= layout.editor.top, '節點工具須位於畫布內');
    assert.equal(layout.avatar?.width, 20, '範例協作者頭像須與正式區頭像同尺寸');
    assert.ok(layout.headerWidth <= layout.headerClientWidth + 1, '操作列不得水平溢出');
    assert.ok(layout.editor.bottom <= viewport.height + 1, '畫布不得超出視窗底部');
    assert.ok(layout.pageHeight <= layout.viewportHeight + 1, '範例頁面不得產生整頁垂直捲動');
    if (viewport.width <= 740) {
      assert.ok(layout.tools.right <= (await toolsButton.boundingBox()).x);
      await toolsButton.click();
      await page.locator('.editor-tool-panel').waitFor({state:'hidden'});
    }
    for (const name of ['體驗白板說明', /管理白板與房間/, '分享']) {
      await page.getByRole('button', {name, exact: true}).click();
      const dialog = page.getByRole('dialog');
      await dialog.waitFor();
      assert.ok(await dialog.evaluate(element => {
        const box = element.getBoundingClientRect();
        const content = element.querySelector('fieldset');
        return box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight &&
          content.scrollWidth <= content.clientWidth + 1;
      }), String(name));
      await page.keyboard.press('Escape');
      await dialog.waitFor({state:'hidden'});
    }
    await page.close();
  }
  console.log('demo layout: navigation, dialogs, header, canvas and tools passed on desktop and mobile');
} finally {
  await browser?.close();
  await server.close();
}
