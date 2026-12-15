/** Server-owned activation baseline. Call only with the existing board transaction and lock. */
export class MysqlCommentProjectionState {
  async read(connection, boardId) {
    const [[row]] = await connection.execute(
      "SELECT board_revision, through_update_seq FROM board_comment_projection_state WHERE board_id = ?", [boardId],
    );
    return row ? { boardRevision: Number(row.board_revision), throughUpdateSeq: Number(row.through_update_seq) } : null;
  }

  async activate(connection, boardId, { boardRevision, throughUpdateSeq }) {
    // A plain insert makes an unexpected second activation fail, never move the baseline.
    await connection.execute(
      "INSERT INTO board_comment_projection_state (board_id, board_revision, through_update_seq) VALUES (?, ?, ?)",
      [boardId, boardRevision, throughUpdateSeq],
    );
  }
}
