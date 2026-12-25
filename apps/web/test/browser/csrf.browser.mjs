import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';

const server=await createServer({root:fileURLToPath(new URL('../../',import.meta.url)),server:{host:'127.0.0.1',port:0}});
let browser;
try {
  await server.listen();const origin=`http://127.0.0.1:${server.httpServer.address().port}`;
  browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe'});
  for(const language of ['zh-TW','en'])for(const width of [390,1440]) {
    const page=await browser.newPage({viewport:{width,height:850}});
    await page.addInitScript(language=>localStorage.setItem('overdrive:preferences',JSON.stringify({language})),language);
    await page.route('**/backend/api/account/session',route=>route.fulfill({status:401,body:'{}'}));
    let deny=true,requests=0;
    const reply=route=>{
      requests++;
      return route.fulfill({status:deny?403:401,contentType:'application/json',body:JSON.stringify(deny?{code:'CSRF_ORIGIN_DENIED'}:{error:'Ordinary account error'})});
    };
    await page.route('**/backend/api/account/verify',reply);
    await page.route('**/backend/api/register',reply);
    await page.route('**/backend/api/account/password-reset/request',reply);
    for(const path of ['/login','/register','/forgot-password']) {
      deny=true;await page.goto(origin+path);
      const email=page.locator(path==='/forgot-password'?'#forgot-password-email':'#registration-email');
      await email.fill('test@example.test');
      if(path!=='/forgot-password')await page.locator('#registration-password').fill('CsrfPassword1');
      if(path==='/register')await page.locator('#registration-name').fill('Origin test');
      const submit=page.locator('button[type=submit]');await submit.click();
      const error=page.getByRole('alert');await error.waitFor();
      assert.match(await error.textContent(),language==='en'?/origin is not authorized/:/來源未獲授權/);
      assert.equal(await submit.isEnabled(),true);
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
      const previous=requests;deny=false;await submit.click();
      await page.waitForFunction(()=>document.querySelector('button[type=submit]')?.disabled===false);
      assert.equal(requests,previous+1);
      assert.doesNotMatch(await error.textContent(),language==='en'?/origin is not authorized/:/來源未獲授權/);
    }
    // A denied logout must preserve the confirmed browser identity.
    await page.route('**/backend/api/account/logout',route=>route.fulfill({status:403,contentType:'application/json',body:'{"code":"CSRF_ORIGIN_DENIED"}'}));
    const result=await page.evaluate(async()=>{
      const api=await import('/src/features/profile/api/registrationApi.ts');
      localStorage.setItem('overdrive:registered-account-id','confirmed-user');
      try {await api.signOutAccount();return {denied:false};}
      catch(error) {return {denied:true,message:error.message,id:localStorage.getItem('overdrive:registered-account-id')};}
    });
    assert.equal(result.denied,true);assert.equal(result.id,'confirmed-user');
    assert.match(result.message,language==='en'?/origin is not authorized/:/來源未獲授權/);
    await page.close();
  }
  console.log('CSRF UI: Chinese/English at 390/1440px, login/register/reset rejection, retry and preserved identity passed');
} finally {await browser?.close();await server.close();}
