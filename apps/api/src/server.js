import http from 'node:http';
import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import mysql from 'mysql2/promise';
import { registerAccount, verifyAccount } from './registerAccount.js';

const port = Number(process.env.PORT ?? 8787);
const host = process.env.API_BIND_HOST ?? '127.0.0.1';
const corsOrigin = process.env.API_CORS_ORIGIN ?? '*';
const passwordFile = process.env.MYSQL_PASSWORD_FILE;
const pool = mysql.createPool({
  host: process.env.MYSQL_HOST ?? '127.0.0.1',
  port: Number(process.env.MYSQL_PORT ?? 3306),
  database: process.env.MYSQL_DATABASE ?? 'overdrive',
  user: process.env.MYSQL_USER ?? 'overdrive_app',
  password: passwordFile ? readFileSync(passwordFile, 'utf8').replace(/\r?\n$/, '') : (process.env.MYSQL_PASSWORD ?? ''),
  waitForConnections: true,
  connectionLimit: 5,
  charset: 'utf8mb4',
});

function sendJson(res, status, body) {
  res.writeHead(status, {
    'Access-Control-Allow-Origin': corsOrigin,
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(body));
}

async function readJson(req, limit = 2_000_000) {
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > limit) throw new Error('Request body is too large');
  }
  return JSON.parse(body || '{}');
}

function parseGraph(value) {
  if (typeof value === 'string') return JSON.parse(value);
  return value;
}

function isGraph(value) {
  return value && Array.isArray(value.nodes) && Array.isArray(value.edges);
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') return sendJson(res, 204, {});

  const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);

  try {
    if (req.method === 'GET' && url.pathname === '/healthz') {
      await pool.query('SELECT 1');
      return sendJson(res, 200, { ok: true, database: 'up' });
    }

    if (req.method === 'POST' && ['/api/register', '/api/account/verify'].includes(url.pathname)) {
      let body;
      try {
        body = await readJson(req, 4096);
      } catch {
        return sendJson(res, 400, { error: '註冊資料格式無效或超過大小上限。' });
      }
      const action = url.pathname === '/api/register' ? registerAccount : verifyAccount;
      const result = await action(pool, body);
      return sendJson(res, result.status, result.body);
    }

    const memberMatch = url.pathname.match(/^\/api\/members\/([^/]+)$/);
    if (memberMatch) {
      const id = decodeURIComponent(memberMatch[1]);
      if (req.method === 'GET') {
        const [rows] = await pool.execute(
          'SELECT id, display_name, created_at, updated_at FROM members WHERE id = ?',
          [id],
        );
        if (rows.length === 0) return sendJson(res, 404, { error: 'Member not found' });
        const row = rows[0];
        return sendJson(res, 200, {
          id: row.id,
          displayName: row.display_name,
          createdAt: row.created_at,
          updatedAt: row.updated_at,
        });
      }
      if (req.method === 'PUT') {
        const body = await readJson(req);
        const displayName = typeof body.displayName === 'string' ? body.displayName.trim() : '';
        if (!displayName || displayName.length > 40) {
          return sendJson(res, 400, { error: 'displayName is required and must be 1-40 characters' });
        }
        await pool.execute(
          `INSERT INTO members (id, display_name)
           VALUES (?, ?)
           ON DUPLICATE KEY UPDATE display_name = VALUES(display_name), updated_at = CURRENT_TIMESTAMP`,
          [id, displayName],
        );
        return sendJson(res, 200, { ok: true, id, displayName });
      }
      return sendJson(res, 405, { error: 'Method not allowed' });
    }

    const match = url.pathname.match(/^\/api\/workflows\/([^/]+)$/);
    if (!match) return sendJson(res, 404, { error: 'Not found' });
    const id = decodeURIComponent(match[1]);

    if (req.method === 'GET') {
      const [rows] = await pool.execute(
        'SELECT id, name, graph_json, created_at, updated_at FROM workflows WHERE id = ?',
        [id],
      );
      if (rows.length === 0) return sendJson(res, 404, { error: 'Workflow not found' });
      const row = rows[0];
      return sendJson(res, 200, {
        id: row.id,
        name: row.name,
        graph: parseGraph(row.graph_json),
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      });
    }

    if (req.method === 'PUT') {
      const body = await readJson(req);
      if (!isGraph(body.graph)) return sendJson(res, 400, { error: 'graph.nodes and graph.edges are required' });
      const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim() : '未命名工作流程';
      await pool.execute(
        `INSERT INTO workflows (id, name, graph_json)
         VALUES (?, ?, ?)
         ON DUPLICATE KEY UPDATE name = VALUES(name), graph_json = VALUES(graph_json), updated_at = CURRENT_TIMESTAMP`,
        [id, name, JSON.stringify(body.graph)],
      );
      return sendJson(res, 200, { ok: true, id, name });
    }

    return sendJson(res, 405, { error: 'Method not allowed' });
  } catch (error) {
    console.error('[api]', error);
    return sendJson(res, 500, { error: 'Internal server error' });
  }
});

server.listen(port, host, () => {
  console.log(`API listening at http://${host}:${port}`);
});

async function shutdown() {
  await pool.end();
  server.close(() => process.exit(0));
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
