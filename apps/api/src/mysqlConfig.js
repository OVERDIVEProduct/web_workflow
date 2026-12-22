import { readFileSync } from 'node:fs';

function booleanOption(env, name, fallback) {
  const value = env[name];
  if (value === undefined || value === '') return fallback;
  if (value === 'true') return true;
  if (value === 'false') return false;
  throw new Error(`${name} must be true or false`);
}

function integerOption(env, name, fallback, maximum) {
  const value = env[name];
  if (value === undefined || value === '') return fallback;
  if (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > maximum) {
    throw new Error(`${name} must be an integer from 1 to ${maximum}`);
  }
  return Number(value);
}

export function createMysqlPoolOptions(env = process.env) {
  const host = env.MYSQL_HOST ?? '127.0.0.1';
  const sslEnabled = booleanOption(env, 'MYSQL_SSL', Boolean(env.MYSQL_SSL_CA_FILE));
  const serverPublicKey = env.MYSQL_SERVER_PUBLIC_KEY_FILE
    ? readFileSync(env.MYSQL_SERVER_PUBLIC_KEY_FILE, 'utf8')
    : undefined;
  const localDevelopment = env.NODE_ENV !== 'production'
    && ['127.0.0.1', '::1', 'localhost'].includes(host.toLowerCase());

  return {
    host,
    port: Number(env.MYSQL_PORT ?? 3306),
    database: env.MYSQL_DATABASE ?? 'overdrive',
    user: env.MYSQL_USER ?? 'overdrive_app',
    password: env.MYSQL_PASSWORD_FILE
      ? readFileSync(env.MYSQL_PASSWORD_FILE, 'utf8').replace(/\r?\n$/, '')
      : (env.MYSQL_PASSWORD ?? ''),
    // mysql2 requires an explicit opt-in for RSA key retrieval without TLS.
    // Default to allowing it only for loopback development connections.
    allowPublicKeyRetrieval: booleanOption(env, 'MYSQL_ALLOW_PUBLIC_KEY_RETRIEVAL',
      localDevelopment && !sslEnabled && !serverPublicKey),
    serverPublicKey,
    ssl: sslEnabled ? {
      rejectUnauthorized: true,
      ...(env.MYSQL_SSL_CA_FILE ? { ca: readFileSync(env.MYSQL_SSL_CA_FILE, 'utf8') } : {}),
    } : undefined,
    waitForConnections: true,
    connectionLimit: integerOption(env, 'MYSQL_POOL_LIMIT', 5, 50),
    // mysql2 interprets zero as an unlimited queue.
    queueLimit: integerOption(env, 'MYSQL_POOL_QUEUE_LIMIT', 25, 500),
    charset: 'utf8mb4',
  };
}
