import { usePageTitle } from '../app/PageTitles';
import { useCallback } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { ROUTES, type TeamRouteState } from '../app/routes';
import PageTitle from '../components/ui/PageTitle';
import { usePreferences } from '../features/preferences/preferences';
import { t } from '../features/preferences/translations';
import { getRegisteredAccountId } from '../features/profile/api/registrationApi';
import TeamMembersEditor from '../features/teams/TeamMembersEditor';
import { refreshTeamData } from '../features/teams/teamStore';
import { useTeamData } from '../features/teams/useTeamData';

export default function TeamMembersPage() {
  const { language } = usePreferences();
  const { teamId } = useParams();
  const navigate = useNavigate();
  const returnState = useLocation().state as TeamRouteState | null;
  const search = returnState?.teamOverview?.search ?? '';
  const returnToTeams = useCallback(() => {
    navigate({ pathname: ROUTES.teams, search }, { state: returnState, replace: true });
  }, [navigate, returnState, search]);
  const { data, initializing, loading, ready, error } = useTeamData();
  const team = data.teams.find(item => item.id === teamId);
  usePageTitle('pageTitleMembers', team?.name);
  const accountId = getRegisteredAccountId();

  if (initializing || (!team && !ready && loading)) {
    return <div className="page-container"><p role="status">{t(language, 'loadingTeams')}</p></div>;
  }
  return <div className="page-container">
    <PageTitle title={t(language, 'teamMemberManagement')} subtitle={team?.name}
      back={<Link to={{ pathname: ROUTES.teams, search }} state={returnState}>{t(language, 'backToTeamManagement')}</Link>} />
    {team?.canManage
      ? <TeamMembersEditor key={`${accountId}:${team.id}`} team={team} loading={loading}
          refreshFailed={Boolean(error)} onAccessLost={returnToTeams} />
      : !team && error
        ? <p role="alert">{t(language, 'teamQueryFailed')}{' '}
            <button type="button" className="team-secondary" disabled={loading} onClick={() => void refreshTeamData(true)}>{t(language, 'retry')}</button>
          </p>
        : <p role="alert">{t(language, team ? 'noTeamMemberManagementPermission' : 'teamNotFound')}</p>}
  </div>;
}
