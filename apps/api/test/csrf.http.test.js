import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { protectMutationOrigin, createAllowedOrigins } from '../src/security/requestOrigin.js';
import { handleTeamRequest } from '../src/teamHttpApi.js';
import { handleProjectRequest } from '../src/projectHttpApi.js';
import { handleBoardSharingRequest } from '../src/boardModules/boardSharing.js';
import { handleBoardOwnershipRequest } from '../src/boardModules/boardOwnership.js';
import { createPaymentHandler } from '../src/payments/routes.js';
import { PaymentMemoryStore } from './helpers/paymentMemoryStore.js';
import { createOrder, createPayment } from '../src/payments/orders.js';
import { generateCheckMacValue } from '../src/payments/ecpay.js';

const origin='https://app.example.test',origins=createAllowedOrigins([origin]);
async function serve(handler,work) {
  const server=http.createServer(handler);
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  try {await work(`http://127.0.0.1:${server.address().port}`);} finally {server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
}

test('real HTTP origin boundary rejects all mutations before body, identity and side effects',async()=>{
  let touched=0;
  await serve((req,res)=>{
    if(protectMutationOrigin(req,res,new URL(req.url,'http://local').pathname,origins))return;
    touched++;res.writeHead(204);res.end();
  },async base=>{
    const routes=[['POST','/api/register'],['POST','/api/account/verify'],['POST','/api/auth/logout'],['POST','/api/account/logout'],['PUT','/api/account/profile'],['PUT','/api/account/password'],['PUT','/api/account/avatar'],['DELETE','/api/account/avatar'],['PUT','/api/account/onboarding'],['POST','/api/account/password-reset/request'],['POST','/api/account/password-reset/complete'],['POST','/api/auth/google/verification'],['POST','/api/notifications'],['POST','/api/comment-notifications'],['POST','/api/boards'],['PATCH','/api/boards/test'],['DELETE','/api/boards/test'],['POST','/api/teams'],['POST','/api/projects'],['POST','/api/orders'],['POST','/api/demo/rooms'],['POST','/diagnostics/client'],['PUT','/api/members/test'],['PUT','/api/workflows/test']];
    for(const [method,path] of routes) for(const value of [undefined,'null','https://evil.test']) {
      const response=await fetch(base+path,{method,headers:{cookie:'overdrive_account_session=valid','Content-Type':'text/plain',...(value===undefined?{}:{Origin:value})},body:'not JSON'});
      assert.equal(response.status,403,`${method} ${path} ${value}`);
      assert.deepEqual(await response.json(),{code:'CSRF_ORIGIN_DENIED'});
      assert.equal(response.headers.get('set-cookie'),null);
    }
    assert.equal(touched,0);
    for(const [method,path] of routes) assert.equal((await fetch(base+path,{method,headers:{Origin:origin}})).status,204);
    const before=touched;
    await new Promise((resolve,reject)=>{
      const req=http.request(base+'/api/account/verify',{method:'POST',headers:['Host',new URL(base).host,'Origin',origin,'Origin',origin]},res=>{
        res.resume();res.on('end',()=>{try{assert.equal(res.statusCode,403);resolve();}catch(e){reject(e);}});
      });req.on('error',reject);req.end();
    });
    assert.equal(touched,before);
  });
});

test('standalone team, project, sharing and ownership handlers use the same gate before DB',async()=>{
  let reads=0;
  const pool={execute:async()=>{reads++;throw Error('unexpected identity lookup');}};
  const cases=[['POST','/api/teams',handleTeamRequest],['POST','/api/projects',handleProjectRequest],['PUT','/api/boards/board-test/sharing',handleBoardSharingRequest],['PATCH','/api/boards/board-test/ownership',handleBoardOwnershipRequest]];
  for(const [method,path,handler] of cases) await serve(async(req,res)=>{
    await handler({req,res,pool,pathname:path,allowedOrigins:origins});
  },async base=>{
    assert.equal((await fetch(base,{method,headers:{Origin:'null'}})).status,403);
  });
  assert.equal(reads,0);
});

test('signed payment notifications remain usable without Origin; member payment writes require their narrower origin',async()=>{
  const config={environment:'stage',merchantId:'3002607',hashKey:'test-key',hashIv:'test-iv',returnUrl:'https://callback.example.test/api/payments/ecpay/notify',appOrigin:origin};
  const store=new PaymentMemoryStore();
  const order=await createOrder(store,config,'user',{productId:'test-product-001',quantity:1},randomUUID());
  const form=await createPayment(store,config,'user',order.id);
  let authenticated=0;
  const handler=createPaymentHandler({store,config,authenticate:async()=>{authenticated++;return {id:'user'};}});
  await serve(async(req,res)=>{
    const url=new URL(req.url,'http://local');
    if(protectMutationOrigin(req,res,url.pathname,createAllowedOrigins([origin,'https://other.example.test'])))return;
    if(!await handler(req,res,url)){res.writeHead(404);res.end();}
  },async base=>{
    for(const value of [undefined,'null','https://other.example.test']) {
      const response=await fetch(base+'/api/orders',{method:'POST',headers:value?{Origin:value}:{}});
      assert.equal(response.status,403);
      assert.deepEqual(await response.json(),{code:'CSRF_ORIGIN_DENIED'});
    }
    assert.equal(authenticated,0);
    const params={MerchantID:'3002607',MerchantTradeNo:form.fields.MerchantTradeNo,TradeNo:'2412311225437371',TradeAmt:'100',RtnCode:'1',RtnMsg:'OK',SimulatePaid:'0',PaymentType:'Credit_CreditCard'};
    const signed={...params,CheckMacValue:generateCheckMacValue(params,config)};
    const response=await fetch(base+'/api/payments/ecpay/notify',{method:'POST',body:new URLSearchParams(signed)});
    assert.equal(response.status,200);assert.equal(await response.text(),'1|OK');
    assert.equal((await store.orderById(order.id)).status,'payment_confirming');
    const invalid=await fetch(base+'/api/payments/ecpay/notify',{method:'POST',body:new URLSearchParams({...signed,TradeAmt:'1'})});
    assert.notEqual(invalid.status,200);assert.equal(await invalid.text(),'0|Error');
  });
});
