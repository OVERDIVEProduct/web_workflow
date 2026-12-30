import { createContext, useContext, useLayoutEffect, useState, type Dispatch, type ReactNode, type SetStateAction } from 'react';
import { matchPath, useLocation } from 'react-router';
import { usePreferences } from '../features/preferences/preferences';
import { t, type TranslationKey } from '../features/preferences/translations';
import { DYNAMIC_PAGE_ROUTES, ROUTES } from './routes';

const routeTitles: [string, TranslationKey][] = [
  [ROUTES.home, 'pageTitleHome'],
  [ROUTES.contact, 'pageTitleContact'],
  [ROUTES.register, 'pageTitleRegister'],
  [ROUTES.login, 'pageTitleLogin'],
  [ROUTES.forgotPassword, 'pageTitleForgotPassword'],
  [ROUTES.resetPassword, 'pageTitleResetPassword'],
  [ROUTES.dashboard, 'pageTitleOverview'],
  [ROUTES.teams, 'pageTitleTeams'],
  [DYNAMIC_PAGE_ROUTES.teamProjects, 'pageTitleProjects'],
  [DYNAMIC_PAGE_ROUTES.teamMembers, 'pageTitleMembers'],
  [DYNAMIC_PAGE_ROUTES.projectBoards, 'pageTitleBoards'],
  [DYNAMIC_PAGE_ROUTES.projectMembers, 'pageTitleMembers'],
  [DYNAMIC_PAGE_ROUTES.projectEdit, 'pageTitleProjectEdit'],
  [ROUTES.workflows, 'pageTitleBoards'],
  [DYNAMIC_PAGE_ROUTES.workflow, 'pageTitleBoards'],
  [ROUTES.demo, 'pageTitleDemo'],
  [DYNAMIC_PAGE_ROUTES.demoDraft, 'pageTitleLocalDraft'],
  [DYNAMIC_PAGE_ROUTES.demoRoom, 'pageTitleSharedRoom'],
  [ROUTES.settings, 'settings'],
  [ROUTES.profile, 'pageTitleProfile'],
  [ROUTES.orders, 'pageTitleOrders'],
  [DYNAMIC_PAGE_ROUTES.order, 'pageTitleOrderDetails'],
  [ROUTES.paymentTest, 'pageTitlePayment'],
];

type TitleOverride = { scope: string; token: symbol; key: TranslationKey; name?: string; nameOnly: boolean };
const TitleContext = createContext<Dispatch<SetStateAction<TitleOverride | undefined>> | undefined>(undefined);

/** One owner writes the browser title, including while lazy pages are loading. */
export function PageTitles({ children }: { children: ReactNode }) {
  const { language } = usePreferences();
  const location = useLocation();
  const scope = `${location.key}:${location.pathname}:${location.search}`;
  const [override, setOverride] = useState<TitleOverride>();
  const current = override?.scope === scope ? override : undefined;
  const key = current?.key ?? routeTitles.find(([path]) => matchPath(path, location.pathname))?.[1] ?? 'pageTitleNotFound';
  const name = current?.name?.trim();
  const label = t(language, key);
  const page = name ? current?.nameOnly ? name : t(language, 'pageTitleNamed', { name, page: label }) : label;
  const title = key === 'pageTitleHome' ? label : t(language, 'pageTitleWithBrand', { page });
  useLayoutEffect(() => { document.title = title; }, [title]);
  return <TitleContext.Provider value={setOverride}>{children}</TitleContext.Provider>;
}

/** Read names from the page's existing reactive data; never fetch separately for a title. */
export function usePageTitle(key: TranslationKey, name?: string, { enabled = true, nameOnly = false } = {}) {
  const setOverride = useContext(TitleContext);
  const location = useLocation();
  const scope = `${location.key}:${location.pathname}:${location.search}`;
  useLayoutEffect(() => {
    if (!setOverride || !enabled) return;
    const token = Symbol();
    setOverride({ scope, token, key, name, nameOnly });
    return () => setOverride(current => current?.token === token ? undefined : current);
  }, [setOverride, scope, key, name, enabled, nameOnly]);
}
