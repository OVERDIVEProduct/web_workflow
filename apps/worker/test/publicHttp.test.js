import test from 'node:test';
import assert from 'node:assert/strict';
import { isPublicAddress, validatePublicUrl } from '../src/publicHttp.js';
import { runNodeStep } from '../src/engine.js';
test('public IP policy rejects private and special destinations', () => {
  for (const ip of ['127.0.0.1','10.0.0.1','172.16.0.1','192.168.1.1','169.254.169.254','100.64.0.1','::1','::ffff:127.0.0.1','fc00::1','fe80::1','2001:db8::1']) assert.equal(isPublicAddress(ip),false,ip);
  for (const ip of ['8.8.8.8','2606:4700::1111']) assert.equal(isPublicAddress(ip),true,ip);
  for (const url of ['http://localhost.','http://2130706433','https://[::1]','file:///etc/passwd','https://user:pass@example.com']) assert.throws(()=>validatePublicUrl(new URL(url)));
});
test('allowlisted public API and OPTIONS accepted with injected transport', async () => {
  const result = await runNodeStep({id:'h',type:'httpRequest',data:{config:{url:'https://httpbin.org/anything',method:'OPTIONS'}}},[{json:{}}],{fetchImpl:async (url,init)=>{assert.equal(url.hostname,'httpbin.org');assert.equal(init.method,'OPTIONS');return Response.json({ok:true});}});
  assert.equal(result.status,'success');
});
test('Filter retains discarded data for inspection', async()=>{
  const result = await runNodeStep({id:'f',type:'filter',data:{config:{field:'price',operator:'gt',value:5}}},[{json:{price:10}},{json:{price:2}}]);
  assert.equal(result.status,'success');assert.equal(result.outputItemsByPort.main.length,1);assert.equal(result.outputItemsByPort.discarded.length,1);
});
