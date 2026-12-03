import type { ReactNode } from 'react';
import type { Project, Team } from './teamStore';
import TeamDialog from './TeamDialog';

/** Shared project edit dialog shell; both team views submit through their existing store flow. */
export default function ProjectEditDialog({ project, teams, onClose, onSubmit, children }: {
  project: Project;
  teams: Team[];
  onClose: () => void;
  onSubmit: (form: FormData) => void | Promise<void>;
  children?: ReactNode;
}) {
  return <TeamDialog title="編輯專案" action="儲存" onClose={onClose} onSubmit={onSubmit}>
    <label>團隊名稱<select name="teamId" className="field-control" required defaultValue={project.teamId}>
      {teams.map(team => <option key={team.id} value={team.id}>{team.name}</option>)}
    </select></label>
    <label>專案擁有者（選填）<select name="ownerEmail" className="field-control" defaultValue={project.ownerEmail ?? ''}>
      <option value="">尚未指派</option>{teams.flatMap(team => team.members.map(member => <option key={`${team.id}:${member.email}`} value={member.email}>{team.name} · {member.name || member.email}（{member.email}）</option>))}
    </select></label>
    <label>專案名稱<input className="field-control" name="name" required maxLength={80} defaultValue={project.name} /></label>
    <label>專案簡述（非必填）<textarea className="field-control team-textarea" name="description" maxLength={400} defaultValue={project.description} /></label>
    {children}
  </TeamDialog>;
}
