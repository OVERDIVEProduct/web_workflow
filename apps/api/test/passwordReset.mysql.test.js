import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import http from 'node:http';
import mysql from 'mysql2/promise';
import { schemaContract, assertSchemaVersion, schemaChecksum } from '../src/schemaContract.js';
import { createAccountSession } from '../src/accountSessions.js';
import { requestPasswordReset, resetAccountPassword } from '../src/registerAccount.js';
import { readPasswordResetConfig, deliverPasswordReset } from '../src/security/passwordReset.js';
import { createPasswordResetRequestHandler } from '../src/security/passwordResetHttp.js';
import { tools84, withTemporaryMysql } from '../../../scripts/database/local-backup.mjs';
import { localSteps, verifyMigrationManifest } from '../../../scripts/database/migration-manifest.mjs';
import { statementsFor } from '../../../scripts/database/local-upgrade.mjs';
const skip = process.env.npm_lifecycle_event !== 'test:password-reset:mysql' && process.env.S14_LOCAL_MIGRATION_TEST !== '1';
const config = readPasswordResetConfig({PASSWORD_RESET_RATE_SECRET: 'isolated-test-only-secret-32-bytes-long'});

test('password reset protection uses only an isolated MySQL instance', {skip}, async t => {
  await withTemporaryMysql(tools84(), async ({db, options}) => {
    assert.notEqual(options.port,3306);
    // Match the runtime pool's server-session timezone when creating legacy DATETIME values.
    await db.query("SET time_zone='SYSTEM'");
    // Password reset columns were introduced in 016. A new last revision
    // must not change the legacy token and interrupted upgrade fixtures.
    const steps=localSteps(verifyMigrationManifest());
    const step=steps.find(item=>item.revision==='016');
    assert.ok(step, 'missing password reset migration 016');
    for (const table of step.before.tables) await db.query(table.ddl);
    await db.execute('INSERT INTO schema_migrations(version,checksum,applied_at) VALUES (?,UNHEX(?),CURRENT_TIMESTAMP(3))',[step.before.version,step.from]);
    const account=async()=>{
      const id=randomUUID(),email=id+'@example.test';
      await db.execute('INSERT INTO user_accounts(id,email,display_name) VALUES(?,?,?)',[id,email,'Reset test']);
      return {id,email};
    };
    const owner=await account();
    const legacyToken='legacy'.repeat(7);
    await db.execute('INSERT INTO account_password_resets(id,user_account_id,token_hash,expires_at) VALUES(?,?,?,DATE_ADD(NOW(),INTERVAL 15 MINUTE))',[randomUUID(),owner.id,createHash('sha256').update(legacyToken).digest()]);
    for (const sql of statementsFor(step)) await db.query(sql);
    for (const sql of statementsFor(step)) await db.query(sql);
    for (const later of steps.slice(steps.indexOf(step)+1)) {
      for (const sql of statementsFor(later)) await db.query(sql);
    }
    await assertSchemaVersion(db);
    const [[legacy]]=await db.query('SELECT delivery_status,consumed_at FROM account_password_resets');
    assert.equal(legacy.delivery_status,null); assert.equal(legacy.consumed_at,null);
    const pool=mysql.createPool({...options,connectionLimit:12});
    const anotherPool=mysql.createPool({...options,connectionLimit:4});
    const request=(email,ip='192.0.2.1',policy=config,target=pool)=>requestPasswordReset(target,{email},{ip,config:policy});
    const clear=async()=>{await db.query('DELETE FROM account_password_reset_quotas');};
    const age=async()=>{
      await db.query('UPDATE account_password_reset_quotas SET next_send_at=0');
      await db.query('UPDATE account_password_resets SET created_at=DATE_SUB(NOW(),INTERVAL 61 SECOND)');
    };
    try {
      await t.test('upgrade preserves old links and enforces their cooldown',async()=>{
        const result=await request(owner.email);
        assert.equal(result.status,202); assert.equal(result.delivery,undefined);
        await createAccountSession(pool,owner.id);
        assert.equal((await resetAccountPassword(pool,{token:legacyToken,newPassword:'NewPassword1'})).status,200);
        const [[sessions]]=await db.execute('SELECT COUNT(*) AS n FROM account_sessions WHERE user_account_id=?',[owner.id]);
        assert.equal(sessions.n,0);
      });
      await t.test('parallel requests across instances send only once and preserve links',async()=>{
        await clear(); const user=await account();
        const results=await Promise.all(Array.from({length:8},(_,i)=>request(i%2?user.email.toUpperCase():user.email,'192.0.2.1',config,i%2?pool:anotherPool)));
        assert.equal(results.filter(r=>r.delivery).length,1);
        assert.ok(results.every(r=>r.status===202));
        const first=results.find(r=>r.delivery).delivery;
        await age();
        const second=(await request(user.email)).delivery;
        assert.ok(second); assert.notEqual(first.id,second.id);
        const [[count]]=await db.execute('SELECT COUNT(*) AS n FROM account_password_resets WHERE user_account_id=? AND consumed_at IS NULL',[user.id]);
        assert.equal(count.n,2);
        await deliverPasswordReset(pool,second,async()=>{throw Object.assign(new Error('rejected before DATA'),{definitelyNotSent:true});});
        const [rows]=await db.execute('SELECT id,consumed_at,delivery_status FROM account_password_resets WHERE user_account_id=?',[user.id]);
        assert.equal(rows.find(r=>r.id===first.id).consumed_at,null);
        assert.ok(rows.find(r=>r.id===second.id).consumed_at);
        await deliverPasswordReset(pool,first,async()=>{throw new Error('SMTP timeout');});
        assert.equal((await resetAccountPassword(pool,{token:first.token,newPassword:'NewPassword1'})).status,200);
        assert.equal((await resetAccountPassword(pool,{token:first.token,newPassword:'NewPassword1'})).status,400);
      });
      await t.test('account and IP quotas, mail failures and unknown accounts',async()=>{
        await clear(); const user=await account();
        const policy={...config,emailRequests:6,ipRequests:20,emailMails:2,ipMails:2};
        const first=await request(user.email,'192.0.2.2',policy); assert.ok(first.delivery);
        await age();
        const second=await request(user.email,'192.0.2.3',policy); assert.ok(second.delivery);
        await age();
        assert.equal((await request(user.email,'192.0.2.4',policy)).delivery,undefined);
        const absent=await request('absent@example.test','192.0.2.5',policy);
        assert.deepEqual(absent.body,first.body);
        for(let i=0;i<7;i++) assert.equal((await request('absent@example.test','192.0.2.5',policy)).status,202);
        const [emailQuotas]=await db.query("SELECT request_count FROM account_password_reset_quotas WHERE scope='email'");
        assert.ok(emailQuotas.some(row=>row.request_count===policy.emailRequests));
        await clear();
        const tight={...config,ipRequests:2,ipMails:1};
        const a=await account(),b=await account();
        assert.ok((await request(a.email,'192.0.2.6',tight)).delivery);
        assert.equal((await request(b.email,'192.0.2.6',tight)).delivery,undefined);
        const limited=await request('missing@example.test','192.0.2.6',tight);
        assert.equal(limited.status,429); assert.ok(limited.body.retryAfter>0);
        assert.equal((await request(a.email,'192.0.2.6',tight)).status,429);
      });
      await t.test('completion races and late SMTP updates never revive revoked tokens',async()=>{
        await clear(); const user=await account();
        const first=(await request(user.email)).delivery;
        await age(); const second=(await request(user.email)).delivery;
        let release,entered;
        const gate=new Promise(resolve=>{release=resolve;});
        const started=new Promise(resolve=>{entered=resolve;});
        const sending=deliverPasswordReset(pool,second,async()=>{entered();await gate;});
        await started;
        const results=await Promise.all([resetAccountPassword(pool,{token:first.token,newPassword:'NewPassword1'}),resetAccountPassword(anotherPool,{token:second.token,newPassword:'NewPassword2'})]);
        assert.deepEqual(results.map(r=>r.status).sort(),[200,400]);
        release();await sending;
        assert.equal((await resetAccountPassword(pool,{token:second.token,newPassword:'NewPassword2'})).status,400);
      });
      await t.test('a reset racing a new reservation remains consistent',async()=>{
        await clear();const user=await account();
        const first=(await request(user.email)).delivery;
        await age();
        const [completion,reservation]=await Promise.all([
          resetAccountPassword(pool,{token:first.token,newPassword:'NewPassword1'}),request(user.email,'192.0.2.1',config,anotherPool),
        ]);
        assert.equal(completion.status,200);assert.equal(reservation.status,202);
        assert.equal((await resetAccountPassword(pool,{token:first.token,newPassword:'NewPassword1'})).status,400);
        const [active]=await db.execute('SELECT id FROM account_password_resets WHERE user_account_id=? AND consumed_at IS NULL',[user.id]);
        assert.ok(active.length<=1);
        if(active.length) assert.equal(active[0].id,reservation.delivery.id);
      });
      await t.test('stale delivery recovery, expired quota cleanup and capacity fail closed',async()=>{
        await clear(); const user=await account();
        const first=(await request(user.email)).delivery;
        await db.execute("UPDATE account_password_resets SET delivery_updated_at=DATE_SUB(NOW(),INTERVAL 3 MINUTE) WHERE id=?",[first.id]);
        await request('absent@example.test');
        const [[state]]=await db.execute('SELECT delivery_status,consumed_at FROM account_password_resets WHERE id=?',[first.id]);
        assert.equal(state.delivery_status,'unknown');assert.equal(state.consumed_at,null);
        await clear();
        assert.equal((await request('missing@example.test','192.0.2.8',{...config,maxEntries:1})).status,202);
        assert.equal((await request('missing@example.test','192.0.2.9',{...config,maxEntries:1})).status,429);
        await db.query('UPDATE account_password_reset_quotas SET request_until=0,mail_until=0,next_send_at=0,expires_at=0');
        assert.equal((await request('missing@example.test','192.0.2.9',{...config,maxEntries:1})).status,202);
      });
      await t.test('failure before commit rolls back token creation and quota reservation together',async()=>{
        await clear();const user=await account();
        const failedPool={getConnection:async()=>{
          const connection=await pool.getConnection();
          return {
            query:connection.query.bind(connection),beginTransaction:connection.beginTransaction.bind(connection),
            commit:connection.commit.bind(connection),rollback:connection.rollback.bind(connection),
            release:connection.release.bind(connection),destroy:connection.destroy.bind(connection),
            execute:async(sql,params)=>{
              const result=await connection.execute(sql,params);
              if(sql.startsWith('INSERT INTO account_password_resets ')) throw new Error('simulated interruption');
              return result;
            },
          };
        }};
        await assert.rejects(request(user.email,'192.0.2.1',config,failedPool),/simulated interruption/);
        const [[tokens]]=await db.execute('SELECT COUNT(*) AS n FROM account_password_resets WHERE user_account_id=?',[user.id]);
        assert.equal(tokens.n,0);
        const [[quotas]]=await db.query('SELECT COUNT(*) AS n FROM account_password_reset_quotas');
        assert.equal(quotas.n,0);
        assert.ok((await request(user.email)).delivery);
      });
      await t.test('HTTP responses are identical and do not wait for SMTP',async()=>{
        await clear(); const user=await account();
        let release;
        const gate=new Promise(resolve=>{release=resolve;});
        const handler=createPasswordResetRequestHandler({pool,config,resolveIp:async()=> '192.0.2.10',configured:()=>true,
          readJson:async req=>{let body='';for await (const part of req) body+=part;return JSON.parse(body);},
          sendJson:(res,status,body)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(body));},send:async()=>gate});
        const server=http.createServer(handler); await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
        try {
          const url=`http://127.0.0.1:${server.address().port}`;
          const post=email=>fetch(url,{method:'POST',body:JSON.stringify({email}),signal:AbortSignal.timeout(3000)});
          const known=await post(user.email),unknown=await post('missing@example.test'),cooldown=await post(user.email);
          assert.equal(known.status,202);assert.equal(unknown.status,202);assert.equal(cooldown.status,202);
          assert.deepEqual(await known.json(),await unknown.json());assert.deepEqual(await cooldown.json(),{ok:true});
        } finally {release();await new Promise(resolve=>server.close(resolve));}
      });
      await t.test('interrupted 016 is rejected without changing old data or its ledger',async()=>{
        // Use a separate isolated schema on this test-owned server, never an existing DB.
        await db.query('CREATE DATABASE interrupted_reset CHARACTER SET utf8mb4 COLLATE utf8mb4_bin');
        await db.query('USE interrupted_reset');
        try {
          for(const table of step.before.tables) await db.query(table.ddl);
          await db.query('INSERT INTO schema_migrations(version,checksum,applied_at) VALUES(?,UNHEX(?),CURRENT_TIMESTAMP(3))',[step.before.version,step.from]);
          await db.query('ALTER TABLE account_password_resets ADD COLUMN delivery_status VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NULL');
          const statements=statementsFor(step);
          await db.query(statements[0]);await db.query(statements[1]);
          await assert.rejects(db.query(statements[2]),/source mismatch/);
          const [[ledger]]=await db.query('SELECT HEX(checksum) AS checksum FROM schema_migrations');
          assert.equal(ledger.checksum.toLowerCase(),step.from);
          await db.query(statements[3]);
        } finally {await db.query('USE overdrive');}
      });
      await t.test('fresh schema matches the same target contract',async()=>{
        await db.query('CREATE DATABASE fresh_reset CHARACTER SET utf8mb4 COLLATE utf8mb4_bin');
        await db.query('USE fresh_reset');
        try {
          for(const table of schemaContract.tables) await db.query(table.ddl);
          await db.query('INSERT INTO schema_migrations(version,checksum,applied_at) VALUES(?,UNHEX(?),CURRENT_TIMESTAMP(3))',[schemaContract.version,schemaChecksum]);
          await assertSchemaVersion(db);
        } finally {await db.query('USE overdrive');}
      });
    } finally {await pool.end();await anotherPool.end();}
  });
});
