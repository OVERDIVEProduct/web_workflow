// The client can finish only its current tour. Board creation advances waiting
// accounts in the same transaction as the board, never on a failed submission.
const next = new Map([['home', 'create'], ['create', 'waiting'], ['editor', 'done']]);

export async function onboarding(db, account, action) {
  if (action === 'skip') {
    await db.execute("UPDATE user_accounts SET onboarding_stage='skipped' WHERE id=? AND onboarding_stage IN ('home','create','waiting','editor')", [account]);
  } else if (next.has(action)) {
    await db.execute('UPDATE user_accounts SET onboarding_stage=? WHERE id=? AND onboarding_stage=?', [next.get(action), account, action]);
  } else if (action !== 'read') {
    return null;
  }
  const [[row]] = await db.execute('SELECT onboarding_stage AS stage FROM user_accounts WHERE id=?', [account]);
  return row ?? null;
}
