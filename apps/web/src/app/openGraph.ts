import { matchPath } from 'react-router';
import { t, type TranslationKey } from '../features/preferences/translations.ts';
import { DYNAMIC_PAGE_ROUTES, ROUTES } from './routes.ts';
import browserSettings from '../../../../infra/nginx/browser-security.settings.json' with { type: 'json' };

// Use the project's configured public origin, never an incoming Host or a capability URL.
export const openGraphImageOrigin = browserSettings.publicOrigins[0];
export const openGraphImages = {
  'zh-TW': '/images/og/openGraph-zh-TW.png',
  en: '/images/og/openGraph-en.png',
  demo: '/images/og/demo-board.png',
} as const;

/** Public descriptions only: never read account, resource names or capability tokens. */
export const openGraphPages = [
  { id: 'home', path: ROUTES.home, title: 'pageTitleHome', description: 'ogHomeDescription' },
  { id: 'contact', path: ROUTES.contact, title: 'pageTitleContact', description: 'ogContactDescription' },
  { id: 'register', path: ROUTES.register, title: 'pageTitleRegister', description: 'ogRegisterDescription' },
  { id: 'login', path: ROUTES.login, title: 'pageTitleLogin', description: 'ogLoginDescription' },
  { id: 'forgotPassword', path: ROUTES.forgotPassword, title: 'pageTitleForgotPassword', description: 'ogForgotPasswordDescription' },
  { id: 'resetPassword', path: ROUTES.resetPassword, title: 'pageTitleResetPassword', description: 'ogResetPasswordDescription' },
  { id: 'overview', path: ROUTES.dashboard, title: 'pageTitleOverview', description: 'ogOverviewDescription' },
  { id: 'teams', path: ROUTES.teams, title: 'pageTitleTeams', description: 'ogTeamsDescription' },
  { id: 'teamProjects', path: DYNAMIC_PAGE_ROUTES.teamProjects, title: 'ogTeamProjectsTitle', description: 'ogTeamProjectsDescription' },
  { id: 'teamMembers', path: DYNAMIC_PAGE_ROUTES.teamMembers, title: 'ogTeamMembersTitle', description: 'ogTeamMembersDescription' },
  { id: 'projectBoards', path: DYNAMIC_PAGE_ROUTES.projectBoards, title: 'ogProjectBoardsTitle', description: 'ogProjectBoardsDescription' },
  { id: 'projectMembers', path: DYNAMIC_PAGE_ROUTES.projectMembers, title: 'ogProjectMembersTitle', description: 'ogProjectMembersDescription' },
  { id: 'projectEdit', path: DYNAMIC_PAGE_ROUTES.projectEdit, title: 'pageTitleProjectEdit', description: 'ogProjectEditDescription' },
  { id: 'boards', path: ROUTES.workflows, title: 'pageTitleBoards', description: 'ogBoardsDescription' },
  { id: 'board', path: DYNAMIC_PAGE_ROUTES.workflow, title: 'ogBoardTitle', description: 'ogBoardDescription' },
  { id: 'demo', path: ROUTES.demo, title: 'pageTitleDemo', description: 'ogDemoDescription' },
  { id: 'localDraft', path: DYNAMIC_PAGE_ROUTES.demoDraft, title: 'pageTitleLocalDraft', description: 'ogLocalDraftDescription' },
  { id: 'sharedRoom', path: DYNAMIC_PAGE_ROUTES.demoRoom, title: 'pageTitleSharedRoom', description: 'ogSharedRoomDescription' },
  { id: 'settings', path: ROUTES.settings, title: 'settings', description: 'ogSettingsDescription' },
  { id: 'profile', path: ROUTES.profile, title: 'pageTitleProfile', description: 'ogProfileDescription' },
  { id: 'orders', path: ROUTES.orders, title: 'pageTitleOrders', description: 'ogOrdersDescription' },
  { id: 'order', path: DYNAMIC_PAGE_ROUTES.order, title: 'pageTitleOrderDetails', description: 'ogOrderDescription' },
  { id: 'payment', path: ROUTES.paymentTest, title: 'pageTitlePayment', description: 'ogPaymentDescription' },
  { id: 'notFound', path: null, title: 'pageTitleNotFound', description: 'ogNotFoundDescription' },
] as const satisfies readonly { id: string; path: string | null; title: TranslationKey; description: TranslationKey }[];

export type OpenGraphPageId = typeof openGraphPages[number]['id'];
export type ShareLanguage = 'zh-TW' | 'en';
export const openGraphStart = '<!-- overdrive:open-graph:start -->';
export const openGraphEnd = '<!-- overdrive:open-graph:end -->';

export function openGraphMetadata(requestUrl: string, pageId?: OpenGraphPageId) {
  const url = new URL(requestUrl, 'http://localhost');
  const pathname = url.pathname === '/index.html' ? '/' : url.pathname;
  const language: ShareLanguage = url.searchParams.get('lang') === 'en' ? 'en' : 'zh-TW';
  const page = (pageId ? openGraphPages.find(page => page.id === pageId)
    : openGraphPages.find(page => page.path !== null && matchPath(page.path, pathname))) ?? openGraphPages.at(-1)!;
  const label = t(language, page.title);
  return {
    id: page.id, language,
    title: page.id === 'home' ? label : t(language, 'pageTitleWithBrand', { page: label }),
    description: t(language, page.description),
    locale: language === 'en' ? 'en_US' : 'zh_TW',
    alternateLocale: language === 'en' ? 'zh_TW' : 'en_US',
    image: new URL(page.id === 'demo' ? openGraphImages.demo : openGraphImages[language], openGraphImageOrigin).href,
    imageAlt: t(language, page.id === 'demo' ? 'ogDemoImageAlt' : 'ogBrandImageAlt'),
  };
}

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]!);

export function openGraphProperties(metadata: ReturnType<typeof openGraphMetadata>) {
  return { 'og:title': metadata.title, 'og:description': metadata.description, 'og:type': 'website',
    'og:site_name': 'OVERDRIVE', 'og:locale': metadata.locale, 'og:locale:alternate': metadata.alternateLocale,
    'og:image': metadata.image, 'og:image:type': 'image/png', 'og:image:width': '1200', 'og:image:height': '630', 'og:image:alt': metadata.imageAlt };
}

export function openGraphTags(metadata: ReturnType<typeof openGraphMetadata>) {
  const properties = openGraphProperties(metadata);
  return openGraphStart + `<meta name="description" content="${escapeHtml(metadata.description)}" />` +
    Object.entries(properties).map(([property, value]) => `<meta property="${property}" content="${escapeHtml(value)}" />`).join('') + openGraphEnd;
}

/** Used by development, preview, build and generated Nginx configuration. */
export function renderOpenGraphHtml(html: string, requestUrl: string) {
  const tags = openGraphTags(openGraphMetadata(requestUrl));
  const start = html.indexOf(openGraphStart), end = html.indexOf(openGraphEnd);
  if (start !== -1 && end > start) return html.slice(0, start) + tags + html.slice(end + openGraphEnd.length);
  return html.replace(/<meta\s+name=["']description["'][^>]*>\s*/gi, '').replace('</head>', `${tags}\n  </head>`);
}
