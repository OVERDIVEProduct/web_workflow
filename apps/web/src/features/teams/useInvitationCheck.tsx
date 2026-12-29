import { useEffect, useState } from 'react';
import { usePreferences } from '../preferences/preferences';
import { t } from '../preferences/translations';
import { getRegisteredAccountId } from '../profile/api/registrationApi';
import { invitationEmail } from '../workflow/api/boardSharing';
import { checkInvitationEmail } from './teamStore';

type Result = { key: string; status: 'registered' | 'unregistered' | 'error' };

// A check is valid only for the exact account, recipient and invitation scope.
export function useInvitationCheck(scope: 'teams' | 'projects', id: string, address: string) {
  const { language } = usePreferences();
  const [result, setResult] = useState<Result>();
  const email = invitationEmail(address);
  const key = JSON.stringify([scope, id, getRegisteredAccountId(), email]);
  const status = result?.key === key ? result.status : undefined;
  useEffect(() => {
    if (!email || status) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const registered = await checkInvitationEmail(scope, id, email, controller.signal);
        if (!controller.signal.aborted) setResult({ key, status: registered ? 'registered' : 'unregistered' });
      } catch {
        if (!controller.signal.aborted) setResult({ key, status: 'error' });
      }
    }, 600);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [key, email, scope, id, status]);
  useEffect(() => { setResult(undefined); }, [key]);

  const message = !email ? 'validEmailRequired' : status === 'registered' ? 'boardInviteRegistered' :
    status === 'unregistered' ? 'memberEmailUnregistered' : status === 'error' ? 'boardInviteCheckFailed' : 'boardInviteChecking';
  const feedback = address.trim() && <div className="notice" role="status">
    {t(language, message)}
    {status === 'error' && <button type="button" className="team-secondary" onClick={() => setResult(undefined)}>
      {t(language, 'boardInviteCheckAgain')}
    </button>}
  </div>;
  return { ready: status === 'registered', feedback };
}
