// team_members (alias m) has no row ID and its timestamp has second precision.
// Each rejoin accepts another invitation. Accepted invitations are retained for
// the lifetime of the team, including repeated joins within the same second.
export const membershipVersionSql = `CASE WHEN m.user_id IS NOT NULL THEN (
  SELECT COUNT(*) FROM team_invitations membership_invites
  WHERE membership_invites.team_id=m.team_id
    AND membership_invites.invited_user_id=m.user_id AND membership_invites.status='accepted'
) END`;
