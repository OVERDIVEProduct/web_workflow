import { matchRoutes } from 'react-router';
import { DYNAMIC_PAGE_ROUTES } from '../../app/routes.ts';

export type ResourceRoute = { endpoint: string; field?: 'team' | 'project'; permission?: 'canManage' | 'canManageMembers' };
const patterns = Object.entries(DYNAMIC_PAGE_ROUTES).map(([id, path]) => ({id, path}));

export function resourceRoute(pathname: string): ResourceRoute | undefined {
  const match = matchRoutes(patterns, pathname)?.at(-1);
  if (match) {
    const name = match.route.id;
    if (name === 'demoDraft' || name === 'demoRoom') return;
    const params = match.params;
    if (name === 'workflow') return { endpoint: `/api/boards/${encodeURIComponent(params.id!)}/access` };
    if (name === 'order') return { endpoint: `/api/orders/${encodeURIComponent(params.id!)}` };
    if (params.projectId) return { endpoint: `/api/projects/${encodeURIComponent(params.projectId)}`, field: 'project',
      permission: name === 'projectEdit' ? 'canManage' : name === 'projectMembers' ? 'canManageMembers' : undefined };
    if (params.teamId) return { endpoint: `/api/teams/${encodeURIComponent(params.teamId)}`, field: 'team',
      permission: name === 'teamMembers' ? 'canManage' : undefined };
  }
}
