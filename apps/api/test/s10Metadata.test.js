import test from 'node:test';
import assert from 'node:assert/strict';
import { createMetadataJournal } from '../src/metadataJournal.js';
import { createMetadataFeed } from '../src/metadataFeed.js';
import { schemaVersion } from '../src/schemaContract.js';
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
test('S10 board audience uses actual read eligibility plus valid inbox, preserves old revoked recipient',async()=>{
 let revoked=false;const audits=[],outbox=[],lookups=[];const acl={async authorizeBoard(_db,{userId,action}){assert.equal(action,'board:read');lookups.push(userId);return userId==='owner'||(userId==='allowed'&&!revoked);}};
 const db={async execute(sql,args){
   if(sql.startsWith('SELECT b.id'))return [[{id:'b',owner_user_id:null,created_by_user_id:'owner',team_id:'t',project_id:'p',deleted_at:null}]];
   if(sql.includes('FROM team_members'))return [[{user_id:'owner'},{user_id:'excluded'},{user_id:'allowed'}]];
   if(sql.includes('FROM teams'))return [[{user_id:'owner'}]];
   if(sql.includes('FROM project_members')||sql.includes('FROM projects'))return [[]];
   if(sql.startsWith('SELECT access_mode'))return [[{access_mode:'僅限指定成員'}]];
   if(sql.includes('FROM board_member_rules')||sql.includes('FROM board_members'))return [[]];
   if(sql.startsWith('SELECT i.invited_user_id')){assert.match(sql,/i\.expires_at>CURRENT_TIMESTAMP/);assert.match(sql,/i\.email_snapshot=LOWER/);return [[{user_id:'pending'}]];}
   if(sql.includes('FROM board_invitations'))return [[{invited_user_id:'expired'},{invited_user_id:'pending'}]];
   if(sql.startsWith('SELECT id,email'))return [args.map(id=>({id,email:'private-'+id+'@invalid.example'}))];
   if(sql.startsWith('INSERT INTO notifications')){assert.deepEqual(args.slice(0,3),['allowed','permission.removed','b']);return [{affectedRows:1}];}
   if(sql.startsWith('SELECT version'))return [[{version:schemaVersion}]];
   if(sql.startsWith('INSERT INTO audit_logs')){audits.push(JSON.parse(args[5]));return [{affectedRows:1}];}
   if(sql.startsWith('INSERT INTO event_outbox')){outbox.push(JSON.parse(args[0]));return [{affectedRows:1}];}
   throw Error(sql);
 }};
 const journal=createMetadataJournal({boardAcl:acl});const before=await journal.capture(db,'board','b');assert.deepEqual(before.audience,['allowed','owner','pending']);revoked=true;await journal.append(db,{actor:{id:'owner'},action:'board.rules.changed',type:'board',id:'b',before});assert.deepEqual(outbox[0],['allowed','owner','pending']);assert.ok(lookups.includes('excluded'));assert.doesNotMatch(JSON.stringify(audits),/private-.*@invalid/);assert.ok(!outbox[0].includes('expired'));
});
// Model the actual journal's transaction-tail row lock and a read-committed feed.
// This is not a substitute for InnoDB scheduling/lock tests.
test('S10 sequencer model: later transaction cannot allocate higher visible ID before earlier commit; rollback gaps allowed',async()=>{
 const journal=createMetadataJournal();let sequence=0,lockOwner=null,waiters=[],committed=[];
 function transaction(name){let staged;const db={async execute(sql,args){
   if(sql.startsWith('SELECT id,owner_user_id'))return [[{id:name,owner_user_id:name,privacy:'Private'}]];
   if(sql.startsWith('SELECT version')){if(lockOwner){const gate=deferred();waiters.push(gate);await gate.promise;}assert.equal(lockOwner,null);lockOwner=name;return [[{version:schemaVersion}]];}
   if(sql.startsWith('INSERT INTO audit_logs')){assert.equal(lockOwner,name);staged={event_cursor:String(++sequence),event_id:args[4]};return [{affectedRows:1}];}
   if(sql.startsWith('INSERT INTO event_outbox')){staged.recipient_ids=args[0];return [{affectedRows:1}];}
   if(sql.startsWith('SELECT'))return [[]];throw Error(sql);
 }};const finish=commit=>{assert.equal(lockOwner,name);if(commit)committed.push(staged);lockOwner=null;waiters.shift()?.resolve();};return {db,commit:()=>finish(true),rollback:()=>finish(false)};}
 const pool={async query(){return [[{event_cursor:committed.at(-1)?.event_cursor??'0'}]];},async execute(_sql,[cursor]){return [committed.filter(r=>BigInt(r.event_cursor)>BigInt(cursor))];}};const seen=[];const feed=createMetadataFeed(pool,{onBatch:async rows=>seen.push(...rows.map(r=>r.cursor.toString()))});await feed.tick();
 const write=(tx,name)=>journal.append(tx.db,{actor:{id:name},type:'team',id:name,action:'team.updated'});
 const a=transaction('a'),b=transaction('b');await write(a,'a');let bDone=false;const later=write(b,'b').then(()=>{bDone=true;});await new Promise(r=>setImmediate(r));assert.equal(bDone,false);await feed.tick();assert.deepEqual(seen,[]);a.commit();await later;await feed.tick();assert.deepEqual(seen,['1']);b.commit();await feed.tick();assert.deepEqual(seen,['1','2']);
 const c=transaction('c');await write(c,'c');c.rollback();const d=transaction('d');await write(d,'d');d.commit();await feed.tick();assert.deepEqual(seen,['1','2','4']);await feed.stop();const restarted=createMetadataFeed(pool,{onBatch:async()=>assert.fail('historical replay not required')});await restarted.tick();assert.equal(restarted.cursor(),'4');await restarted.stop();
});
