import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const server = await createServer({root:fileURLToPath(new URL('../../', import.meta.url)),server:{host:'127.0.0.1',port:0}});
let browser;
try {
  await server.listen();
  browser = await chromium.launch({executablePath:process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe'});
  const page = await browser.newPage();
  await page.goto(new URL('/test/browser/condition-mapping.html?scenario=pagination', server.resolvedUrls.local[0]).href);
  const input = page.getByRole('textbox', {name:'目前頁碼'});
  await input.fill('3');
  await input.press('Enter');
  await page.getByText('Station 51', {exact:true}).waitFor();
  await input.fill('0');
  await input.press('Enter');
  assert.equal(await input.inputValue(), '3');
  await page.getByRole('button', {name:'上一頁'}).click();
  assert.equal(await input.inputValue(), '2');
  await page.getByRole('button', {name:'JSON',exact:true}).click();
  await page.getByLabel('搜尋目前 Run 資料').fill('Station 60');
  assert.equal(await input.inputValue(), '1');
  await page.locator('.dv-json').getByText('Station 60', {exact:false}).first().waitFor();
  console.log('Data Viewer page jump, invalid input, previous page and search reset passed.');
} finally {
  await browser?.close();
  await server.close();
}
