/** 單一來源：全站連結與 React Router 共用的路徑常數 */
export const ROUTES = {
  home: "/",
  contact: "/contact",
  demo: "/demo",
  teams: "/teams",
  teamMembers: (id: string) => `/teams/${encodeURIComponent(id)}/members`,
  teamProjects: (id: string) => `/teams/${encodeURIComponent(id)}/projects`,
  projectBoards: (id: string) => `/projects/${encodeURIComponent(id)}/boards`,
  projectMembers: (id: string) => `/projects/${encodeURIComponent(id)}/members`,
  projectEdit: (id: string) => `/projects/${encodeURIComponent(id)}/edit`,
  dashboard: "/dashboard",
  workflows: "/workflows",
  workflow: (id: string) => `/workflows/${encodeURIComponent(id)}`,
  settings: "/settings",
  paymentTest: "/payment-test",
  orders: "/orders",
  order: (id: string) => `/orders/${encodeURIComponent(id)}`,
  profile: "/profile",
  register: "/register",
  login: "/login",
  forgotPassword: "/forgot-password",
  resetPassword: "/reset-password",
} as const;

/** Dynamic page patterns shared by React Router and the HTTP fallback. */
export const DYNAMIC_PAGE_ROUTES = {
  demoDraft: "/demo/drafts/:draftId",
  demoRoom: "/demo/:roomId",
  teamProjects: "/teams/:teamId/projects",
  teamMembers: "/teams/:teamId/members",
  projectBoards: "/projects/:projectId/boards",
  projectMembers: "/projects/:projectId/members",
  projectEdit: "/projects/:projectId/edit",
  workflow: "/workflows/:id",
  order: "/orders/:id",
} as const;

export const PAGE_ROUTE_PATTERNS = [
  ...Object.values(ROUTES).filter(path => typeof path === "string"),
  ...Object.values(DYNAMIC_PAGE_ROUTES),
];

export type TeamOverviewState = {
  search: string;
  teamId: string;
  sort: string;
  owner: string;
  list: boolean;
  expanded: string[];
};

export type TeamProjectsListState = {
  teamId: string;
  query: string;
  privacy: string;
  owner: string;
  sort: string;
  list: boolean;
  page: number;
};

export type TeamRouteState = {
  teamOverview?: TeamOverviewState;
  teamProjects?: TeamProjectsListState;
};
