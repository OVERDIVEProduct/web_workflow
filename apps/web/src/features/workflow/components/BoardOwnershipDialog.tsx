import { useState } from 'react';
import TeamDialog from '../../teams/TeamDialog';
import { useTeamData } from '../../teams/useTeamData';
import { previewBoardOwnership, moveBoardOwnership, type Board, type OwnershipTarget, type OwnershipPreview } from '../boards';
import { boardScopeLabel } from '../boardState';
import { getRegisteredAccountId } from '../../profile/api/registrationApi';

export default function BoardOwnershipDialog({board,onClose}:{board:Board;onClose:()=>void}) {
  const {data,loading,error}=useTeamData();
  const [kind,setKind]=useState<'team'|'project'>('team');
  const [teamId,setTeamId]=useState('');const [projectId,setProjectId]=useState('');
  const [preview,setPreview]=useState<OwnershipPreview>(); const [busy,setBusy]=useState(false); const [issue,setIssue]=useState('');
  const account=getRegisteredAccountId();
  const teams=data.teams.filter(t=>kind==='project'?data.projects.some(p=>p.teamId===t.id&&p.canCreateBoard):t.ownerUserId===account||t.canManage||t.members.some(m=>m.userId===account&&['擁有者','編輯者','管理員','owner','admin','editor','member','成員'].includes(m.rawRole??m.role)));
  const projects=data.projects.filter(p=>p.teamId===teamId&&p.canCreateBoard);
  const target:OwnershipTarget={kind,teamId,...(kind==='project'?{projectId}:{})};
  const valid=teams.some(t=>t.id===teamId)&&(kind==='project'?projects.some(p=>p.id===projectId)&&board.projectId!==projectId:board.directTeamId!==teamId);
  const reset=()=>{setPreview(undefined);setIssue('');};
  async function inspect(){setBusy(true);reset();try{setPreview(await previewBoardOwnership(board.id,target));}catch(e){setIssue(e instanceof Error?e.message:'預覽失敗。');}finally{setBusy(false);}}
  return <TeamDialog title="編輯白板歸屬" action="確認移動" disabled={!valid||busy||!preview?.canMove} onClose={onClose} onSubmit={async()=>{if(!preview?.canMove||!valid)throw Error('請先取得有效移動預覽。');try{await moveBoardOwnership(board.id,target,preview.token);}catch(e){reset();throw e;}}}>
    <p>白板：{board.name}</p><p>目前歸屬：{boardScopeLabel(board)}</p>
    <label>移動至<select className="field-control" value={kind} disabled={busy} onChange={e=>{setKind(e.target.value as 'team'|'project');setTeamId('');setProjectId('');reset();}}><option value="team">團隊白板</option><option value="project">專案白板</option></select></label>
    {(board.projectId||board.directTeamId)&&<p>團隊及專案白板禁止移回未分類。</p>}
    <label>選擇團隊<select className="field-control" value={teamId} disabled={busy} onChange={e=>{setTeamId(e.target.value);setProjectId('');reset();}}><option value="">請選擇團隊</option>{teams.map(t=><option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
    {kind==='project'&&<label>選擇專案<select className="field-control" value={projectId} disabled={busy} onChange={e=>{setProjectId(e.target.value);reset();}}><option value="">請選擇專案</option>{projects.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>}
    {loading&&<p role="status">載入合法目標…</p>}{error&&<p role="alert">{error}</p>}
    <button type="button" className="team-secondary" disabled={!valid||busy} onClick={()=>void inspect()}>{busy?'正在驗證…':'預覽移動影響'}</button>
    {issue&&<p role="alert">{issue}</p>}
    {preview&&<section aria-label="移動影響"><p>{preview.notice}</p><p>白板 ID、Workflow、Yjs、留言與收藏不變。</p><p>指定成員 {preview.retained.allowed} 筆，覆寫 {preview.retained.overrides} 筆，邀請／直接分享 {preview.retained.invites} 筆。</p>{preview.conflicts.length>0?<><p role="alert">請先處理以下權限衝突：</p><ul>{preview.conflicts.map((c,i)=><li key={i}>{c.email}：{c.reason}</li>)}</ul></>:<p>目前沒有既有分享衝突；確認時將重新驗證。</p>}</section>}
  </TeamDialog>;
}
