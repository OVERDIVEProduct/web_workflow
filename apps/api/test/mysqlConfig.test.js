import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, privateDecrypt, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import mysql from 'mysql2';
import { createMysqlPoolOptions } from '../src/mysqlConfig.js';

const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' });
const password = 'local-test-password';

test('pool keeps five connections by default and rejects unlimited queues', () => {
  assert.equal(createMysqlPoolOptions({}).connectionLimit, 5);
  assert.equal(createMysqlPoolOptions({}).queueLimit, 25);
  assert.equal(createMysqlPoolOptions({ MYSQL_POOL_LIMIT: '2', MYSQL_POOL_QUEUE_LIMIT: '3' }).queueLimit, 3);
  assert.throws(() => createMysqlPoolOptions({ MYSQL_POOL_QUEUE_LIMIT: '0' }), /MYSQL_POOL_QUEUE_LIMIT/);
});

function fullAuthentication(env) {
  const config = createMysqlPoolOptions({ MYSQL_PASSWORD: password, ...env });
  const authenticate = mysql.authPlugins.caching_sha2_password()({ connection: { config } });
  const scramble = randomBytes(20);
  authenticate(scramble);
  return { config, authenticate, scramble };
}

function assertEncryptedPassword(encrypted, scramble) {
  const decrypted = privateDecrypt(privateKey, encrypted);
  for (let i = 0; i < decrypted.length; i += 1) decrypted[i] ^= scramble[i % scramble.length];
  assert.equal(decrypted.toString('utf8'), `${password}\0`);
}

function fixtureFile(t, content) {
  const directory = mkdtempSync(join(tmpdir(), 'overdrive-mysql-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, 'fixture');
  writeFileSync(path, content);
  return path;
}

test('local development completes RSA full authentication with mysql2', () => {
  for (const host of [undefined, '127.0.0.1', 'localhost', '::1']) {
    const { authenticate, scramble } = fullAuthentication({ MYSQL_HOST: host });
    assert.deepEqual(authenticate(Buffer.from([4])), Buffer.from([2]));
    assertEncryptedPassword(authenticate(Buffer.from(publicKeyPem)), scramble);
  }
});

test('remote hosts and production loopback still reject unauthenticated key retrieval', () => {
  for (const env of [
    { MYSQL_HOST: 'db.example.com' },
    { MYSQL_HOST: '192.168.1.10' },
    { MYSQL_HOST: '127.0.0.1.example.com' },
    { MYSQL_HOST: 'mysql' },
    { NODE_ENV: 'production' },
    { MYSQL_ALLOW_PUBLIC_KEY_RETRIEVAL: 'false' },
  ]) {
    const { authenticate } = fullAuthentication(env);
    assert.throws(() => authenticate(Buffer.from([4])), { code: 'PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED' });
  }
});

test('a trusted private network can explicitly opt into RSA key retrieval', () => {
  const { authenticate, scramble } = fullAuthentication({
    MYSQL_HOST: 'mysql', NODE_ENV: 'production', MYSQL_ALLOW_PUBLIC_KEY_RETRIEVAL: 'true',
  });
  assert.deepEqual(authenticate(Buffer.from([4])), Buffer.from([2]));
  assertEncryptedPassword(authenticate(Buffer.from(publicKeyPem)), scramble);
});

test('a pinned public key authenticates remotely without requesting a server key', (t) => {
  const { authenticate, scramble, config } = fullAuthentication({
    MYSQL_HOST: 'db.example.com', MYSQL_SERVER_PUBLIC_KEY_FILE: fixtureFile(t, publicKeyPem),
  });
  assert.equal(config.allowPublicKeyRetrieval, false);
  assertEncryptedPassword(authenticate(Buffer.from([4])), scramble);
});

test('TLS and custom CAs keep certificate verification enabled and key retrieval disabled', (t) => {
  const ca = 'test CA contents';
  for (const env of [{ MYSQL_SSL: 'true' }, { MYSQL_SSL_CA_FILE: fixtureFile(t, ca) }]) {
    const config = createMysqlPoolOptions(env);
    const pool = mysql.createPool(config);
    try {
      assert.equal(pool.config.connectionConfig.ssl.rejectUnauthorized, true);
      assert.equal(pool.config.connectionConfig.allowPublicKeyRetrieval, false);
      if (env.MYSQL_SSL_CA_FILE) assert.equal(config.ssl.ca, ca);
    } finally {
      pool.end();
    }
  }
});

test('invalid authentication flags fail clearly instead of silently changing security', () => {
  for (const name of ['MYSQL_SSL', 'MYSQL_ALLOW_PUBLIC_KEY_RETRIEVAL']) {
    assert.throws(() => createMysqlPoolOptions({ [name]: 'tru' }), { message: `${name} must be true or false` });
  }
});

test('password files retain priority and trim only the final newline', (t) => {
  const config = createMysqlPoolOptions({
    MYSQL_PASSWORD: 'ignored', MYSQL_PASSWORD_FILE: fixtureFile(t, ' password with spaces \r\n'),
  });
  assert.equal(config.password, ' password with spaces ');
});
