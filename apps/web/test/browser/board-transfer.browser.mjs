import assert from 'node:assert/strict';
import { expect } from 'playwright/test';
import { BASE, runBoardTest, isolate } from './board-lock-support.mjs';

const fixture={
  format:'overdrive.board',schemaVersion:1,exportedAt:'2026-01-01T00:00:00Z',board:{name:'Imported'},
  modules:{canvas:{version:1,data:{objects:[],connections:[],groups:[]}},workflow:{version:1,data:{nodes:[],edges:[]}}},
  assets:[],references:[],
};
const file=value=>({name:'board.json',mimeType:'application/json',buffer:Buffer.from(typeof value==='string'?value:JSON.stringify(value))});

runBoardTest('S23 import/export feedback, retries and uncertain writes',async browser=>{
  const page=await browser.newPage({viewport:{width:1440,height:900}});
  page.setDefaultTimeout(12000);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',isolate);
  await page.route('**/api/auth/board-session',r=>r.fulfill({json:{kind:'member',canCreateServer:true,devAvailable:false,personal:true,principalId:'transfer-owner'}}));
  let writes=0, exported=0, lastImport;
  let response={status:403,json:{error:'SQL driver private password'}};
  await page.route('**/api/boards/import',async r=>{
    writes++;
    lastImport=r.request().postDataJSON().document;
    if(response.abort)return r.abort('connectionfailed');
    await r.fulfill(response);
  });
  await page.route('**/api/boards/board-transfer-test/export',async r=>{exported++;await r.fulfill(response);});
  await page.goto(BASE+'/test/browser/board-transfer.html');
  const dialog=page.getByRole('dialog');
  const pick=dialog.locator('input[type=file]');
  const create=dialog.getByRole('button',{name:'Create New Board',exact:true});
  const alert=dialog.getByRole('alert');
  const close=()=>dialog.getByRole('button',{name:'Close',exact:true}).last().click();
  await page.getByText('Open import',{exact:true}).click();
  await expect(create).toBeDisabled();
  for(const [input,text] of [
    ['{','not valid JSON'],
    [{...fixture,format:'other'},'not an OVERDRIVE'],
    [{...fixture,schemaVersion:99},'version is not supported'],
    [{...fixture,password:'private-file-data'},'JSON structure is invalid'],
    [{...fixture,modules:{...fixture.modules,future:{version:1,data:{}}}},'unknown module'],
    [{...fixture,modules:{...fixture.modules,canvas:{version:99,data:{}}}},'module version is not supported'],
    [{...fixture,board:{name:'X',settings:{width:-1}}},'name or settings are invalid'],
  ]){
    await pick.setInputFiles(file(input));
    await expect(alert).toContainText(text);
    await expect(create).toBeDisabled();
    assert.doesNotMatch(await dialog.innerText(),/private-file-data|SQL driver/);
  }
  await pick.setInputFiles(file('{'));
  await page.getByText('Chinese',{exact:true}).evaluate(b=>b.click());
  await expect(alert).toContainText('檔案不是有效的 JSON');
  await page.getByText('English',{exact:true}).evaluate(b=>b.click());
  await expect(alert).toContainText('not valid JSON');
  // Choosing the same file must work again after a read failure.
  await page.evaluate(()=>{
    const read=File.prototype.text;let calls=0;
    File.prototype.text=function(){return ++calls===1?Promise.reject(Error('private path')):read.call(this)};
  });
  await pick.setInputFiles(file(fixture));
  await expect(alert).toContainText('Could not read the file');
  await pick.setInputFiles(file(fixture));
  await expect(create).toBeEnabled();
  await expect(dialog.getByText('This board has no content to preview.')).toBeVisible();
  await expect(page.locator('#created')).toHaveText('0');
  // A superseded slow read must never re-enable an invalid new selection.
  await page.evaluate(()=>{
    const read=File.prototype.text;
    File.prototype.text=function(){
      return this.name==='slow.json'?new Promise(resolve=>{window.finishFileRead=resolve}):read.call(this);
    };
  });
  await pick.setInputFiles({...file(fixture),name:'slow.json'});
  await expect(dialog.getByRole('status')).toContainText('Reading and checking');
  await expect(create).toBeDisabled();
  await pick.setInputFiles(file('{'));
  await expect(alert).toContainText('not valid JSON');
  await page.evaluate(f=>window.finishFileRead(JSON.stringify(f)),fixture);
  await expect(create).toBeDisabled();
  await expect(alert).toContainText('not valid JSON');
  const huge=file(' '.repeat(8*1024*1024+1));
  await pick.setInputFiles(huge);
  await expect(alert).toContainText('8 MB');
  await pick.setInputFiles(file(fixture));
  await expect(create).toBeEnabled();
  await page.getByLabel('Allow import').evaluate(b=>b.click());
  await expect(create).toBeDisabled();
  await page.getByLabel('Allow import').evaluate(b=>b.click());
  await page.getByLabel('Fail local storage').evaluate(b=>b.click());
  await create.click();
  await expect(alert).toContainText('available storage');
  assert.doesNotMatch(await dialog.innerText(),/DOMException|private browser/);
  await page.getByLabel('Fail local storage').evaluate(b=>b.click());
  await create.evaluate(b=>{b.click();b.click()});
  await expect(page.locator('#created')).toHaveText('1');
  await expect(create).toBeDisabled();
  await close();
  await page.getByLabel('Server mode').check();
  for(const [status,fragment] of [[401,'session'],[403,'permissions'],[404,'not found'],[409,'state has changed'],[413,'8 MB'],[429,'Too many'],[422,'server rejected']]){
    response={status,json:{error:'SQL driver private password'}};
    await page.getByText('Open import',{exact:true}).click();
    await pick.setInputFiles(file(fixture));
    await expect(create).toBeEnabled();
    const n=writes;
    await create.click();
    await expect(alert).toContainText(fragment);
    assert.equal(writes,n+1);
    assert.doesNotMatch(await dialog.innerText(),/SQL driver private password/);
    await close();
  }
  for(const result of [{status:503,json:{}},{status:200,json:{}},{abort:true}]){
    response=result;
    await page.getByText('Open import',{exact:true}).click();
    await pick.setInputFiles(file(fixture));
    await expect(create).toBeEnabled();
    await create.click();
    await expect(alert).toContainText('import result is unconfirmed');
    await expect(create).toBeDisabled();
    await expect(pick).toBeDisabled();
    await expect(dialog.getByRole('textbox',{name:'New board name'})).toBeDisabled();
    await close();
  }
  // Server import success remains one write even if the parent does not navigate.
  response={status:409,json:{code:'DUPLICATE_RESOURCE_NAME'}};
  await page.getByText('Open import',{exact:true}).click();
  await pick.setInputFiles(file(fixture));
  const name=dialog.getByRole('textbox',{name:'New board name'});
  await expect(name).toHaveValue('Imported');
  await create.click();
  await expect(alert).toContainText('already exists');
  await expect(name).toBeFocused();
  await expect(create).toBeDisabled();
  const original=lastImport;
  await name.fill('   ');
  await expect(create).toBeDisabled();
  await name.fill('  下一場 Demo  ');
  await expect(alert).toHaveCount(0);
  response={status:201,json:{boardId:'board-imported'}};
  await expect(create).toBeEnabled();
  const before=writes;
  await create.evaluate(b=>{b.click();b.click()});
  await expect(page.locator('#created')).toHaveText('2');
  assert.equal(writes,before+1);
  assert.equal(lastImport.board.name,'下一場 Demo');
  assert.deepEqual(lastImport.modules,original.modules);
  await expect(name).toBeDisabled();
  await expect(create).toBeDisabled();
  await close();
  await page.getByText('Open export',{exact:true}).click();
  const download=dialog.getByRole('button',{name:'Export committed server version'});
  response={status:403,json:{error:'SQL private details'}};
  await download.click();
  await expect(alert).toContainText('permissions');
  response={status:200,json:{notABoard:true}};
  await download.click();
  await expect(alert).toContainText('invalid board export');
  response={status:200,json:fixture};
  const [saved]=await Promise.all([page.waitForEvent('download'),download.click()]);
  assert.equal(saved.suggestedFilename(),'Transfer test.board.json');
  let bytes='';
  for await(const chunk of await saved.createReadStream())bytes+=chunk.toString();
  assert.deepEqual(JSON.parse(bytes),fixture);
  await expect(dialog.getByRole('status')).toContainText('Check your browser downloads');
  assert.equal(exported,3);
  await close();
  assert.deepEqual(errors,[]);
  console.log('PASS S23 localized file errors, stale reads, same-file retry, local storage, HTTP errors, uncertain import and actual download');
});
