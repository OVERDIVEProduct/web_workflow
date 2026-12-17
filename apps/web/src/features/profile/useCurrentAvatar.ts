import { useEffect, useState } from 'react';
import { accountAvatarVersionKey, accountChanged, getRegisteredAccountId } from './api/registrationApi';
import { apiBaseUrl } from './api/apiBase';
import { boardSessionChanged, currentBoardSession } from '../workflow/api/anonymousSession';
import { guestAvatarIdentity, type AvatarKind } from './defaultAvatar';

export function currentAvatarIdentity(): { kind: AvatarKind; identity: string } {
  const account = getRegisteredAccountId();
  if (account) return { kind: 'member', identity: account };
  return { kind: 'guest', identity: currentBoardSession()?.principalId || guestAvatarIdentity() };
}

export function useCurrentAvatar() {
  const [, update] = useState(0);
  useEffect(() => {
    const refresh = () => update(value => value + 1);
    window.addEventListener(accountChanged, refresh);
    window.addEventListener(boardSessionChanged, refresh);
    window.addEventListener('storage', refresh);
    return () => {
      window.removeEventListener(accountChanged, refresh);
      window.removeEventListener(boardSessionChanged, refresh);
      window.removeEventListener('storage', refresh);
    };
  }, []);
  const user = currentAvatarIdentity();
  const version = user.kind === 'member' ? localStorage.getItem(accountAvatarVersionKey) : null;
  return { ...user, src: version ? `${apiBaseUrl}/api/account/avatar?v=${encodeURIComponent(version)}` : undefined };
}
