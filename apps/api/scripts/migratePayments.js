import { readFile } from 'node:fs/promises';
import mysql from 'mysql2/promise';
import { createMysqlPoolOptions } from '../src/mysqlConfig.js';

const connection = await mysql.createConnection(createMysqlPoolOptions());
try {
  const sql = await readFile(new URL('../../../mysql/建立金流訂單資料表.sql', import.meta.url), 'utf8');
  for (const statement of sql.split(';').filter(part => part.trim())) await connection.query(statement);
  console.log('金流資料表已建立；既有資料未刪除。');
} finally { await connection.end(); }
