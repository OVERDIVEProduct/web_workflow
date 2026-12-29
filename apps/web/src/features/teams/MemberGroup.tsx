import { useId, useState, type ReactNode } from 'react';
import { usePreferences } from '../preferences/preferences';
import { t } from '../preferences/translations';

type GroupKind = 'team' | 'outside' | 'personal';
const titles = { team: 's26TeamSource', outside: 's26Outside', personal: 's26Personal' } as const;

export function RemovedMembersLink({ count, scope, onOpen }: {
  count: number; scope: 'board' | 'project'; onOpen: () => void;
}) {
  const { language } = usePreferences();
  if (!count) return null;
  return <div className="s26-removed-link">
    <span>{t(language, scope === 'board' ? 's26RemovedBoardCount' : 's26RemovedProjectCount', { count })}</span>
    <button type="button" className="team-secondary" onClick={onOpen}>{t(language, 's26ViewRemoved')}</button>
  </div>;
}

// Filter first, then render only the visible groups. Search never changes the user's fold preference.
export default function MemberGroup({ kind, count, query, standalone = false, children }: {
  kind: GroupKind;
  count: number;
  query: string;
  standalone?: boolean;
  children: ReactNode;
}) {
  const { language } = usePreferences();
  const id = useId();
  const [expanded, setExpanded] = useState<boolean>();
  const searching = !!query.trim();
  const open = searching || (expanded ?? (standalone || count <= 5));
  if (!count) return null;
  const title = t(language, titles[kind]);
  return <section className="s26-member-group" data-group={kind} data-standalone={standalone}>
    <button type="button" className="s26-group-toggle" aria-expanded={open} aria-controls={id}
      disabled={searching} onClick={() => setExpanded(!open)}>
      <span className="s26-group-title">
        {!searching && <span className="s26-chevron" aria-hidden="true" />}
        {title}
        <small>{t(language, searching ? 's26MatchedCount' : 's26GroupCount', { count })}</small>
      </span>
      {open && <span className="s26-col">{t(language, 's26Role')}</span>}
      {open && !standalone && <span className="s26-col">{t(language, 's26Source')}</span>}
      {!searching && <span className="s26-disclosure">{t(language, open ? 's26Collapse' : 's26Expand')}</span>}
    </button>
    <div id={id} className="s26-group-body" hidden={!open} role="region" aria-label={title}>
      {open && children}
    </div>
  </section>;
}
