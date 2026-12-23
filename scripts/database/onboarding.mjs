// Compatibility for the published 014 plan/apply command. Never run the
// ALTER outside the verified local migration and backup workflow.
import {localCommand, safeError} from './local-migration.mjs';

const [database,action,...extra] = process.argv.slice(2);
const {MYSQL_PORT, MYSQL_TCP_PORT} = process.env;
if (database !== 'overdrive' || !['plan','apply'].includes(action) || extra.length) {
  console.error('只支援個人開發庫 overdrive。請使用 npm.cmd run db:status:local 檢查。');
  process.exitCode = 1;
} else if (MYSQL_PORT && MYSQL_TCP_PORT && MYSQL_PORT !== MYSQL_TCP_PORT) {
  console.error('MYSQL_PORT 與 MYSQL_TCP_PORT 不一致，請先確認本機目標。');
  process.exitCode = 1;
} else {
  const env = {...process.env};
  if (MYSQL_TCP_PORT) env.MYSQL_PORT = MYSQL_TCP_PORT;
  console.log('新手導覽已納入 npm.cmd run db:update。請核對下方完整升級計畫。');
  try {
    await localCommand([action === 'plan' ? 'status' : 'migrate'],env);
  } catch (err) {
    console.error(safeError(err));
    process.exitCode=1;
  }
}
