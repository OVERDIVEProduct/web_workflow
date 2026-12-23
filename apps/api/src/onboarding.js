const transitions = {
  home: { home: 'create' }, create: { create: 'waiting' },
  editor: { editor: 'done', skip_editor: 'home_skip_done' },
  skip_editor: { editor: 'editor_skipped', skip_editor: 'home_skip_no' },
  skip_home: { home: 'home_skip_wait', create: 'home_skip_wait' },
};
export async function onboarding(db, account, action) {
  if (action !== 'read') {
    const changes = transitions[action];
    if (!changes) return null;
    for (const [before, after] of Object.entries(changes)) {
      await db.execute('UPDATE user_accounts SET onboarding_stage=? WHERE id=? AND onboarding_stage=?', [after, account, before]);
    }
  }
  const [[row]] = await db.execute('SELECT onboarding_stage AS stage FROM user_accounts WHERE id=?', [account]);
  return row ?? null;
}
