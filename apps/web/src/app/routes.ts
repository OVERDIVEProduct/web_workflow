/** 單一來源：全站連結與 React Router 共用的路徑常數 */
export const ROUTES = {
  home: "/",
  teams: "/teams",
  teamMembers: "/teams/members",
  dashboard: "/dashboard",
  workflows: "/workflows",
  workflow: (id: string) => `/workflows/${encodeURIComponent(id)}`,
  settings: "/settings",
  profile: "/profile",
  register: "/register",
  login: "/login",
} as const;
