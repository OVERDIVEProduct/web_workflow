import { Navigate, Route, Routes } from "react-router";
import { paymentTestPageEnabled } from '../features/payments/paymentFeatures';
import { ROUTES } from "./routes";
import AppLayout from "../components/layout/AppLayout";
import DashboardPage from "../pages/DashboardPage";
import WorkflowsPage from "../pages/WorkflowsPage";
import WorkflowPage from "../pages/WorkflowPage";
import SettingsPage from "../pages/SettingsPage";
import PaymentTestPage from "../pages/PaymentTestPage";
import OrderPage from "../pages/OrderPage";
import OrdersPage from '../pages/OrdersPage';
import ProfilePage from "../pages/ProfilePage";
import RegisterPage from "../pages/RegisterPage";
import ForgotPasswordPage from "../pages/ForgotPasswordPage";
import ResetPasswordPage from "../pages/ResetPasswordPage";
import LandingPage from "../pages/LandingPage";
import DemoBoardPage from "../pages/DemoBoardPage";
import TeamsPage from "../pages/TeamsPage";
import TeamProjectsPage from "../pages/TeamProjectsPage";
import ProjectBoardsPage from "../pages/ProjectBoardsPage";
import ProjectMembersPage from "../pages/ProjectMembersPage";
import ProjectEditPage from "../pages/ProjectEditPage";
import "../styles/workspacePages.css";
import NotFoundPage from "../pages/NotFoundPage";

export default function App() {
  return (
    <Routes>
      <Route path={ROUTES.home} element={<LandingPage />} />
      <Route path={ROUTES.demo} element={<DemoBoardPage />} />
      <Route path="/demo/drafts/:draftId" element={<DemoBoardPage />} />
      <Route path="/demo/:roomId" element={<DemoBoardPage />} />
      <Route path={ROUTES.register} element={<RegisterPage key="register" />} />
      <Route path={ROUTES.login} element={<RegisterPage key="login" signIn />} />
      <Route path={ROUTES.forgotPassword} element={<ForgotPasswordPage />} />
      <Route path={ROUTES.resetPassword} element={<ResetPasswordPage />} />
      <Route element={<AppLayout />}>
        <Route path={ROUTES.teams} element={<TeamsPage />} />
        <Route path="/teams/:teamId/projects" element={<TeamProjectsPage />} />
        <Route path="/projects/:projectId/boards" element={<ProjectBoardsPage />} />
        <Route path="/projects/:projectId/members" element={<ProjectMembersPage />} />
        <Route path="/projects/:projectId/edit" element={<ProjectEditPage />} />
        <Route path={ROUTES.dashboard} element={<DashboardPage />} />
        <Route path={ROUTES.workflows} element={<WorkflowsPage />} />
        <Route path="/workflows/:id" element={<WorkflowPage />} />
        <Route path={ROUTES.settings} element={<SettingsPage />} />
        <Route path={ROUTES.paymentTest} element={paymentTestPageEnabled ? <PaymentTestPage /> : <Navigate to={ROUTES.settings} replace />} />
        <Route path="/orders/:id" element={<OrderPage />} />
        <Route path={ROUTES.orders} element={<OrdersPage />} />
        <Route path={ROUTES.profile} element={<ProfilePage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}
