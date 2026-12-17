import { useEffect, useRef, useState } from 'react';
import TeamDialog from '../../teams/TeamDialog';
import { useTeamData } from '../../teams/useTeamData';
import { previewBoardOwnership, moveBoardOwnership, type Board, type OwnershipTarget, type OwnershipPreview } from '../boards';
import { boardScopeLabel } from '../boardState';
import { getRegisteredAccountId } from '../../profile/api/registrationApi';
import './boardOwnershipDialog.css';

const teamBoardRoles = ['擁有者', '編輯者', '管理員', 'owner', 'admin', 'editor', 'member', '成員'];
const matches = (name: string, query: string) => name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());
const direct = '直接放入團隊';

type Review = { preview: OwnershipPreview; account: string | null | undefined } | { error: string };

export default function BoardOwnershipDialog({ board, onClose }: { board: Board; onClose: () => void }) {
  const { data, loading, ready, error } = useTeamData();
  const [teamId, setTeamId] = useState('');
  const [projectId, setProjectId] = useState<string | null>();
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
  const directTeams = new Set(data.teams.filter(team => team.ownerUserId === account || team.canManage ||
    team.members.some(member => member.userId === account && teamBoardRoles.includes(member.rawRole ?? member.role))).map(team => team.id));
  const teams = data.teams.filter(team => projectsByTeam.has(team.id) || directTeams.has(team.id));
  const team = teams.find(item => item.id === teamId);
  const projects = projectsByTeam.get(teamId) ?? [];
  const project = projects.find(item => item.id === projectId);
  const sameLocation = projectId === null ? board.directTeamId === teamId : Boolean(project && board.projectId === project.id);
  const canPlaceDirectly = directTeams.has(teamId);
  const permitted = Boolean(team && (projectId === null ? canPlaceDirectly : project));
  const shouldCheck = permitted && !sameLocation && ready && !error;

  useEffect(() => {
    if (!shouldCheck) return;
    let current = true;
    const generation = reviewGeneration.current;
    const isCurrent = () => current && generation === reviewGeneration.current;
    const target: OwnershipTarget = projectId
      ? { kind: 'project', teamId, projectId }
      : { kind: 'team', teamId };
    void previewBoardOwnership(board.id, target).then(
      preview => { if (isCurrent()) setReview({ preview, account }); },
      failure => { if (isCurrent()) setReview({ error: failure instanceof Error ? failure.message : '無法檢查移動權限。' }); },
    );
    return () => { current = false; };
  }, [board.id, teamId, projectId, shouldCheck, attempt, account]);

  function clearReview() {
    reviewGeneration.current++;
    setReview(undefined);
  }

  function selectProject(id: string | null) {
    if (id === projectId) return;
    clearReview();
    setProjectId(id);
  }

  const preview = review && 'preview' in review && review.account === account ? review.preview : undefined;
  const issue = review && 'error' in review ? review.error : undefined;
  const checked = Boolean(shouldCheck && preview?.canMove && preview.token &&
    preview.target.teamId === teamId &&
    (projectId === null ? preview.target.kind === 'team' : preview.target.projectId === projectId));

  async function move() {
    if (submitting.current) return;
    if (!checked || !preview || getRegisteredAccountId() !== account) throw Error('請重新檢查移動權限。');
    submitting.current = true;
    setMoving(true);
    try {
      const target: OwnershipTarget = projectId ? { kind: 'project', teamId, projectId } : { kind: 'team', teamId };
      await moveBoardOwnership(board.id, target, preview.token);
    } catch (failure) {
      setReview({ error: '請重新檢查後再試一次。' });
      throw failure;
    } finally {
      submitting.current = false;
      setMoving(false);
    }
  }

  const visibleTeams = teams.filter(item => matches(item.name, teamQuery));
  const visibleProjects = projects.filter(item => matches(item.name, projectQuery));

  return <TeamDialog title="移動白板" action="確認移動" disabled={!checked || moving} onClose={onClose} onSubmit={move}>
    <div className="ownership-summary"><strong>{board.name}</strong><p>目前歸屬：{boardScopeLabel(board)}</p></div>
    <fieldset className="ownership-columns" disabled={moving}>
      <section aria-label="團隊">
        <label>搜尋團隊<input className="field-control" type="search" value={teamQuery} onChange={event => setTeamQuery(event.target.value)} /></label>
        <div className="ownership-options">
          {!loading && !error && !teams.length && <p>沒有可移入的團隊。</p>}
          {teams.length > 0 && !visibleTeams.length && <p>找不到符合搜尋的團隊。</p>}
          {visibleTeams.map(item => <button key={item.id} type="button" aria-pressed={teamId === item.id} onClick={() => {
            if (teamId === item.id) return;
            clearReview();
            setTeamId(item.id);
            setProjectId(undefined);
            setProjectQuery('');
          }}>{item.name}<small>可移入 {projectsByTeam.get(item.id)?.length ?? 0} 個專案</small></button>)}
        </div>
      </section>
      <section aria-label="存放位置">
        <label>搜尋專案<input className="field-control" type="search" disabled={!team} value={projectQuery} onChange={event => setProjectQuery(event.target.value)} /></label>
        <div className="ownership-options">
          {!team ? <p>請先選擇團隊。</p> : <>
            <button type="button" aria-pressed={projectId === null} disabled={!canPlaceDirectly} onClick={() => selectProject(null)}>{direct}</button>
            {!canPlaceDirectly && <p>您沒有直接移入此團隊的權限。</p>}
            {!projects.length && <p>{canPlaceDirectly ? '此團隊沒有可移入的專案，可以直接放入團隊。' : '此團隊沒有可移入的專案。'}</p>}
            {projects.length > 0 && !visibleProjects.length && <p>找不到符合搜尋的專案。</p>}
            {visibleProjects.map(item => <button key={item.id} type="button" aria-pressed={projectId === item.id} onClick={() => selectProject(item.id)}>{item.name}</button>)}
          </>}
        </div>
      </section>
    </fieldset>
    <div className="ownership-summary" aria-live="polite">
      {team && <p>移動後位置：{team.name}{projectId === null ? ` / ${direct}` : project ? ` / ${project.name}` : '（請選擇存放位置）'}</p>}
      {moving ? <p>正在移動白板…</p>
        : loading && !ready ? <p>正在載入可移入的位置…</p>
        : error ? <p role="alert">{error}</p>
        : sameLocation ? <p>白板已位於此位置。</p>
        : !shouldCheck ? <p>請選擇可移入的存放位置。</p>
        : issue ? <><p role="alert">{issue}</p><button type="button" className="team-secondary" onClick={() => { clearReview(); retry(value => value + 1); }}>重新檢查</button></>
        : !preview ? <p>正在檢查移動權限…</p>
        : <><p>{checked ? '權限檢查通過。' : '無法移動，請先處理權限問題。'}</p><p>{preview.notice}</p>
          {preview.conflicts.length > 0 && <ul>{preview.conflicts.map((conflict, index) => <li key={index}>{conflict.email}：{conflict.reason}</li>)}</ul>}
        </>}
    </div>
  </TeamDialog>;
}
