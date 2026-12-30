import { lazy, Suspense } from "react";
import { Navigate, Route, Routes } from "react-router";
import { paymentTestPageEnabled } from '../features/payments/paymentFeatures';
import { DYNAMIC_PAGE_ROUTES, ROUTES } from "./routes";
import { PageTitles } from './PageTitles';
import { usePreferences } from '../features/preferences/preferences';
import { t } from '../features/preferences/translations';
const AppLayout = lazy(() => import('../components/layout/AppLayout'));
const ResourceRouteGuard = lazy(() => import('../features/errors/ResourceRouteGuard'));
const DashboardPage = lazy(() => import('../pages/DashboardPage'));
const WorkflowsPage = lazy(() => import('../pages/WorkflowsPage'));
const WorkflowPage = lazy(() => import('../pages/WorkflowPage'));
const SettingsPage = lazy(() => import('../pages/SettingsPage'));
const PaymentTestPage = lazy(() => import('../pages/PaymentTestPage'));
const OrderPage = lazy(() => import('../pages/OrderPage'));
const OrdersPage = lazy(() => import('../pages/OrdersPage'));
const ProfilePage = lazy(() => import('../pages/ProfilePage'));
const RegisterPage = lazy(() => import('../pages/RegisterPage'));
const ForgotPasswordPage = lazy(() => import('../pages/ForgotPasswordPage'));
const ResetPasswordPage = lazy(() => import('../pages/ResetPasswordPage'));
import LandingPage from "../pages/LandingPage";
const ContactPage = lazy(() => import('../pages/ContactPage'));
const DemoBoardPage = lazy(() => import('../pages/DemoBoardPage'));
const TeamsPage = lazy(() => import('../pages/TeamsPage'));
const TeamProjectsPage = lazy(() => import('../pages/TeamProjectsPage'));
const ProjectBoardsPage = lazy(() => import('../pages/ProjectBoardsPage'));
const TeamMembersPage = lazy(() => import('../pages/TeamMembersPage'));
const ProjectMembersPage = lazy(() => import('../pages/ProjectMembersPage'));
const ProjectEditPage = lazy(() => import('../pages/ProjectEditPage'));
import "../styles/workspacePages.css";
const NotFoundPage = lazy(() => import('../pages/NotFoundPage'));

export default function App() {
  const { language } = usePreferences();
  return (
    <PageTitles>
    <Suspense fallback={<div role="status" style={{ padding: 24 }}>{t(language, 'landingLoading')}</div>}>
    <Routes>
      <Route path={ROUTES.home} element={<LandingPage />} />
      <Route path={ROUTES.contact} element={<ContactPage />} />
      <Route path={ROUTES.demo} element={<DemoBoardPage />} />
      <Route path={DYNAMIC_PAGE_ROUTES.demoDraft} element={<DemoBoardPage />} />
      <Route path={DYNAMIC_PAGE_ROUTES.demoRoom} element={<DemoBoardPage />} />
      <Route path={ROUTES.register} element={<RegisterPage key="register" />} />
      <Route path={ROUTES.login} element={<RegisterPage key="login" signIn />} />
      <Route path={ROUTES.forgotPassword} element={<ForgotPasswordPage />} />
      <Route path={ROUTES.resetPassword} element={<ResetPasswordPage />} />
      <Route element={<ResourceRouteGuard><AppLayout /></ResourceRouteGuard>}>
        <Route path={ROUTES.teams} element={<TeamsPage />} />
        <Route path={DYNAMIC_PAGE_ROUTES.teamProjects} element={<TeamProjectsPage />} />
        <Route path={DYNAMIC_PAGE_ROUTES.teamMembers} element={<TeamMembersPage />} />
        <Route path={DYNAMIC_PAGE_ROUTES.projectBoards} element={<ProjectBoardsPage />} />
        <Route path={DYNAMIC_PAGE_ROUTES.projectMembers} element={<ProjectMembersPage />} />
        <Route path={DYNAMIC_PAGE_ROUTES.projectEdit} element={<ProjectEditPage />} />
        <Route path={ROUTES.dashboard} element={<DashboardPage />} />
        <Route path={ROUTES.workflows} element={<WorkflowsPage />} />
        <Route path={DYNAMIC_PAGE_ROUTES.workflow} element={<WorkflowPage />} />
        <Route path={ROUTES.settings} element={<SettingsPage />} />
        <Route path={ROUTES.paymentTest} element={paymentTestPageEnabled ? <PaymentTestPage /> : <Navigate to={ROUTES.settings} replace />} />
        <Route path={DYNAMIC_PAGE_ROUTES.order} element={<OrderPage />} />
        <Route path={ROUTES.orders} element={<OrdersPage />} />
        <Route path={ROUTES.profile} element={<ProfilePage />} />
      </Route>
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
    </Suspense>
    </PageTitles>
  );
}
