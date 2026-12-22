import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import mysql from 'mysql2/promise';
import { onboarding } from '../src/onboarding.js';
import { registerAccount } from '../src/registerAccount.js';
import { MysqlBoardRepository } from '../src/boardModules/mysqlBoardRepository.js';
import { assertSchemaVersion } from '../src/schemaContract.js';

const env = process.env;
const port = Number(env.MYSQL_TEST_PORT);
const enabled = env.S14_MYSQL_TEST === '1' && env.MYSQL_TEST_HOST === '127.0.0.1'
  && port > 1024 && port !== 3306 && env.MYSQL_TEST_DATABASE === 'overdrive';

test('onboarding uses registered accounts, committed creations and monotonic transitions', {skip: !enabled}, async () => {
  const db = await mysql.createConnection({ host: '127.0.0.1', port, database: 'overdrive',
    user: env.MYSQL_TEST_USER, password: env.MYSQL_TEST_PASSWORD });
  try {
    await assertSchemaVersion(db);
    await db.beginTransaction();
    const legacy = randomUUID();
    await db.execute('INSERT INTO user_accounts(id,email,display_name) VALUES (?,?,?)', [legacy, legacy+'@example.test','Legacy']);
    assert.equal((await onboarding(db, legacy, 'home')).stage, null);
    const {body} = await registerAccount(db, {email:randomUUID()+'@example.test',displayName:'Tour',password:'TestPass105'});
    const move = async action => (await onboarding(db, body.id, action)).stage;
    assert.equal(await move('read'), 'home');
    assert.equal(await move('editor'), 'home');
    assert.equal(await onboarding(db, body.id, 'done'), null);
    const repo = new MysqlBoardRepository(db);
    await db.query('SAVEPOINT initial');
    assert.equal(await move('skip_home'), 'home_skip_wait');
    await repo.createBoard(db, {createdByUserId:body.id, projectId:null, name:'Test'});
    assert.equal(await move('read'), 'skip_editor');
    assert.equal(await move('skip_editor'), 'home_skip_no');
    assert.equal(await move('editor'), 'home_skip_no');
    await db.query('ROLLBACK TO SAVEPOINT initial');
    assert.equal(await move('home'), 'create');
    assert.equal(await move('create'), 'waiting');
    await repo.createBoard(db, {createdByUserId:body.id, projectId:null, name:'Test'});
    assert.equal(await move('read'), 'editor');
    assert.equal(await move('skip_editor'), 'editor_skipped');
    assert.equal(await move('read'), 'editor_skipped');
    assert.equal((await onboarding(db, legacy, 'read')).stage, null);
    await db.execute("UPDATE user_accounts SET onboarding_stage='skipped' WHERE id=?", [body.id]);
    assert.equal(await move('skip_home'), 'skipped');
    assert.equal(await move('read'), 'skipped');
    await db.execute("UPDATE user_accounts SET onboarding_stage='done' WHERE id=?", [body.id]);
    assert.equal(await move('skip_editor'), 'done');
  } finally {
    await db.rollback();
    await db.end();
  }
});
