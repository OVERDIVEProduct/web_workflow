import { useSyncExternalStore } from 'react';

export type SessionAccount = { id: string; email: string; displayName: string };
export type AccountSession = { status: 'loading' | 'unavailable' | 'guest' } | { status: 'member'; profile: SessionAccount };

// Only server responses populate this memory store. A reload starts unconfirmed.
let current: AccountSession = { status: 'loading' };
let revision = 0;
const listeners = new Set<() => void>();
export const getAccountSession = () => current;
export const accountSessionRevision = () => revision;
export function advanceAccountSessionRevision() { return ++revision; }
function publish(next: AccountSession) {
  current = next;
  listeners.forEach(listener => listener());
}
export function confirmAccountSession(profile: SessionAccount | null) {
  const previousId = current.status === 'member' ? current.profile.id : null;
  if (previousId !== (profile?.id ?? null)) revision++;
  publish(profile ? { status: 'member', profile } : { status: 'guest' });
}
export function markAccountSessionUnavailable(expectedRevision: number) {
  if (revision === expectedRevision) publish({ status: 'unavailable' });
}
export function invalidateAccountSession() {
  revision++;
  publish({ status: 'loading' });
}
export function useAccountSession() {
  return useSyncExternalStore(listener => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }, getAccountSession, getAccountSession);
}
