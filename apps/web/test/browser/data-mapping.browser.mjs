// Optional browser acceptance: run Vite, install Playwright locally, then run this file. Each scenario has an isolated browser session.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

{
// Optional Windows browser acceptance; install Playwright separately, do not commit dependency changes.
// npm run dev --workspace web
// node apps/web/test/browser/data-mapping.browser.mjs
const browser = await chromium.launch({headless:true, ...(process.env.CHROME_PATH ? {executablePath:process.env.CHROME_PATH} : {})});
const page = await browser.newPage({viewport:{width:1440,height:1000}});
const errors=[];page.on('pageerror', e=>errors.push(e.message));
const url=process.env.MAPPING_TEST_URL || 'http://127.0.0.1:5173/test/browser/condition-mapping.html';
try {
 await page.goto(`${url}?kind=filter&scenario=s8`);
 const input=page.locator('.nce-input'), output=page.locator('.nce-output');
 await page.getByRole('dialog').waitFor();
 await input.getByRole('button',{name:'JSON',exact:true}).click();
 const json=async()=>JSON.parse(await input.locator('pre.ns-json').textContent());
 assert.equal((await json()).length,3);
 await page.getByLabel('上游節點',{exact:true}).selectOption('branch');
 assert.equal(await page.getByLabel('上游 Run',{exact:true}).inputValue(),'branch-run-2');
 assert.equal(await page.getByLabel('上游輸出端口',{exact:true}).inputValue(),'true');
 assert.equal((await json()).length,3);
 await page.getByLabel('上游 Run',{exact:true}).selectOption('branch-run-1');
 assert.equal(await page.getByLabel('上游輸出端口',{exact:true}).inputValue(),'');
 assert.match(await input.locator('.ns-empty').textContent(),/選擇上游輸出端口/);
 await page.getByLabel('上游輸出端口',{exact:true}).selectOption('false');
 assert.equal((await json()).length,1);
 // Browse another upstream run without changing the current output.
 await output.getByRole('button',{name:'JSON',exact:true}).click();
 assert.equal(JSON.parse(await output.locator('pre.ns-json').textContent()).length,3);
 assert.equal(await output.locator('[draggable="true"]').count(),0);
 await page.getByLabel('Workflow 執行批次',{exact:true}).selectOption('old-run');
 assert.equal((await json())[0].price,999);
 assert.match(await input.locator('.nce-viewer-stale').textContent(),/Stale/);
 assert.equal(await input.locator('[draggable="true"]').count(),0);
 assert.ok(await output.getByRole('button',{name:'釘選資料',exact:true}).isDisabled());
 await page.getByLabel('Workflow 執行批次',{exact:true}).selectOption('');
 assert.equal((await json()).length,3);
 assert.deepEqual(errors,[]);
 console.log('PASS S8: workflow history, exact IF source, explicit branch, viewer mode, stale and output isolation');
} finally {await browser.close();}
}

{
// Optional real-browser acceptance. Install Playwright separately, do not commit package changes.
// npm run dev --workspace web
// node apps/web/test/browser/data-mapping.browser.mjs
const browser=await chromium.launch({headless:true, ...(process.env.CHROME_PATH ? {executablePath:process.env.CHROME_PATH} : {})});
const page=await browser.newPage({viewport:{width:1440,height:1000}});
const base=process.env.MAPPING_TEST_URL || 'http://127.0.0.1:5173/test/browser/condition-mapping.html';
const errors=[]; page.on('pageerror',e=>errors.push(e.message));
const input=page.locator('.nce-input');
const source=(name,value=false)=>input.getByRole('button',{name:`選取${value?'值':'欄位'} ${name}`,exact:true}).first();
const view=name=>input.getByRole('button',{name,exact:true}).click();
async function open(kind){await page.goto(`${base}?kind=${kind}&scenario=s9`);await page.getByRole('dialog').waitFor();await view('Table');}
async function drag(from,to){await from.scrollIntoViewIfNeeded();await to.scrollIntoViewIfNeeded();const a=await from.boundingBox(),b=await to.boundingBox();assert.ok(a&&b);const x=b.x+b.width/2,y=b.y+b.height/2;await page.mouse.move(a.x+a.width/2,a.y+a.height/2);await page.mouse.down();await page.mouse.move(x,y,{steps:20});await page.mouse.move(x+1,y);await page.mouse.up();}
async function check(target,value){await page.waitForFunction(({label,value})=>document.querySelector(`[aria-label="${label}"]`)?.value===value,{label:await target.getAttribute('aria-label'),value});assert.equal(await target.inputValue(),value);}
try{
 await open('set');const setValue=page.getByLabel('欄位值',{exact:true});
 await drag(source('price'),setValue);await check(setValue,'{{ $json.price }}');
 await view('Schema');await drag(source('stock'),setValue);await check(setValue,'{{ $json.stock }}');
 await view('JSON');await drag(source('"{{ $json.stock }}"',true),setValue);await check(setValue,'{{ $json.stock }}');
 assert.equal(await page.getByRole('group',{name:'欄位值模式'}).getByRole('button',{name:'Fixed'}).getAttribute('aria-pressed'),'true');
 await page.getByLabel('復原欄位值映射').click();assert.equal(await page.getByRole('group',{name:'欄位值模式'}).getByRole('button',{name:'Expression'}).getAttribute('aria-pressed'),'true');
 await page.getByLabel('重做欄位值映射').click();assert.equal(await page.getByRole('group',{name:'欄位值模式'}).getByRole('button',{name:'Fixed'}).getAttribute('aria-pressed'),'true');
 await page.getByLabel('清除欄位值',{exact:true}).click();await check(setValue,'');
 await open('sort');const sort=page.getByLabel('排序欄位',{exact:true});await drag(source('price'),sort);await check(sort,'price');
 await open('limit');const limit=page.getByLabel('Max Items',{exact:true});await drag(source('2',true),limit);await check(limit,'2');
 await open('splitOut');const split=page.locator('#split-out-field-path');await drag(source('values'),split);assert.equal(await split.inputValue(),'values');
 await drag(source('price'),split);assert.equal(await split.inputValue(),'values');
 await open('httpRequest');const url=page.getByLabel('URL',{exact:true});await drag(source('url'),url);await check(url,'{{ $json.url }}');
 await view('JSON');await drag(source('"https://httpbin.org/anything"',true),url);await check(url,'https://httpbin.org/anything');
 assert.equal(await page.getByRole('group',{name:'URL模式'}).getByRole('button',{name:'Fixed'}).getAttribute('aria-pressed'),'true');
 await source('"price"').click();await page.getByRole('button',{name:'套用選取欄位至URL',exact:true}).click();await check(url,'{{ $json.price }}');
 assert.deepEqual(errors,[]);console.log('PASS S9: real drag / selection across Set, Sort, Limit, Split Out, HTTP, mode and history');
}finally{await browser.close();}
}

{
// Optional Windows browser acceptance; run Vite and install Playwright as described in the README.
const browser=await chromium.launch({headless:true, ...(process.env.CHROME_PATH ? {executablePath:process.env.CHROME_PATH} : {})});
const context=await browser.newContext({viewport:{width:1440,height:1000},permissions:['clipboard-read','clipboard-write']});
const page=await context.newPage();
const errors=[];page.on('pageerror',e=>errors.push(e.message));
const base=process.env.MAPPING_TEST_URL || 'http://127.0.0.1:5173/test/browser/condition-mapping.html';
const input=page.locator('.nce-input');
const field=page.getByLabel('欄位值',{exact:true});
const mode=page.getByRole('group',{name:'欄位值模式'});
const view=name=>input.getByRole('button',{name,exact:true}).click();
const index=()=>input.getByRole('button',{name:'選取欄位 [1]',exact:true}).first();
const value=()=>input.getByRole('button',{name:'選取值 2',exact:true}).first();
async function drag(from,to){await from.scrollIntoViewIfNeeded();await to.scrollIntoViewIfNeeded();const a=await from.boundingBox(),b=await to.boundingBox();assert.ok(a&&b);const x=b.x+b.width/2,y=b.y+b.height/2;await page.mouse.move(a.x+a.width/2,a.y+a.height/2);await page.mouse.down();await page.mouse.move(x,y,{steps:20});await page.mouse.move(x+1,y);await page.mouse.up();}
async function check(expected,expectedMode){await page.waitForFunction(({expected})=>document.querySelector('[aria-label="欄位值"]')?.value===expected,{expected});assert.equal(await field.inputValue(),expected);assert.equal(await mode.getByRole('button',{name:expectedMode}).getAttribute('aria-pressed'),'true');}
try {
 await page.goto(`${base}?kind=set&scenario=s9`);await page.getByRole('dialog').waitFor();
 for(const tab of ['Schema','Table','JSON']){
   await view(tab);
   assert.ok((await input.locator('.dv-mapping-guide').innerText()).includes('欄位名稱／索引'));
   assert.equal(await index().getAttribute('data-mapping-index'),'true');
   assert.ok((await index().getAttribute('title')).includes('Expression'));
   assert.ok((await value().getAttribute('title')).includes('Fixed'));
   await drag(index(),field);await check('{{ $json.values[1] }}','Expression');
   await drag(value(),field);await check('2','Fixed');
   await drag(index(),field);await check('{{ $json.values[1] }}','Expression');
 }
 // Modifier keys do not alter the meaning of a Value; keyboard selection is retained.
 await value().click({modifiers:['Alt']});
 // A config-only save must not consume the user's pending selection.
 await page.locator('.nce-save-notice').filter({hasText:'設定已套用'}).waitFor();
 await page.getByRole('button',{name:'套用選取欄位至欄位值',exact:true}).click();await check('2','Fixed');
 await index().focus();await index().press('Enter');
 await page.getByRole('button',{name:'套用選取欄位至欄位值',exact:true}).click();await check('{{ $json.values[1] }}','Expression');
 // JSON index labels and handles must not leak into clipboard data.
 await input.getByRole('button',{name:'複製 JSON',exact:true}).click();
 await input.getByText('已複製',{exact:true}).waitFor();
 const copied=await page.evaluate(()=>navigator.clipboard.readText());
 // Windows Chromium exposes clipboard line endings as CRLF.
 assert.equal(copied.replace(/\r\n/g, '\n'), await input.locator("pre.ns-json").textContent());
 assert.deepEqual(JSON.parse(copied),JSON.parse(await page.locator('#actual-input').textContent()).map(i=>i.json));
 assert.equal(await page.locator('.nce-output [data-mapping-source]').count(),0);
 assert.deepEqual(errors,[]);console.log('PASS S9.1: explicit index/key and value drag, keyboard selection, raw JSON copy');
} finally {await browser.close();}
}
