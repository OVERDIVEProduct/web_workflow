import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { randomUUID, createHash, createHmac } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { schemaContract, schemaChecksum } from '../src/schemaContract.js';
import { withTemporaryMysql, tools84, dataProof } from '../../../scripts/database/local-backup.mjs';
import sharp from 'sharp';
import { createAccountSession, accountSessionCookie } from '../src/accountSessions.js';

const skip=process.env.npm_lifecycle_event!=='test:csrf:mysql'&&process.env.S14_LOCAL_MIGRATION_TEST!=='1';
const origin='https://app.example.test';
function assertSecureCookies(res) {
  for(const header of res.headers.getSetCookie()) {
    for(const attribute of ['; Secure','; HttpOnly','; SameSite=Lax','; Path=/'])assert.ok(header.includes(attribute),attribute);
  }
}
const cookieOf=res=>{assertSecureCookies(res);return res.headers.getSetCookie().find(value=>value.startsWith('overdrive_account_session='))?.split(';')[0];};

async function unusedPort() {
  const server=net.createServer();await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const port=server.address().port;await new Promise(resolve=>server.close(resolve));return port;
}

test('actual API enforces CSRF before side effects and preserves valid account/OAuth flows on isolated MySQL', {skip,timeout:90000},async t=>{
  await withTemporaryMysql(tools84(),async({db,options})=>{
    assert.notEqual(options.port,3306);
    await db.query("SET time_zone='SYSTEM'");
    for(const table of schemaContract.tables)await db.query(table.ddl);
    await db.execute('INSERT INTO schema_migrations(version,checksum,applied_at) VALUES(?,UNHEX(?),CURRENT_TIMESTAMP(3))',[schemaContract.version,schemaChecksum]);
    let smtpConnections=0;
    const smtpSockets=new Set();
    // Owned local SMTP stub rejects immediately; no mail or third-party calls.
    const smtp=net.createServer(socket=>{
      smtpConnections++;smtpSockets.add(socket);socket.on('close',()=>smtpSockets.delete(socket));
      socket.resume();socket.end('421 test SMTP unavailable\r\n');
    });
    await new Promise(resolve=>smtp.listen(0,'127.0.0.1',resolve));
    const port=await unusedPort(),googleSecret='isolated-google-secret';
    const child=spawn(process.execPath,['apps/api/src/server.js'],{cwd:fileURLToPath(new URL('../../../',import.meta.url)),windowsHide:true,
      stdio:['ignore','pipe','pipe'],env:{...process.env,NODE_ENV:'production',PORT:String(port),API_BIND_HOST:'127.0.0.1',
        MYSQL_HOST:options.host,MYSQL_PORT:String(options.port),MYSQL_DATABASE:options.database,MYSQL_USER:options.user,MYSQL_PASSWORD:options.password,
        MYSQL_PASSWORD_FILE:'',MYSQL_SERVER_PUBLIC_KEY_FILE:'',MYSQL_SSL:'false',MYSQL_POOL_LIMIT:'8',
        API_CORS_ORIGIN:origin,OVERDRIVE_BOARD_ALLOWED_ORIGINS:origin,AUTH_TRUSTED_PROXIES:'',AUTH_TRUSTED_PROXY_HOSTS:'',
        GOOGLE_OAUTH_CLIENT_ID:'isolated-client',GOOGLE_OAUTH_CLIENT_SECRET:googleSecret,GOOGLE_OAUTH_FRONTEND_URL:origin,
        GOOGLE_OAUTH_REDIRECT_URI:origin+'/backend/auth/google/callback',GOOGLE_COOKIE_SECURE:'true',APP_PUBLIC_URL:origin,PASSWORD_RESET_FRONTEND_URL:origin+'/reset-password',
        PASSWORD_RESET_RATE_SECRET:'isolated-csrf-reset-secret-at-least-32-bytes',
        SMTP_HOST:'127.0.0.1',SMTP_PORT:String(smtp.address().port),SMTP_SECURE:'false',SMTP_FROM:'test@example.test',SMTP_USER:'',SMTP_PASSWORD:'',
        ECPAY_ENABLED:'false',OVERDRIVE_DIAGNOSTICS:'0',OVERDRIVE_ANONYMOUS_DEV:'0',
      }});
    let output='';child.stdout.on('data',bytes=>{output+=bytes;});child.stderr.on('data',()=>{});
    const exited=once(child,'exit');
    const base=`http://127.0.0.1:${port}`;
    const send=(path,{method='POST',body={},source=origin,cookie,raw=false}={})=>fetch(base+path,{
      method,redirect:'manual',signal:AbortSignal.timeout(6000),
      headers:{...(source===null?{}:{Origin:source}),...(cookie?{Cookie:cookie}:{}),...(method==='GET'||method==='OPTIONS'?{}:{'Content-Type':raw?'text/plain':'application/json'})},
      ...(method==='GET'||method==='OPTIONS'?{}:{body:raw?body:JSON.stringify(body)}),
    });
    try {
      for(let i=0;!output.includes('API listening at')&&i<150;i++) {
        if(child.exitCode!==null)throw Error('isolated API failed to start');await delay(100);
      }
      assert.match(output,/API listening at/);
      const email=randomUUID()+'@example.test',password='CsrfPassword1';
      let cookie,id;
      await t.test('allowed registration and login create a working session',async()=>{
        const registered=await send('/api/register',{body:{email,password,displayName:'Origin test'}});
        assert.equal(registered.status,201);id=(await registered.json()).id;cookie=cookieOf(registered);assert.ok(cookie);
        assert.match(registered.headers.get('set-cookie'),/Max-Age=2592000/);
        const loggedIn=await send('/api/account/verify',{body:{email,password},cookie});
        assert.equal(loggedIn.status,200);cookie=cookieOf(loggedIn);assert.ok(cookie);
        assert.doesNotMatch(loggedIn.headers.get('set-cookie'),/Max-Age/);
        assert.equal((await send('/api/account/session',{method:'GET',source:null,cookie})).status,200);
      });
      await t.test('rejected requests cannot mutate any table, cookies, quotas or SMTP',async()=>{
        const before=await dataProof(db,schemaContract);
        const routes=[['POST','/api/register'],['POST','/api/account/verify'],['POST','/api/account/logout'],['POST','/api/auth/logout'],['PUT','/api/account/profile'],['PUT','/api/account/password'],['PUT','/api/account/avatar'],['PUT','/api/account/onboarding'],['POST','/api/account/password-reset/request'],['POST','/api/account/password-reset/complete'],['POST','/api/auth/google/verification'],['POST','/api/notifications'],['POST','/api/comment-notifications'],['POST','/api/boards'],['POST','/api/teams'],['POST','/api/projects'],['POST','/api/orders'],['PUT','/api/members/legacy'],['PUT','/api/workflows/legacy'],['POST','/api/demo/rooms'],['POST','/diagnostics/client']];
        for(const [method,path]of routes)for(const source of [null,'null','https://evil.test',origin+'.evil.test']) {
          const response=await send(path,{method,source,cookie,body:'not JSON',raw:true});
          assert.equal(response.status,403,`${method} ${path} ${source}`);
          assert.deepEqual(await response.json(),{code:'CSRF_ORIGIN_DENIED'});
          assert.equal(response.headers.get('set-cookie'),null);
        }
        assert.deepEqual(await dataProof(db,schemaContract),before);
        assert.equal(smtpConnections,0);
      });
      await t.test('valid profile, password, avatar and onboarding updates still work',async()=>{
        const initialProfile=await send('/api/account/profile',{method:'PUT',cookie,body:{displayName:'Updated'}});
        assert.equal(initialProfile.status,200);
        assert.deepEqual(await initialProfile.json(),{id,email,displayName:'Updated',hasPassword:true,hasAvatar:false});
        assert.equal((await send('/api/account/password',{method:'PUT',cookie,body:{currentPassword:password,newPassword:'ChangedPassword1',confirmPassword:'ChangedPassword1'}})).status,200);
        const image=await sharp({create:{width:2,height:2,channels:4,background:'#ffcc00'}}).png().toBuffer();
        const dataUrl='data:image/png;base64,'+image.toString('base64');
        assert.equal((await send('/api/account/avatar',{method:'PUT',cookie,body:{dataUrl}})).status,200);
        assert.equal((await send(`/api/account/onboarding?account=${id}`,{method:'PUT',cookie,body:{action:'home'}})).status,200);
        const [[account]]=await db.execute('SELECT display_name,avatar_mime_type,onboarding_stage FROM user_accounts WHERE id=?',[id]);
        assert.deepEqual({...account},{display_name:'Updated',avatar_mime_type:'image/webp',onboarding_stage:'create'});
        const uploaded=await send('/api/account/avatar',{method:'GET',cookie});
        assert.equal(uploaded.status,200);assert.equal(uploaded.headers.get('content-type'),'image/webp');
        const uploadedBytes=Buffer.from(await uploaded.arrayBuffer());
        assert.equal((await sharp(uploadedBytes).metadata()).format,'webp');
        const renamed=await send('/api/account/profile',{method:'PUT',cookie,body:{displayName:'Avatar retained'}});
        assert.equal(renamed.status,200);
        const completeProfile={id,email,displayName:'Avatar retained',hasPassword:true,hasAvatar:true};
        assert.deepEqual(await renamed.json(),completeProfile);
        assert.deepEqual(await (await send('/api/account/profile',{method:'GET',cookie})).json(),completeProfile);
        const fakeDataUrl='data:image/png;base64,'+Buffer.from([137,80,78,71,13,10,26,10,1]).toString('base64');
        const rejected=await send('/api/account/avatar',{method:'PUT',cookie,body:{dataUrl:fakeDataUrl}});
        assert.equal(rejected.status,400);assert.equal((await rejected.json()).code,'AVATAR_INVALID_IMAGE');
        const [[unchanged]]=await db.execute('SELECT avatar_data,avatar_mime_type FROM user_accounts WHERE id=?',[id]);
        assert.deepEqual(unchanged.avatar_data,uploadedBytes);assert.equal(unchanged.avatar_mime_type,'image/webp');
        assert.equal((await send('/api/account/profile',{method:'PUT',body:{displayName:'unauthenticated'}})).status,401);
      });
      await t.test('profile save explicitly preserves false flags for passwordless accounts without avatars',async()=>{
        const googleId=randomUUID(),googleEmail=randomUUID()+'@example.test';
        await db.execute('INSERT INTO user_accounts(id,email,display_name) VALUES(?,?,?)',[googleId,googleEmail,'Google fixture']);
        const session=await createAccountSession(db,googleId);
        const result=await send('/api/account/profile',{method:'PUT',cookie:accountSessionCookie+'='+session.token,body:{displayName:'Google renamed'}});
        assert.equal(result.status,200);
        assert.deepEqual(await result.json(),{id:googleId,email:googleEmail,displayName:'Google renamed',hasPassword:false,hasAvatar:false});
      });
      await t.test('OAuth redirects remain usable; bad state and the retired GET cannot establish sessions',async()=>{
        const started=await send('/auth/google',{method:'GET',source:null});assert.equal(started.status,302);
        assertSecureCookies(started);assert.match(started.headers.get('set-cookie'),/Max-Age=600/);
        const authorization=new URL(started.headers.get('location'));assert.equal(authorization.hostname,'accounts.google.com');
        const state=authorization.searchParams.get('state');assert.match(state,/^[A-Za-z0-9_-]{43}$/);
        const stateCookie=started.headers.getSetCookie()[0].split(';')[0];
        for(const returned of ['', 'b'.repeat(43),'中'.repeat(43)]) {
          const callback=await send('/auth/google/callback?code=unused&state='+encodeURIComponent(returned),{method:'GET',source:null,cookie:stateCookie});
          assert.equal(callback.status,302);assert.match(callback.headers.get('location'),/google_error=cancelled/);
          assert.equal(cookieOf(callback),undefined);
        }
        const before=await dataProof(db,schemaContract);
        const retired=await send('/api/auth/google/session',{method:'GET',source:null,cookie});
        assert.equal(retired.status,410);assert.equal(retired.headers.get('set-cookie'),null);
        assert.deepEqual(await dataProof(db,schemaContract),before);
      });
      await t.test('Google verification POST validates Origin and its existing handoff',async()=>{
        const verification=randomUUID(),code='ABCDEFGH';
        await db.execute('INSERT INTO account_login_verifications(id,user_account_id,email,code_hash,expires_at) VALUES(?,?,?,?,DATE_ADD(NOW(),INTERVAL 10 MINUTE))',[verification,id,email,createHash('sha256').update(code).digest()]);
        const payload=Buffer.from(JSON.stringify({id:verification,exp:Date.now()+300000})).toString('base64url');
        const handoff='google_verification_handoff='+encodeURIComponent(payload+'.'+createHmac('sha256',googleSecret).update(payload).digest('base64url'));
        const denied=await send('/api/auth/google/verification',{source:'null',cookie:handoff,body:{code}});assert.equal(denied.status,403);
        const [[before]]=await db.execute('SELECT attempts,consumed_at FROM account_login_verifications WHERE id=?',[verification]);assert.equal(before.attempts,0);assert.equal(before.consumed_at,null);
        const accepted=await send('/api/auth/google/verification',{cookie:handoff,body:{code}});assert.equal(accepted.status,200);cookie=cookieOf(accepted);assert.ok(cookie);
        assert.equal((await send('/api/auth/google/verification',{cookie:handoff,body:{code}})).status,401);
      });
      await t.test('valid reset requests keep their cooldown and logout still clears the session',async()=>{
        const first=await send('/api/account/password-reset/request',{body:{email}});assert.equal(first.status,202);
        assert.deepEqual(await first.json(),{ok:true});
        const second=await send('/api/account/password-reset/request',{body:{email}});assert.equal(second.status,202);
        const [[tokens]]=await db.execute('SELECT COUNT(*) AS n FROM account_password_resets WHERE user_account_id=?',[id]);assert.equal(tokens.n,1);
        const logout=await send('/api/account/logout',{cookie});assert.equal(logout.status,200);assert.match(logout.headers.get('set-cookie'),/Max-Age=0/);
        assertSecureCookies(logout);
        assert.equal((await send('/api/account/session',{method:'GET',source:null,cookie})).status,401);
      });
      await t.test('preflight and exact payment exception preserve their own semantics',async()=>{
        const good=await send('/api/account/verify',{method:'OPTIONS'});assert.equal(good.status,204);assert.equal(good.headers.get('access-control-allow-origin'),origin);
        const bad=await send('/api/account/verify',{method:'OPTIONS',source:'null'});assert.equal(bad.status,403);assert.equal(bad.headers.get('access-control-allow-origin'),null);
        const notify=await send('/api/payments/ecpay/notify',{source:null});assert.equal(notify.status,503);assert.equal(await notify.text(),'0|Error');
        for(const path of ['/api/payments/ecpay/notify/','/api/payments/ecpay/notify/extra'])assert.equal((await send(path,{source:null})).status,403);
      });
      await t.test('a valid reset token survives a rejected completion and works from the allowed origin',async()=>{
        const token=createHash('sha256').update(randomUUID()).digest('base64url'),resetId=randomUUID();
        await db.execute('INSERT INTO account_password_resets(id,user_account_id,token_hash,expires_at) VALUES(?,?,?,DATE_ADD(NOW(),INTERVAL 15 MINUTE))',[resetId,id,createHash('sha256').update(token).digest()]);
        const body={token,newPassword:'ResetPassword1'};
        assert.equal((await send('/api/account/password-reset/complete',{body,source:'https://evil.test'})).status,403);
        const [[pending]]=await db.execute('SELECT consumed_at FROM account_password_resets WHERE id=?',[resetId]);assert.equal(pending.consumed_at,null);
        assert.equal((await send('/api/account/password-reset/complete',{body})).status,200);
        assert.equal((await send('/api/account/password-reset/complete',{body})).status,400);
      });
    } finally {
      if(child.exitCode===null)child.kill();
      await exited;
      for(const socket of smtpSockets)socket.destroy();
      await new Promise(resolve=>smtp.close(resolve));
    }
  });
});
