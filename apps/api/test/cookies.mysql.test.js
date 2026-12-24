import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID,createHash,createHmac } from 'node:crypto';
import { schemaContract,schemaChecksum } from '../src/schemaContract.js';
import { tools84,withTemporaryMysql } from '../../../scripts/database/local-backup.mjs';
import { withCookieApi,withPublicCookieTunnel,unusedCookiePort,cookieGoogleSecret } from './helpers/cookieApi.js';

const publicTest=process.env.COOKIE_PUBLIC_HTTPS_TEST==='1'||process.env.npm_lifecycle_event==='test:cookies:public';
const skip=!publicTest&&process.env.S14_LOCAL_MIGRATION_TEST!=='1'&&process.env.npm_lifecycle_event!=='test:cookies:mysql';
const cookieName='overdrive_account_session';

async function initialize(db) {
  await db.query("SET time_zone='SYSTEM'");
  for(const table of schemaContract.tables)await db.query(table.ddl);
  await db.execute('INSERT INTO schema_migrations(version,checksum,applied_at) VALUES(?,UNHEX(?),CURRENT_TIMESTAMP(3))',[schemaContract.version,schemaChecksum]);
}

async function browserFlow(db,base,secure,publicHeaders={}) {
  const {chromium}=await import('playwright');
  const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe'});
  try {
    const context=await browser.newContext({extraHTTPHeaders:publicHeaders});const page=await context.newPage();
    await page.goto(base+'/healthz');
    const email=randomUUID()+'@example.test';
    const send=async(path,body,method='POST')=>page.evaluate(async({path,body,method})=>{
      const response=await fetch(path,{method,credentials:'include',redirect:'manual',...(method==='GET'?{}:{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})});
      return {status:response.status,body:response.type==='opaqueredirect'?null:await response.json().catch(()=>null)};
    },{path,body,method});
    const signup=await send('/api/register',{email,password:'CookiePassword1',displayName:'Cookie test'});assert.equal(signup.status,201);
    const id=signup.body.id;
    const session=()=>context.cookies(base).then(cookies=>cookies.find(cookie=>cookie.name===cookieName));
    let cookie=await session();assert.ok(cookie);assert.equal(cookie.secure,secure);assert.equal(cookie.httpOnly,true);assert.equal(cookie.sameSite,'Lax');assert.equal(cookie.path,'/');
    assert.ok(cookie.expires>Date.now()/1000+86400);
    assert.equal((await send('/api/account/session',undefined,'GET')).body.id,id);
    assert.ok(!(await page.evaluate(()=>document.cookie)).includes(cookieName),'HttpOnly must hide the session from JS');
    await send('/auth/google',undefined,'GET');
    await context.addCookies([{name:'google_verification_handoff',value:'stale-test-handoff',url:base,httpOnly:true,secure,sameSite:'Lax'}]);
    await send('/api/account/logout',{});assert.equal(await session(),undefined);
    assert.equal((await context.cookies(base)).some(cookie=>['google_oauth_state','google_verification_handoff'].includes(cookie.name)),false);
    const login=await send('/api/account/verify',{email,password:'CookiePassword1',rememberMe:false});assert.equal(login.status,200);
    cookie=await session();assert.equal(cookie.expires,-1);assert.equal(cookie.secure,secure);
    await send('/api/account/logout',{});
    const remembered=await send('/api/account/verify',{email,password:'CookiePassword1',rememberMe:true});assert.equal(remembered.status,200);
    assert.ok((await session()).expires>Date.now()/1000+86400);
    await send('/auth/google',undefined,'GET');
    const state=(await context.cookies(base)).find(cookie=>cookie.name==='google_oauth_state');assert.ok(state);assert.equal(state.secure,secure);assert.equal(state.httpOnly,true);assert.equal(state.sameSite,'Lax');
    await send('/auth/google/callback?state=wrong&code=unused',undefined,'GET');
    assert.equal((await context.cookies(base)).some(cookie=>cookie.name==='google_oauth_state'),false);
    const verification=randomUUID(),code='ABCDEFGH';
    await db.execute('INSERT INTO account_login_verifications(id,user_account_id,email,code_hash,expires_at) VALUES(?,?,?,?,DATE_ADD(NOW(),INTERVAL 10 MINUTE))',[verification,id,email,createHash('sha256').update(code).digest()]);
    const payload=Buffer.from(JSON.stringify({id:verification,exp:Date.now()+300000})).toString('base64url');
    const handoff=payload+'.'+createHmac('sha256',cookieGoogleSecret).update(payload).digest('base64url');
    await context.addCookies([{name:'google_verification_handoff',value:encodeURIComponent(handoff),url:base,httpOnly:true,secure,sameSite:'Lax'}]);
    const verified=await send('/api/auth/google/verification',{code});assert.equal(verified.status,200);
    assert.equal((await context.cookies(base)).some(cookie=>cookie.name==='google_verification_handoff'),false);
    assert.equal((await session()).secure,secure);
    await send('/api/account/logout',{});assert.equal(await session(),undefined);
    assert.equal((await send('/api/account/session',undefined,'GET')).status,401);
  } finally {await browser.close();}
}

test('Cookie modes work against a real API and isolated MySQL', {skip,timeout:90000},async t=>{
  await withTemporaryMysql(tools84(),async({db,options})=>{
    assert.notEqual(options.port,3306);await initialize(db);
    await t.test('loopback HTTP browser can register, keep session, remember login, verify Google code and logout',async()=>{
      await withCookieApi(options,{secure:false},async({base})=>browserFlow(db,base,false));
    });
    await t.test('production headers are Secure behind an internal HTTP hop',async()=>{
      await withCookieApi(options,{secure:true,origin:'https://cookie.example.test'},async({base,origin})=>{
        const email=randomUUID()+'@example.test';
        const registered=await fetch(base+'/api/register',{method:'POST',headers:{Origin:origin,'X-Forwarded-Proto':'http','Content-Type':'application/json'},body:JSON.stringify({email,password:'CookiePassword1',displayName:'Header test'})});
        assert.equal(registered.status,201);
        for(const header of registered.headers.getSetCookie())for(const attr of ['; Secure','; HttpOnly','; SameSite=Lax','; Path=/'])assert.ok(header.includes(attr),attr);
        const oauth=await fetch(base+'/auth/google',{redirect:'manual'});assert.equal(oauth.status,302);assert.match(oauth.headers.get('set-cookie'),/; Secure/);
        const cookie=registered.headers.getSetCookie()[0].split(';')[0];
        const logout=await fetch(base+'/api/account/logout',{method:'POST',headers:{Origin:origin,Cookie:cookie}});assert.equal(logout.status,200);
        assert.match(logout.headers.get('set-cookie'),/; Secure/);assert.match(logout.headers.get('set-cookie'),/Max-Age=0/);
      });
    });
    if(publicTest)await t.test('public HTTPS browser receives and clears Secure cookies through a temporary tunnel',async()=>{
      const port=await unusedCookiePort();
      await withPublicCookieTunnel(port,origin=>withCookieApi(options,{secure:true,origin,port},async()=>{
        // Never use a user-supplied existing deployment or developer database.
        await browserFlow(db,origin,true,{'ngrok-skip-browser-warning':'cookie-security-test'});
      }));
    });
  });
});
