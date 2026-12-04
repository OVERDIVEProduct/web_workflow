/** 單一來源：全站連結與 React Router 共用的路徑常數 */
export const ROUTES = {
  home: "/",
  teams: "/teams",
  projectBoards: (id: string) => `/projects/${encodeURIComponent(id)}/boards`,
  projectMembers: (id: string) => `/projects/${encodeURIComponent(id)}/members`,
  projectEdit: (id: string) => `/projects/${encodeURIComponent(id)}/edit`,
  dashboard: "/dashboard",
  workflows: "/workflows",
  workflow: (id: string) => `/workflows/${encodeURIComponent(id)}`,
  settings: "/settings",
  profile: "/profile",
  register: "/register",
  login: "/login",
} as const;

export type TeamOverviewState = {
  search: string;
  teamId: string;
  sort: string;
  owner: string;
  list: boolean;
  expanded: string[];
};

export type TeamRouteState = { teamOverview?: TeamOverviewState };
