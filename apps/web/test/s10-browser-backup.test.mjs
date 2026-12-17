import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createContext,runInContext} from 'node:vm';
import {webcrypto,createHash} from 'node:crypto';
const script=readFileSync(new URL('../../../scripts/migration/s10-browser-backup.js',import.meta.url),'utf8');
const account='00000000-0000-4000-8000-000000000002',other='00000000-0000-4000-8000-000000000003';
function fixture(entries){const raw=new Map(Object.entries(entries)),calls=[];const context=createContext({crypto:webcrypto,TextEncoder,location:{origin:'http://localhost:5173'},localStorage:{get length(){return raw.size;},key:i=>[...raw.keys()][i]??null,getItem:k=>raw.get(k)??null,setItem:()=>assert.fail('write'),removeItem:()=>assert.fail('delete'),clear:()=>assert.fail('clear')},indexedDB:{databases:async()=>[],open:()=>assert.fail('must not create database')},calls});runInContext(script,context);return {api:context.OVERDRIVE_S10_BACKUP,raw};}
test('S10 browser export scope/confirmation: no other account, credentials or protected preferences; no creation of missing DB',async()=>{
 const {api,raw}=fixture({[`overdrive:boards:account:${account}`]:'[1]',[`overdrive:boards:account:${other}`]:'[2]','overdrive:workflow:old':'{"raw":true}','overdrive:registered-account-id':'private','overdrive:favorite:old':'1','overdrive:theme':'dark'});const before=[...raw];await assert.rejects(api.capture({accountId:account}),/confirmation/);
 const inspection=await api.inspect(account);
 assert.ok(!JSON.stringify(inspection).includes(other));
 await assert.rejects(api.capture({accountId:'-'.repeat(36),confirmPrivateBackup:true}),/reviewed account UUID/);
 const output=await api.capture({accountId:account,includeUnscoped:true,includeLegacyDocuments:true,confirmPrivateBackup:true});const data=JSON.parse(output.payloadJson);assert.deepEqual(data.localStorage.map(x=>x.key),[`overdrive:boards:account:${account}`,'overdrive:workflow:old']);assert.equal(data.indexedDB.present,false);assert.equal(createHash('sha256').update(output.payloadJson).digest('hex'),output.sha256);assert.deepEqual([...raw],before);
});
test('S10 browser export without explicit unscoped selection does not copy unbound documents or other account',async()=>{
 const {api}=fixture({[`overdrive:team-preview:account:${account}`]:'{"teams":[],"projects":[]}','overdrive:team-preview':'unknown','overdrive:http-request:old:n':'private configuration',[`overdrive:boards:account:${other}`]:'other'});
 const result=JSON.parse((await api.capture({accountId:account,confirmPrivateBackup:true})).payloadJson);assert.equal(result.localStorage.length,1);assert.equal(result.localStorage[0].scope,'selected-scope');assert.equal(result.indexedDB.present,null);
});
