// Use only for name writes. Earlier ACL reads can establish an old snapshot
// before we obtain the parent lock. READ COMMITTED sees the previous writer's
// commit without locking sibling rows already held by concurrent renames.
export async function prepareNameWrite(db) {
  await db.execute('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
}

const scopes = {
  team: ['user_accounts', 'teams', 'owner_user_id=?'],
  project: ['teams', 'projects', 'team_id=?'],
  personal: ['user_accounts', 'boards', 'owner_user_id=? AND project_id IS NULL AND direct_team_id IS NULL AND deleted_at IS NULL'],
  projectBoard: ['projects', 'boards', 'project_id=? AND deleted_at IS NULL'],
};

const key = name => name.trim().toLowerCase();

export async function checkName(db, kind, scopeId, name, currentId = null) {
  const [parent, table, where] = scopes[kind];
  // Project writes already lock both teams in ID order.
  if (kind !== 'project') {
    const [parents] = await db.execute(`SELECT id FROM ${parent} WHERE id=? FOR UPDATE`, [scopeId]);
    if (!parents.length) throw Object.assign(new Error('找不到資源所屬位置。'), { status: 404 });
  }
  const [rows] = await db.execute(`SELECT id,name FROM ${table} WHERE ${where}`, [scopeId]);
  const candidate = key(name);
  const self = row => currentId && row.id.toLowerCase() === currentId.toLowerCase();
  // Existing duplicates can still save unrelated settings.
  if (rows.some(row => self(row) && key(row.name) === candidate)) return;
  if (rows.some(row => !self(row) && key(row.name) === candidate)) {
    throw Object.assign(new Error('此名稱已存在，請使用其他名稱'), { status: 409, code: 'DUPLICATE_RESOURCE_NAME' });
  }
}

export function checkBoardName(db, projectId, ownerId, name, id) {
  if (projectId) return checkName(db, 'projectBoard', projectId, name, id);
  if (ownerId) return checkName(db, 'personal', ownerId, name, id);
}
