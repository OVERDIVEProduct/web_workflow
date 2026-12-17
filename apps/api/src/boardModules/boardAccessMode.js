// S09 remains the default. An isolated projected profile mirrors writes in
// the same transaction while ACL, move and audit read the candidate column.
const legacyWrite = (db, boardId, mode) => db.execute(
  'INSERT INTO board_access_settings (board_id,access_mode) VALUES (?,?) ON DUPLICATE KEY UPDATE access_mode=VALUES(access_mode)',
  [boardId, mode],
);
export const legacyAccessMode = Object.freeze({
  expression: 's.access_mode',
  join: 'LEFT JOIN board_access_settings s ON s.board_id=b.id',
  select: lock => 'SELECT access_mode FROM board_access_settings WHERE board_id=?' + (lock ? ' FOR UPDATE' : ''),
  write: legacyWrite,
});
export const projectedAccessMode = Object.freeze({
  expression: 'b.access_mode',
  join: '',
  select: lock => 'SELECT access_mode FROM boards WHERE id=? AND access_mode IS NOT NULL' + (lock ? ' FOR UPDATE' : ''),
  async write(db, boardId, mode) {
    await db.execute('UPDATE boards SET access_mode=?, updated_at=updated_at WHERE id=?', [mode, boardId]);
    await legacyWrite(db, boardId, mode);
  },
});
