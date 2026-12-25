import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createCookiePolicy, cookieNames } from '../src/security/cookies.js';

const production={NODE_ENV:'production',GOOGLE_COOKIE_SECURE:'true',GOOGLE_OAUTH_FRONTEND_URL:'https://app.example.test'};
const local={NODE_ENV:'development',GOOGLE_COOKIE_SECURE:'false',API_CORS_ORIGIN:'http://127.0.0.1:5173,http://localhost:5173'};

test('production and public HTTPS require explicit secure configuration',()=>{
  for(const value of [undefined,'','false','TRUE','False','1','yes',' true ']) assert.throws(()=>createCookiePolicy({...production,GOOGLE_COOKIE_SECURE:value}),/\[Cookie\]/);
  assert.equal(createCookiePolicy(production).secure,true);
  assert.throws(()=>createCookiePolicy({...production,GOOGLE_OAUTH_FRONTEND_URL:'http://app.example.test'}),/HTTPS/);
  assert.throws(()=>createCookiePolicy({...production,GOOGLE_OAUTH_REDIRECT_URI:'http://localhost/callback'}),/HTTPS/);
  assert.throws(()=>createCookiePolicy({...production,APP_PUBLIC_URL:'not a URL'}),/APP_PUBLIC_URL/);
  assert.throws(()=>createCookiePolicy({...production,API_CORS_ORIGIN:'https://user:private@app.example.test'}),error=>!error.message.includes('private'));
});

test('insecure cookies are confined to explicit development and loopback HTTP',()=>{
  assert.equal(createCookiePolicy(local).localHttp,true);
  for(const extra of [{NODE_ENV:undefined},{NODE_ENV:'test'},{NODE_ENV:'staging'},{API_CORS_ORIGIN:''},{API_CORS_ORIGIN:'http://localhost.evil.test'},{API_CORS_ORIGIN:'https://localhost'},{API_CORS_ORIGIN:'http://192.168.1.10'},{OVERDRIVE_BOARD_ALLOWED_ORIGINS:'https://random.trycloudflare.com'},{OVERDRIVE_CLOUDFLARE_INGRESS:'1'},{APP_PUBLIC_URL:'https://app.example.test'}]) assert.throws(()=>createCookiePolicy({...local,...extra}),/\[Cookie\]/);
  assert.equal(createCookiePolicy({...local,API_CORS_ORIGIN:'http://[::1]:5173'}).localHttp,true);
});

test('creation, remembered sessions, short handoffs and deletion share identical security attributes',()=>{
  for(const environment of [production,local]) {
    const policy=createCookiePolicy(environment);
    for(const name of Object.values(cookieNames)) {
      const header=policy.serialize(name,'test token',300);
      assert.match(header,/Path=\/; HttpOnly; SameSite=Lax/);
      assert.equal(/; Secure(?:;|$)/.test(header),policy.secure);
      assert.match(header,/Max-Age=300/);assert.match(header,/test%20token/);
      const clear=policy.clear(name);
      assert.match(clear,/Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT/);
      assert.equal(/; Secure(?:;|$)/.test(clear),policy.secure);
      assert.match(clear,/Path=\/; HttpOnly; SameSite=Lax/);
      assert.doesNotMatch(header,/Domain=/);
    }
    assert.doesNotMatch(policy.serialize(cookieNames.session,'session',null),/Max-Age|Expires/);
    assert.match(policy.serialize(cookieNames.session,'session',2592000),/Max-Age=2592000/);
    assert.throws(()=>policy.serialize('unexpected\r\nheader','value',1));
    for(const age of [-1,undefined,Infinity,1.5])assert.throws(()=>policy.serialize(cookieNames.session,'value',age));
  }
});

test('an actual production API exits before opening services when Cookie configuration is unsafe',async()=>{
  for(const value of ['false','invalid','']) {
    const child=spawn(process.execPath,['apps/api/src/server.js'],{cwd:fileURLToPath(new URL('../../../',import.meta.url)),windowsHide:true,
      env:{...process.env,NODE_ENV:'production',GOOGLE_COOKIE_SECURE:value,MYSQL_HOST:'127.0.0.1',MYSQL_PORT:'1',SMTP_HOST:'',ECPAY_ENABLED:'false'},stdio:['ignore','pipe','pipe']});
    let output='';child.stdout.on('data',data=>{output+=data;});child.stderr.on('data',data=>{output+=data;});
    const timer=setTimeout(()=>child.kill(),5000);
    const code=await new Promise((resolve,reject)=>{child.once('error',reject);child.once('exit',resolve);});clearTimeout(timer);
    assert.notEqual(code,0);assert.match(output,/\[Cookie\]/);assert.doesNotMatch(output,/API listening at/);
  }
});
