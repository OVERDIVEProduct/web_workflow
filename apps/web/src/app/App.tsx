import { Route, Routes } from "react-router";
import { ROUTES } from "./routes";
import AppLayout from "../components/layout/AppLayout";
import DashboardPage from "../pages/DashboardPage";
import WorkflowsPage from "../pages/WorkflowsPage";
import WorkflowPage from "../pages/WorkflowPage";
import SettingsPage from "../pages/SettingsPage";
import ProfilePage from "../pages/ProfilePage";
import RegisterPage from "../pages/RegisterPage";
import LandingPage from "../pages/LandingPage";
import TeamsPage from "../pages/TeamsPage";
import TeamMembersPage from "../pages/TeamMembersPage";
import "../styles/workspacePages.css";
import NotFoundPage from "../pages/NotFoundPage";

export default function App() {
  return (
    <Routes>
      <Route path={ROUTES.home} element={<LandingPage />} />
      <Route path={ROUTES.register} element={<RegisterPage key="register" />} />
      <Route path={ROUTES.login} element={<RegisterPage key="login" signIn />} />
      <Route element={<AppLayout />}>
        <Route path={ROUTES.teams} element={<TeamsPage />} />
        <Route path={ROUTES.teamMembers} element={<TeamMembersPage />} />
        <Route path={ROUTES.dashboard} element={<DashboardPage />} />
        <Route path={ROUTES.workflows} element={<WorkflowsPage />} />
        <Route path="/workflows/:id" element={<WorkflowPage />} />
        <Route path={ROUTES.settings} element={<SettingsPage />} />
        <Route path={ROUTES.profile} element={<ProfilePage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}
