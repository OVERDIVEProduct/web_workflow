import { useEffect, useState } from 'react';
import { getTeamInvitations, invalidateTeamManagement, readTeamData, refreshTeamData, resetTeamData, teamDataChanged, teamStatus, type Team, type TeamInvitation } from './teamStore.ts';
export function useTeamData() {
  const [revision,render]=useState(0);
  useEffect(()=>{
    const update=()=>render(n=>n+1);
    window.addEventListener(teamDataChanged,update);
    void refreshTeamData();
    const focus=()=>{void refreshTeamData();};
    window.addEventListener('focus',focus);
    return()=>{window.removeEventListener(teamDataChanged,update);window.removeEventListener('focus',focus);};
  },[]);
  // Before the first store notification this render can still contain the
  // previous page's roster. Wait for the refresh before reading invitations.
  return {data:readTeamData(),...teamStatus(),initializing:revision === 0};
}

// Expiration itself does not emit a metadata event. Re-render at the next
// deadline, including for an inbox or confirmation left open in another tab.
export function usePendingTeamInvitations<T extends Pick<TeamInvitation, 'status' | 'expiresAt'>>(invitations: T[] = []) {
  return useUnexpiredInvitations(invitations.filter(item => item.status === 'pending'));
}

export function useUnexpiredInvitations<T extends {expiresAt?: string | null}>(invitations: T[]) {
  const [tick, render] = useState(0);
  const now = Date.now();
  const pending = invitations.filter(item => !item.expiresAt || Date.parse(item.expiresAt) > now);
  const next = pending.reduce((time, item) => item.expiresAt ? Math.min(time, Date.parse(item.expiresAt)) : time, Infinity);
  useEffect(() => {
    if (!Number.isFinite(next)) return;
    const timer = window.setTimeout(() => render(n => n + 1), Math.min(2_147_483_647, next - Date.now() + 1));
    return () => window.clearTimeout(timer);
  }, [next, tick]);
  return pending;
}

export function useTeamManagement(team: Team, loading: boolean, onAccessLost: () => void) {
  // Publish each roster together with a subsequent manager-only invitation read.
  // Do not combine a new roster with an old set of revoke buttons.
  const [snapshot, setSnapshot] = useState({ members: team.members, invitations: [] as TeamInvitation[] });
  const [failed, setFailed] = useState(false);
  const [checking, setChecking] = useState(false);
  const [unconfirmed, setUnconfirmed] = useState(false);
  useEffect(() => {
    if (loading) return;
    let active = true;
    setChecking(true);
    void getTeamInvitations(team.id).then(invitations => {
      if (!active) return;
      setSnapshot({ members: team.members, invitations });
      setFailed(false);
      setUnconfirmed(false);
    }).catch(issue => {
      if (!active) return;
      if (issue.status === 401) {
        resetTeamData(issue.message);
      } else if (issue.status === 403 || issue.status === 404) {
        invalidateTeamManagement(team, issue.status);
        onAccessLost();
      } else {
        setFailed(true);
      }
    }).finally(() => { if (active) setChecking(false); });
    return () => { active = false; };
  }, [team, loading, onAccessLost]);

  // AppLayout already refreshes the store on metadata, focus and visibility
  // changes. Cover missed events only while the management page is visible.
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refreshTeamData();
    }, 30_000);
    return () => window.clearInterval(timer);
  }, []);
  return {
    members: snapshot.members,
    invitations: usePendingTeamInvitations(snapshot.invitations),
    failed, unconfirmed, setUnconfirmed, checking: loading || checking,
  };
}
