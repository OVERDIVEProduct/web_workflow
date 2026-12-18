// S14 stores the optional team-board access mode on the board itself.
export const boardAccessMode = Object.freeze({
  expression: 'b.access_mode',
  join: '',
  select: lock => 'SELECT access_mode FROM boards WHERE id=?' + (lock ? ' FOR UPDATE' : ''),
  write: (db, boardId, mode) => db.execute('UPDATE boards SET access_mode=? WHERE id=?', [mode, boardId]),
});
// Historical import tests use this name; it now has the same S14 single-column behavior.
export const projectedAccessMode = boardAccessMode;
