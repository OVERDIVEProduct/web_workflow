// Opt-in only: new, isolated MySQL 8.4 instance and dedicated account.
// Retains synthetic rows/schema for inspection; never drops or edits real data.
import test from 'node:test';
import assert from 'node:assert/strict';
import {fork} from 'node:child_process';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import mysql from 'mysql2/promise';
import {schemaContract,schemaVersion,schemaChecksum,assertSchemaVersion} from '../src/schemaContract.js';
import {createMetadataJournal} from '../src/metadataJournal.js';
import {createMetadataFeed} from '../src/metadataFeed.js';
const enabled=process.env.S10_MYSQL_TEST==='1';
test('S10 real isolated MySQL 8.4: transaction order, rollback gap, independent feed, preflight', {skip:!enabled,timeout:60000},async()=>{
 const port=Number(process.env.S10_MYSQL_TEST_PORT),password=process.env.S10_MYSQL_TEST_PASSWORD;
 assert.ok(Number.isInteger(port)&&port>=33306&&port<=65535&&password,'Dedicated test port >=33306/password required');
 const options={host:'127.0.0.1',port,user:'overdrive_s10_test',password,allowPublicKeyRetrieval:true,supportBigNumbers:true,bigNumberStrings:true};
 const schema='overdrive_s10_event_test';const admin=await mysql.createConnection(options);let pool,a,b,feed,consumer,consumerExited;
 try{
   const [[v]]=await admin.query('SELECT VERSION() AS version');assert.match(v.version,/^8\.4\./);
   const [[existing]]=await admin.execute('SELECT COUNT(*) AS n FROM information_schema.SCHEMATA WHERE SCHEMA_NAME=?',[schema]);assert.equal(Number(existing.n),0,'Refusing existing schema; use fresh isolated instance');
   await admin.query('CREATE DATABASE `overdrive_s10_event_test` CHARACTER SET utf8mb4 COLLATE utf8mb4_bin');await admin.query('USE `overdrive_s10_event_test`');
   for(const t of schemaContract.tables)await admin.query(t.ddl);
   await admin.query('ALTER TABLE audit_logs AUTO_INCREMENT=9007199254740992');
   await admin.execute('INSERT INTO schema_migrations(version,checksum,applied_at) VALUES (?,UNHEX(?),CURRENT_TIMESTAMP(3))',[schemaVersion,schemaChecksum]);
   const owner=randomUUID(),team=randomUUID();await admin.execute('INSERT INTO user_accounts(id,email,display_name) VALUES (?,?,?)',[owner,owner+'@invalid.example','synthetic']);await admin.execute('INSERT INTO teams(id,name,owner_email,owner_user_id) VALUES (?,?,?,?)',[team,'synthetic',owner+'@invalid.example',owner]);
   pool=mysql.createPool({...options,database:schema,connectionLimit:5});a=await pool.getConnection();b=await pool.getConnection();const journal=createMetadataJournal(),seen=[];feed=createMetadataFeed(pool,{onBatch:async es=>seen.push(...es.map(e=>e.cursor.toString())),onError:error=>{throw error;}});await feed.tick();
   consumer=fork(new URL('./support/s10-metadata-consumer.mjs',import.meta.url),[],{
     env:{S10_MYSQL_TEST_PORT:String(port),S10_MYSQL_TEST_PASSWORD:password},
     stdio:['ignore','ignore','inherit','ipc'],
   });
   consumerExited=once(consumer,'exit');
   const tickConsumer=async()=>{
     const message=once(consumer,'message',{signal:AbortSignal.timeout(5000)});
     consumer.send('tick');
     const [result]=await message;
     assert.equal(result.error,undefined);
     return result;
   };
   assert.equal((await tickConsumer()).cursor,'0');
   const write=db=>journal.append(db,{actor:{id:owner},action:'team.updated',type:'team',id:team});
   await a.beginTransaction();await b.beginTransaction();await write(a);let bDone=false;
   const second=write(b).then(()=>{bDone=true;});second.catch(()=>{});
   await delay(100);assert.equal(bDone,false,'Second transaction must wait for sequencer');await feed.tick();assert.equal(seen.length,0);
   await a.commit();await second;await feed.tick();assert.equal(seen.length,1);await b.commit();await feed.tick();assert.equal(seen.length,2);assert.deepEqual(seen,['9007199254740992','9007199254740993']);
   await a.beginTransaction();await write(a);await a.rollback();await b.beginTransaction();await write(b);await b.commit();await feed.tick();assert.equal(seen.length,3);assert.ok(BigInt(seen[2])>BigInt(seen[1])+1n);
   const attempts=[];
   const deliveryErrors=[];
   const retried=createMetadataFeed(pool,{
     onBatch:async events=>{
       attempts.push(events.map(event=>event.id));
       if(attempts.length===1)throw Error('Synthetic delivery failure');
     },
     onError:error=>deliveryErrors.push(error.message),
   });
   try {
     await retried.tick();
     const cursorBefore=retried.cursor();
     await a.beginTransaction();await write(a);await a.commit();
     await retried.tick();
     assert.equal(retried.isReady(),false);
     assert.equal(retried.cursor(),cursorBefore);
     assert.deepEqual(deliveryErrors,['Synthetic delivery failure']);
     await retried.tick();
     assert.equal(retried.isReady(),true);
     assert.equal(attempts.length,2);
     assert.equal(attempts[0].length,1);
     assert.deepEqual(attempts[1],attempts[0]);
     await feed.tick();
     assert.equal(retried.cursor(),seen[3]);
   } finally {
     await retried.stop();
   }
   const restarted=createMetadataFeed(pool);await restarted.tick();assert.equal(restarted.cursor(),seen[3]);await restarted.stop();
   await assertSchemaVersion(admin);
   const [[counts]]=await admin.query('SELECT (SELECT COUNT(*) FROM audit_logs) AS audits, (SELECT COUNT(*) FROM event_outbox) AS outbox');
   assert.equal(Number(counts.audits),4);assert.equal(Number(counts.outbox),4);
   const [[orphans]]=await admin.query('SELECT COUNT(*) AS n FROM event_outbox e LEFT JOIN audit_logs a ON a.id=e.audit_id WHERE a.id IS NULL');
   assert.equal(Number(orphans.n),0);
   const independent=await tickConsumer();
   assert.deepEqual(independent.seen,seen);
   assert.equal(independent.cursor,seen[3]);
 }finally{if(consumer){if(consumer.connected)consumer.disconnect();await consumerExited;}if(a){await a.rollback().catch(()=>{});a.release();}if(b){await b.rollback().catch(()=>{});b.release();}if(feed)await feed.stop();if(pool)await pool.end();await admin.end();}
});
