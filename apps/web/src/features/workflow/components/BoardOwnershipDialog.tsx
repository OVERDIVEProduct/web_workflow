import { useEffect, useRef, useState } from 'react';
import TeamDialog from '../../teams/TeamDialog';
import { useTeamData } from '../../teams/useTeamData';
import { previewBoardOwnership, moveBoardOwnership, type Board, type OwnershipTarget, type OwnershipPreview } from '../boards';
import { boardScope } from '../boardState';
import { getRegisteredAccountId } from '../../profile/api/registrationApi';
import './boardOwnershipDialog.css';
import { usePreferences } from '../../preferences/preferences';
import { t, type TranslationKey } from '../../preferences/translations';

const matches = (name: string, query: string) => name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());

type Review = { preview: OwnershipPreview; account: string | null | undefined } | { error: string };

const conflictKeys: Record<string, TranslationKey> = {
  MEMBER_UNKNOWN: 'boardMoveMemberUnknown',
  MEMBER_ACCESS: 'boardMoveMemberAccess',
  MEMBER_REMOVED: 'boardMoveMemberRemoved',
  EMAIL_CHANGED: 'boardMoveEmailChanged',
  OLD_INVITE: 'boardMoveOldInvite',
  NEW_TEAM_MEMBER: 'boardMoveNewTeamMember',
  ROLE_MISMATCH: 'boardMoveRoleMismatch',
  BLOCKED_SHARE: 'boardMoveBlockedShare',
  BLOCKED_OWNER: 'boardMoveBlockedOwner',
};

function moveNotice(preview: OwnershipPreview, board: Board): TranslationKey {
  if (preview.target.kind === 'personal') return 'boardMoveToPersonal';
  if (preview.restricted) return 'boardMoveRestricted';
  return (preview.source?.kind ?? boardScope(board)) === 'personal' ? 'boardMoveIntoProject' : 'boardMoveBetweenProjects';
}

export default function BoardOwnershipDialog({ board, onClose }: { board: Board; onClose: () => void }) {
  const { language } = usePreferences();
  const { data, loading, ready, error } = useTeamData();
  const [teamId, setTeamId] = useState('');
  const [projectId, setProjectId] = useState<string | null>();
  const [personalTarget, setPersonalTarget] = useState(false);
  const [teamQuery, setTeamQuery] = useState('');
  const [projectQuery, setProjectQuery] = useState('');
  const [attempt, retry] = useState(0);
  const [review, setReview] = useState<Review>();
  const [moving, setMoving] = useState(false);
  const submitting = useRef(false);
  const reviewGeneration = useRef(0);
  const account = getRegisteredAccountId();

  const projectsByTeam = new Map<string, typeof data.projects>();
  for (const project of data.projects) {
    if (!project.canCreateBoard) continue;
    const group = projectsByTeam.get(project.teamId);
    if (group) group.push(project);
    else projectsByTeam.set(project.teamId, [project]);
  }
  const teams = data.teams.filter(team => projectsByTeam.has(team.id));
  const team = teams.find(item => item.id === teamId);
  const projects = projectsByTeam.get(teamId) ?? [];
  const project = projects.find(item => item.id === projectId);
  const sameLocation = personalTarget ? !board.projectId && !board.directTeamId : Boolean(project && board.projectId === project.id);
  const permitted = personalTarget || Boolean(team && project);
  const shouldCheck = permitted && !sameLocation && ready && !error;

  useEffect(() => {
    if (!shouldCheck) return;
    let current = true;
    const generation = reviewGeneration.current;
    const isCurrent = () => current && generation === reviewGeneration.current;
    const target: OwnershipTarget = personalTarget ? { kind: 'personal' } : { kind: 'project', teamId, projectId: projectId! };
    void previewBoardOwnership(board.id, target).then(
      preview => { if (isCurrent()) setReview({ preview, account }); },
      failure => { if (isCurrent()) setReview({ error: failure instanceof Error ? failure.message : t(language, 'movePermissionCheckFailed') }); },
    );
    return () => { current = false; };
  }, [board.id, teamId, projectId, personalTarget, shouldCheck, attempt, account]);

  function clearReview() {
    reviewGeneration.current++;
    setReview(undefined);
  }

  function selectProject(id: string | null) {
    if (id === projectId && !personalTarget) return;
    clearReview();
    setPersonalTarget(false);
    setProjectId(id);
  }

  const preview = review && 'preview' in review && review.account === account ? review.preview : undefined;
  const issue = review && 'error' in review ? review.error : undefined;
  const checked = Boolean(shouldCheck && preview?.canMove && preview.token &&
    (personalTarget ? preview.target.kind === 'personal' : preview.target.kind === 'project' && preview.target.teamId === teamId && preview.target.projectId === projectId));

  async function move() {
    if (submitting.current) return;
    if (!checked || !preview || getRegisteredAccountId() !== account) throw Error(t(language, 'recheckMovePermission'));
    submitting.current = true;
    setMoving(true);
    try {
      const target: OwnershipTarget = personalTarget ? { kind: 'personal' } : { kind: 'project', teamId, projectId: projectId! };
      await moveBoardOwnership(board.id, target, preview.token);
    } catch (failure) {
      setReview({ error: t(language, 'recheckAndTryAgain') });
      throw failure;
    } finally {
      submitting.current = false;
      setMoving(false);
    }
  }

  const visibleTeams = teams.filter(item => matches(item.name, teamQuery));
  const visibleProjects = projects.filter(item => matches(item.name, projectQuery));
  function choosePersonal() {
    if (personalTarget) return;
    clearReview();
    setPersonalTarget(true);
    setProjectId(undefined);
  }

  return <TeamDialog title={t(language, 'moveBoard')} action={t(language, 'confirmMove')} disabled={!checked || moving} onClose={onClose} onSubmit={move}>
    <div className="ownership-summary"><strong>{board.name}</strong><p>{t(language, 'currentOwnership')}{t(language, boardScope(board) === 'personal' ? 'boardScopePersonal' : boardScope(board) === 'team' ? 'boardScopeTeam' : 'boardScopeProject', { team: board.teamName ?? board.directTeamId ?? t(language, 'boardScopeTeamFallback'), project: board.projectName ?? board.projectId ?? '' })}</p></div>
    <fieldset className="ownership-columns" disabled={moving}>
      <section aria-label={t(language, 'team')}>
        <label>{t(language, 'searchTeams')}<input className="field-control" type="search" value={teamQuery} onChange={event => setTeamQuery(event.target.value)} /></label>
        <div className="ownership-options">
          {!loading && !error && !teams.length && <p>{t(language, 'noTeamsAvailableForMove')}</p>}
          {teams.length > 0 && !visibleTeams.length && <p>{t(language, 'noTeamsMatchSearch')}</p>}
          {visibleTeams.map(item => <button key={item.id} type="button" aria-pressed={teamId === item.id} onClick={() => {
            if (teamId === item.id) return;
            clearReview();
            setPersonalTarget(false);
            setTeamId(item.id);
            setProjectId(undefined);
            setProjectQuery('');
          }}>{item.name}<small>{t(language, 'projectsAvailableToMove', { count: projectsByTeam.get(item.id)?.length ?? 0 })}</small></button>)}
        </div>
      </section>
      <section aria-label={t(language, 'storageLocation')}>
        <label>{t(language, 'searchProjects')}<input className="field-control" type="search" disabled={!team} value={projectQuery} onChange={event => setProjectQuery(event.target.value)} /></label>
        <div className="ownership-options">
          {!team ? <p>{t(language, 'selectTeamFirst')}</p> : <>
            {!projects.length && <p>{t(language, 'noProjectsAvailableForMove')}</p>}
            {projects.length > 0 && !visibleProjects.length && <p>{t(language, 'noProjectsMatchSearch')}</p>}
            {visibleProjects.map(item => <button key={item.id} type="button" aria-pressed={projectId === item.id} onClick={() => selectProject(item.id)}>{item.name}</button>)}
          </>}
        </div>
      </section>
    </fieldset>
    <button type="button" className="team-secondary" aria-pressed={personalTarget} disabled={moving} onClick={choosePersonal}>{t(language, 'moveToUncategorized')}</button>
    <div className="ownership-summary" aria-live="polite">
      {personalTarget ? <p>{t(language, 'destinationUncategorized')}</p> : team && <p>{t(language, 'destinationLabel')}{team.name}{project ? ` / ${project.name}` : `（${t(language, 'selectProjectPrompt')}）`}</p>}
      {moving ? <p>{t(language, 'movingBoard')}</p>
        : loading && !ready ? <p>{t(language, 'loadingDestinations')}</p>
        : error ? <p role="alert">{error}</p>
        : sameLocation ? <p>{t(language, 'boardAlreadyAtLocation')}</p>
        : !shouldCheck ? <p>{t(language, 'selectDestination')}</p>
        : issue ? <><p role="alert">{issue}</p><button type="button" className="team-secondary" onClick={() => { clearReview(); retry(value => value + 1); }}>{t(language, 'recheck')}</button></>
        : !preview ? <p>{t(language, 'checkingMovePermission')}</p>
        : checked ? <>
          <p>{t(language, moveNotice(preview, board))}</p>
          {preview.automation && <p><strong>{t(language, preview.automation === 'scheduleTrigger' ? 'boardMoveSchedule' : 'boardMoveWebhook')}</strong></p>}
        </> : <>
          <p role="alert">{t(language, preview.conflicts.length ? 'boardMoveConflict' : 'recheckMovePermission')}</p>
          {preview.conflicts.length > 0 && <ul>{preview.conflicts.map(({ email, code, reason }, index) =>
            <li key={index}>{email}{email && (language === 'en' ? ': ' : '：')}{code && conflictKeys[code] ? t(language, conflictKeys[code]) : reason}</li>
          )}</ul>}
        </>}
    </div>
  </TeamDialog>;
}
