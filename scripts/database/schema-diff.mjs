import { ident } from './db-plan.mjs';

// Compare database metadata, never the raw CREATE TABLE strings or the number of tables alone.
const byName = items => new Map(items.map(item => [item.name, item]));
const key = name => /^[a-z][a-z0-9_]{0,63}$/i.test(name);
const normalTime = text => /^current_timestamp(?:\(\d*\))?$/i.test(text)
  ? text.toLowerCase().replace('()', '') : text;
const rule = value => !value || value === 'NO ACTION' ? 'RESTRICT' : value;
const expr = text => text.toLowerCase().replace(/[`\s()]/g, '').replaceAll("\\'", "'");
const load = async (db, sql) => (await db.query(sql))[0];

export async function readInventory(db, state) {
  const tables = await load(db, `SELECT TABLE_NAME AS name, ENGINE AS engine, TABLE_COLLATION AS collation
    FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_TYPE='BASE TABLE' ORDER BY TABLE_NAME`);
  const map = byName(tables);
  for (const table of tables) {
    table.columns = state.metadata.filter(c => c.tableName === table.name).map(c => ({
      name:c.name, type:c.type, nullable:c.nullable === 'YES', default:c.defaultValue,
      collation:c.collation, extra:c.extra, expression:c.expression,
    }));
    table.indexes = [];
    table.foreignKeys = [];
    table.checks = [];
  }
  const indexes = await load(db, `SELECT TABLE_NAME AS tbl,INDEX_NAME AS name,NON_UNIQUE AS nonUnique,
    COLUMN_NAME AS col, SUB_PART AS prefix, INDEX_TYPE AS kind, IS_VISIBLE AS visible, COLLATION AS direction
    FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() ORDER BY TABLE_NAME,INDEX_NAME,SEQ_IN_INDEX`);
  for (const i of indexes) {
    const target = map.get(i.tbl).indexes;
    if (target.at(-1)?.name !== i.name) target.push({name:i.name, unique:!Number(i.nonUnique), columns:[]});
    const extra = i.prefix || i.kind !== 'BTREE' || i.visible !== 'YES' || i.direction !== 'A';
    target.at(-1).columns.push(extra ? [i.col, i.prefix, i.kind, i.visible, i.direction] : i.col);
  }
  const fks = await load(db, `SELECT r.TABLE_NAME AS tbl,r.CONSTRAINT_NAME AS name,k.COLUMN_NAME AS col,
    k.REFERENCED_TABLE_SCHEMA=DATABASE() AS localRef,r.REFERENCED_TABLE_NAME AS parentName,
    k.REFERENCED_COLUMN_NAME AS parentCol,r.DELETE_RULE AS del,r.UPDATE_RULE AS upd
    FROM information_schema.REFERENTIAL_CONSTRAINTS r JOIN information_schema.KEY_COLUMN_USAGE k
      ON k.CONSTRAINT_SCHEMA=r.CONSTRAINT_SCHEMA AND k.TABLE_NAME=r.TABLE_NAME AND k.CONSTRAINT_NAME=r.CONSTRAINT_NAME
    WHERE r.CONSTRAINT_SCHEMA=DATABASE() ORDER BY r.TABLE_NAME,r.CONSTRAINT_NAME,k.ORDINAL_POSITION`);
  for (const fk of fks) {
    const target = map.get(fk.tbl).foreignKeys;
    if (target.at(-1)?.name !== fk.name) target.push({name:fk.name, columns:[], refColumns:[],
      table:fk.localRef ? fk.parentName : '[external]', delete:fk.del, update:fk.upd});
    target.at(-1).columns.push(fk.col);
    target.at(-1).refColumns.push(fk.parentCol);
  }
  const checks = await load(db, `SELECT t.TABLE_NAME AS tbl,t.CONSTRAINT_NAME AS name,c.CHECK_CLAUSE AS clause,t.ENFORCED AS enforced
    FROM information_schema.TABLE_CONSTRAINTS t JOIN information_schema.CHECK_CONSTRAINTS c
    ON c.CONSTRAINT_SCHEMA=t.CONSTRAINT_SCHEMA AND c.CONSTRAINT_NAME=t.CONSTRAINT_NAME
    WHERE t.CONSTRAINT_SCHEMA=DATABASE() AND t.CONSTRAINT_TYPE='CHECK'`);
  for (const x of checks) map.get(x.tbl).checks.push({name:x.name,expression:x.clause,enforced:x.enforced});
  return {tables};
}

function column(c, table) {
  const generated = table.ddl?.split('\n').find(line => line.trim().startsWith(c.name+' '))
    ?.match(/GENERATED ALWAYS AS (.+) (?:STORED|VIRTUAL)/i)?.[1];
  return [c.type, c.nullable, normalTime(c.default), c.collation,
    c.extra.toLowerCase().replace('default_generated','').replace('()', '').trim(), expr(c.expression || generated || '')];
}
const signatures = {
  column,
  index: i => [i.unique, i.columns],
  foreignKey: f => [f.columns, f.table, f.refColumns, rule(f.delete), rule(f.update)],
  check: c => [expr(c.expression), c.enforced ?? 'YES'],
};
// MySQL automatically creates a supporting index if no explicit index begins with the FK columns.
function fields(table, kind) {
  if (kind !== 'index') return table[kind+'s'];
  if (!table.ddl) return table.indexes;
  const implicit = table.foreignKeys.filter(f =>
    !table.indexes.some(i => f.columns.every((name, n) => name === i.columns[n])));
  return [...table.indexes, ...implicit.map(({name, columns}) => ({name, columns, unique:false}))];
}
const width = type => Number(/^(?:var)?(?:char|binary)\((\d+)\)$/.exec(type)?.[1]);
const integerBits = {tinyint:8,smallint:16,mediumint:24,int:32,bigint:64};
function bounds(type) {
  const [,kind,unsigned] = /^(\w+)( unsigned)?$/.exec(type) ?? [];
  if (!Object.hasOwn(integerBits, kind)) return null;
  const size = 1n << BigInt(integerBits[kind] - (unsigned ? 0 : 1));
  return [unsigned ? 0n : -size, size - 1n];
}

export function typeRisk(oldType, nextType) {
  if (oldType === nextType) return 'low';
  const old = bounds(oldType), next = bounds(nextType);
  if (old && next && old[0] >= next[0] && old[1] <= next[1]) return 'medium';
  if (/^varchar\(/.test(oldType) && /^varchar\(/.test(nextType) && width(nextType) >= width(oldType)) return 'medium';
  return 'high';
}

function risk(kind, a, b, table, target) {
  if (!b) return 'high';
  if (kind !== 'column') return !a && kind === 'index' && !b.unique ? 'medium' : 'high';
  if (!a) return b.extra || b.expression || (!b.nullable && b.default == null) ? 'high' : 'low';
  if (a.nullable && !b.nullable || a.collation !== b.collation ||
      column(a,table).slice(4).join() !== column(b,target).slice(4).join()) return 'high';
  return typeRisk(a.type,b.type) === 'high' ? 'high' : 'medium';
}

export function compareSchemas(before, after, renames = []) {
  const changes = [];
  const old = byName(before.tables), next = byName(after.tables);
  for (const name of new Set([...old.keys(), ...next.keys()])) {
    const a = old.get(name), b = next.get(name);
    const add = (kind, action, level, from, to) => changes.push({table:name,kind,action,level,from,to});
    if (!a || !b) {
      add('table', a ? 'drop' : 'add', a ? 'high' : 'low', a, b);
      continue;
    }
    if (a.collation !== b.collation || (a.engine ?? 'InnoDB') !== (b.engine ?? 'InnoDB')) {
      add('table','alter','high',a,b);
    }
    for (const [kind, signature] of Object.entries(signatures)) {
      const remaining = byName(fields(b,kind));
      const order = [];
      for (const from of fields(a,kind)) {
        const rename = kind === 'column' && renames.find(r => r.table === name && r.from === from.name);
        const to = remaining.get(rename ? rename.to : from.name);
        if (to) {
          remaining.delete(to.name);
          order.push(to.name);
          if (!rename && JSON.stringify(signature(from,a)) === JSON.stringify(signature(to,b))) continue;
        }
        add(kind, !to ? 'drop' : rename ? 'rename' : 'alter', risk(kind,from,to,a,b),from,to);
      }
      for (const to of remaining.values()) add(kind,'add',risk(kind,null,to,a,b),undefined,to);
      if (kind === 'column' && order.join() !== b.columns.filter(c=>!remaining.has(c.name)).map(c=>c.name).join()) {
        add('table','reorder','high',a,b);
      }
    }
  }
  return changes;
}

// Count only. Never fetch the values that would be affected by a migration.
export async function inspectImpact(db, inventory, changes) {
  const existing = byName(inventory.tables);
  for (const change of changes) {
    const {table,kind,action,from,to} = change;
    if (!existing.has(table) || !key(table)) continue;
    const hasColumn = name => key(name) && existing.get(table).columns.some(c => c.name === name);
    let fields = 'COUNT(*) AS rowCount';
    if (kind === 'column' && from && hasColumn(from.name)) {
      const col = ident(from.name);
      fields += `,COUNT(${col}) AS nonNull, COUNT(*)-COUNT(${col}) AS nullCount`;
      if (to && to.type !== from.type) {
        const limit = width(to.type), range = bounds(to.type);
        if (limit && /char|text|binary|blob/.test(from.type)) {
          const length = to.type.includes('binary') ? 'OCTET_LENGTH' : 'CHAR_LENGTH';
          fields += `,COUNT(IF(${length}(${col})>${limit},1,NULL)) AS tooLong`;
        } else if (range && bounds(from.type)) {
          fields += `,COUNT(IF(${col}<${range[0]} OR ${col}>${range[1]},1,NULL)) AS outOfRange`;
        } else if (typeRisk(from.type,to.type) === 'high') {
          change.review = '型別轉換需另行驗證精度、格式及資料保存';
        }
      }
    }
    const [stats] = await load(db, 'SELECT '+fields+' FROM '+ident(table));
    change.impact = stats;
    if (kind === 'index' && to?.unique && to.columns.every(hasColumn)) {
      const columns = to.columns.map(ident);
      const [dups] = await load(db, `SELECT COUNT(*) AS duplicateGroups FROM (SELECT 1 FROM ${ident(table)}
        WHERE ${columns.map(c => c+' IS NOT NULL').join(' AND ')} GROUP BY ${columns.join(',')} HAVING COUNT(*)>1) duplicates`);
      Object.assign(stats,dups);
    }
    if (kind === 'foreignKey' && to && existing.has(to.table) && to.columns.every(hasColumn)
        && to.refColumns.every(c => existing.get(to.table).columns.some(f => f.name === c))) {
      const required = to.columns.map(c => 'c.'+ident(c)+' IS NOT NULL');
      const join = to.columns.map((c,i) => 'c.'+ident(c)+'=p.'+ident(to.refColumns[i]));
      const [missing] = await load(db, `SELECT COUNT(*) AS orphans FROM ${ident(table)} c WHERE ${required.join(' AND ')}
        AND NOT EXISTS (SELECT 1 FROM ${ident(to.table)} p WHERE ${join.join(' AND ')})`);
      Object.assign(stats,missing);
    }
    if ((kind === 'table' && action === 'drop') || (kind === 'column' && from)) {
      change.references = inventory.tables.flatMap(t => t.foreignKeys
        .filter(f => f.table === table && (kind === 'table' || f.refColumns.includes(from.name)))
        .map(f => t.name+'.'+f.name+' ('+f.delete+')'));
      if (kind === 'column') {
        const owner = existing.get(table);
        change.dependencies = [...owner.indexes,...owner.foreignKeys]
          .filter(x => x.columns.includes(from.name)).map(x=>x.name);
      }
    }
  }
  return changes;
}
