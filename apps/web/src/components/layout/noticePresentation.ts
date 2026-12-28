import { ROUTES } from '../../app/routes.ts';

export const noticeLabels = {
  'board.invited': 'noticeBoardInvited',
  'team.invited': 'noticeTeamInvited',
  'project.invited': 'noticeProjectInvited',
  'board.accepted': 'noticeBoardAccepted',
  'team.accepted': 'noticeTeamAccepted',
  'project.accepted': 'noticeProjectAccepted',
  'board.rejected': 'noticeBoardRejected',
  'team.rejected': 'noticeTeamRejected',
  'project.rejected': 'noticeProjectRejected',
  'board.revoked': 'noticeBoardRevoked',
  'team.revoked': 'noticeTeamRevoked',
  'project.revoked': 'noticeProjectRevoked',
  'board.expired': 'noticeBoardExpired',
  'team.expired': 'noticeTeamExpired',
  'project.expired': 'noticeProjectExpired',
  'permission.editor': 'noticePermissionEditor',
  'permission.viewer': 'noticePermissionViewer',
  'permission.removed': 'noticePermissionRemoved',
  'request.created': 'noticeRequestCreated',
  'request.approved': 'noticeRequestApproved',
  'request.rejected': 'noticeRequestRejected',
  created: 'noticeCommentCreated',
  reply: 'noticeCommentReply',
  resolved: 'noticeCommentResolved',
  reopened: 'noticeCommentReopened',
} as const;

export type NoticeKind = keyof typeof noticeLabels;

export function noticeDestination(kind: NoticeKind, resourceId?: string): string | null {
  if (kind.startsWith('team.')) return ROUTES.teams;
  // Pending, revoked and expired invitations cannot assume Project access.
  if (kind === 'project.invited' || kind === 'project.revoked' || kind === 'project.expired') return ROUTES.teams;
  if (kind.startsWith('project.')) return resourceId ? ROUTES.projectMembers(resourceId) : ROUTES.teams;
  if (resourceId) return kind === 'board.invited' ? ROUTES.workflows : ROUTES.workflow(resourceId);
  return null;
}
