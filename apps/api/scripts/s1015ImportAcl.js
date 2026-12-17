import { projectAccess, isTeamManager } from '../src/projectAccess.js';
import { teamVerifiedEmailSql } from '../src/teamRepository.js';
import { sha256, stableJson } from './s10LegacyPlan.js';

const id = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const digest = /^[0-9a-f]{64}$/;
const roles = ['檢視者', '編輯者'];
const modes = ['團隊成員皆可存取', '僅限指定成員'];
const exact = (value, keys) => value !== null && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const unique = values => new Set(values).size === values.length;
const utc = value => value.slice(0, -1).replace('T', ' ');
const milliseconds = value => typeof value === 'string' && /^20\d\d-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
const rows = async (db, sql, args) => (await db.execute(sql, args))[0];

export function validateImportedScope(record) {
  const { teamId, projectId, ownerId, createdBy, acl } = record;
  if (!id.test(createdBy) || !(teamId === null || id.test(teamId)) ||
      !(projectId === null || id.test(projectId)) || (projectId !== null && teamId === null) ||
      (teamId === null ? ownerId !== createdBy : ownerId !== null)) {
    throw Error('Invalid original board ownership or organization scope.');
  }
  if (!exact(acl, ['accessMode', 'rosterSha256', 'rules', 'grants']) ||
      (teamId === null ? acl.accessMode !== null || acl.rosterSha256 !== null : !modes.includes(acl.accessMode) || !digest.test(acl.rosterSha256)) ||
      !Array.isArray(acl.rules) || !Array.isArray(acl.grants) || acl.rules.length + acl.grants.length > 200 ||
      (teamId === null && acl.rules.length > 0)) throw Error('Invalid or incomplete ACL manifest.');
  for (const rule of acl.rules) {
    if (!exact(rule, ['userId', 'allowed', 'role']) || !id.test(rule.userId) || typeof rule.allowed !== 'boolean' ||
        !(roles.includes(rule.role) || (rule.role === null && rule.allowed))) throw Error('Invalid internal board rule.');
  }
  for (const grant of acl.grants) {
    if (!exact(grant, ['invitationId', 'userId', 'email', 'inviterId', 'origin', 'invitedRole', 'role', 'createdAt', 'expiresAt', 'acceptedAt', 'updatedAt']) ||
        grant.origin !== 'live' || !id.test(grant.invitationId) || !id.test(grant.userId) || !id.test(grant.inviterId) ||
        typeof grant.email !== 'string' || grant.email.length > 254 ||
        !roles.includes(grant.invitedRole) || !roles.includes(grant.role) ||
        !(grant.role === grant.invitedRole || grant.role === '檢視者') ||
        ![grant.createdAt, grant.acceptedAt, grant.updatedAt].every(milliseconds) ||
        !(grant.expiresAt === null || milliseconds(grant.expiresAt)) ||
        !(grant.createdAt <= grant.acceptedAt && grant.acceptedAt <= grant.updatedAt) ||
        (grant.expiresAt !== null && grant.acceptedAt > grant.expiresAt)) throw Error('Invalid or elevated direct grant.');
  }
  if (!unique([...acl.rules, ...acl.grants].map(entry => entry.userId)) ||
      !unique(acl.grants.map(entry => entry.invitationId))) throw Error('Duplicate or overlapping ACL entries.');
}

export async function readImportRoster(db, teamId, projectId, lock = false) {
  const suffix = lock ? ' FOR SHARE' : '';
  const [team] = await rows(db, 'SELECT id, owner_user_id AS ownerId FROM teams WHERE id=?' + suffix, [teamId]);
  if (!team || team.id !== teamId) throw Error('Reviewed team does not exist.');
  let project = null;
  if (projectId) {
    [project] = await rows(db, 'SELECT id, team_id AS teamId, visibility, owner_user_id AS ownerId FROM projects WHERE id=?' + suffix, [projectId]);
    if (!project || project.id !== projectId || project.teamId !== teamId) throw Error('Reviewed project and team do not match.');
  }
  const teamMembers = await rows(db, 'SELECT user_id AS userId, role FROM team_members WHERE team_id=? ORDER BY user_id' + suffix, [teamId]);
  const projectMembers = project ? await rows(db, 'SELECT user_id AS userId, role, source FROM project_members WHERE project_id=? ORDER BY user_id' + suffix, [projectId]) : [];
  return { team, project, teamMembers, projectMembers };
}

export const importRosterSha256 = roster => sha256(stableJson(roster));

export async function verifyImportedScope(db, record, lock, { replay = false } = {}) {
  const suffix = lock ? ' FOR SHARE' : '';
  const [creator] = await rows(db, 'SELECT id FROM user_accounts WHERE id=?' + suffix, [record.createdBy]);
  if (!creator || creator.id !== record.createdBy) throw Error(record.teamId ? 'Reviewed creator is missing from the target.' : 'Reviewed owner is missing from the target.');
  if (Array.isArray(record.acl)) return;
  const { acl, teamId, projectId } = record;
  const roster = teamId ? await readImportRoster(db, teamId, projectId, lock) : null;
  if (roster && acl.rosterSha256 !== importRosterSha256(roster)) throw Error('Reviewed organization roster or privacy has changed.');
  const teamRoles = new Map(roster?.teamMembers.map(member => [member.userId, member.role]));
  const projectMembers = new Map(roster?.projectMembers.map(member => [member.userId, member]));
  const context = userId => ({
    ownerId: roster?.team.ownerId,
    teamRole: teamRoles.get(userId),
    projectOwnerId: roster?.project?.ownerId,
    projectVisibility: roster?.project?.visibility ?? 'Public',
    projectRole: projectMembers.get(userId)?.role,
    projectMemberSource: projectMembers.get(userId)?.source,
  });
  if (roster) {
    const access = projectAccess(context(record.createdBy), record.createdBy);
    if (!access.teamMember || !access.canCreateBoard) throw Error('Creator lacks current organization board rights.');
  }
  for (const rule of acl.rules) {
    const current = context(rule.userId);
    const access = projectAccess(current, rule.userId);
    if (!access.teamMember || !access.canView || (rule.role === '編輯者' && !access.canManage) ||
        rule.userId === record.createdBy || current.ownerId === rule.userId || isTeamManager(current.teamRole)) {
      throw Error('Internal rule exceeds or conflicts with current organization rights.');
    }
  }
  for (const grant of acl.grants) {
    if (grant.userId === record.createdBy || projectAccess(context(grant.userId), grant.userId).canView ||
        teamRoles.has(grant.userId) || projectMembers.has(grant.userId)) throw Error('Direct grant conflicts with an existing account role.');
    const current = context(grant.inviterId);
    const validInviter = roster
      ? current.ownerId === grant.inviterId || isTeamManager(current.teamRole) || grant.inviterId === record.createdBy
      : grant.inviterId === record.ownerId;
    const [recipient] = await rows(db, 'SELECT u.id, u.email, (' + teamVerifiedEmailSql + ') AS verified FROM user_accounts u WHERE u.id=?' + suffix, [grant.userId]);
    if (!validInviter || recipient?.id !== grant.userId || recipient.email.toLowerCase().trim() !== grant.email ||
        Number(recipient.verified) !== 1) throw Error('Direct share identity, verification or inviter is invalid.');
    const [existing] = await rows(db, 'SELECT board_id FROM board_invitations WHERE id=?' + suffix, [grant.invitationId]);
    if (existing && (!replay || existing.board_id !== record.id)) throw Error('Original invitation ID conflicts with the target.');
  }
}

export async function writeImportedAcl(db, record) {
  if (Array.isArray(record.acl)) return;
  if (record.acl.accessMode !== null) {
    await db.execute('INSERT INTO board_access_settings(board_id,access_mode) VALUES (?,?)', [record.id, record.acl.accessMode]);
  }
  for (const rule of record.acl.rules) {
    await db.execute('INSERT INTO board_member_rules(board_id,user_id,is_allowed,role_override) VALUES (?,?,?,?)',
      [record.id, rule.userId, Number(rule.allowed), rule.role]);
  }
  for (const grant of record.acl.grants) {
    await db.execute("INSERT INTO board_invitations(id,board_id,invited_user_id,email_snapshot,invited_by_user_id,role,status,origin,created_at,expires_at,responded_at) VALUES (?,?,?,?,?,?,'已接受','live',?,?,?)",
      [grant.invitationId, record.id, grant.userId, grant.email, grant.inviterId, grant.invitedRole,
        utc(grant.createdAt), grant.expiresAt === null ? null : utc(grant.expiresAt), utc(grant.acceptedAt)]);
    await db.execute('INSERT INTO board_members(board_id,user_id,source_invitation_id,role,granted_at,updated_at) VALUES (?,?,?,?,?,?)',
      [record.id, grant.userId, grant.invitationId, grant.role, utc(grant.acceptedAt), utc(grant.updatedAt)]);
  }
}
