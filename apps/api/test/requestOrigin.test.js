import test from 'node:test';
import assert from 'node:assert/strict';
import { createAllowedOrigins, isAllowedOrigin, requestOrigin, requiresOrigin, matchesOAuthState } from '../src/security/requestOrigin.js';

const origin='https://app.example.test';
const origins=createAllowedOrigins([origin]);
const request=value=>({method:'POST',headers:value===undefined?{}:{origin:value}});

test('origin policy requires an exact, serialized HTTP(S) origin',()=>{
  assert.equal(isAllowedOrigin(request(origin),origins),true);
  assert.equal(isAllowedOrigin(request(origin),undefined),false);
  for(const value of [undefined,'null','','https://app.example.test.evil.test','https://sub.app.example.test','http://app.example.test',origin+':444',origin+'/',origin+'/path',origin+'?q=1',origin+'#x','https://user@app.example.test',origin+' '+origin,origin+','+origin,[origin],origin+':443','file://app.example.test']) {
    assert.equal(isAllowedOrigin(request(value),origins),false,String(value));
  }
  assert.equal(requestOrigin({...request(origin),rawHeaders:['Origin',origin,'oRiGiN',origin]}),null);
  assert.deepEqual([...createAllowedOrigins([' HTTPS://APP.EXAMPLE.TEST:443/ '])],[origin]);
  for(const value of ['null','*','https://app.example.test/path','https://app.example.test?x=1']) assert.throws(()=>createAllowedOrigins([value]));
});

test('all unsafe methods are protected; only the exact notification POST is exempt',()=>{
  for(const method of ['POST','PUT','PATCH','DELETE','TRACE','UNKNOWN']) {
    assert.equal(requiresOrigin({method},'/api/account/verify'),true);
    assert.equal(requiresOrigin({method},'/future/write'),true);
  }
  for(const method of ['GET','HEAD','OPTIONS']) assert.equal(requiresOrigin({method},'/api/account/profile'),false);
  assert.equal(requiresOrigin({method:'POST'},'/api/payments/ecpay/notify'),false);
  for(const path of ['/api/payments/ecpay/notify/','/api/payments/ecpay/notify/extra','/api/payments/ecpay/notification','/api/orders']) assert.equal(requiresOrigin({method:'POST'},path),true);
  assert.equal(requiresOrigin({method:'PUT'},'/api/payments/ecpay/notify'),true);
});

test('OAuth state remains independent of Origin and malformed state cannot throw',()=>{
  const state='a'.repeat(43);
  assert.equal(matchesOAuthState(state,state),true);
  for(const invalid of ['',undefined,'a'.repeat(42),'b'.repeat(43),'中'.repeat(43),state+'.']) assert.equal(matchesOAuthState(state,invalid),false);
});
