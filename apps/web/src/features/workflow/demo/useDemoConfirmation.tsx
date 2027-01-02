import {useCallback, useEffect, useRef, useState} from 'react';
import {usePreferences} from '../../preferences/preferences';
import {t} from '../../preferences/translations';
import {DemoDialog} from './DemoDialog';
import './demo.css';

export type DemoConfirmation = (message: string, signal?: AbortSignal) => Promise<boolean>;
type Request = {message: string; finish: (accepted: boolean) => void};

// Keep the caller suspended until a choice is made; unmounting cancels the action.
export function useDemoConfirmation() {
  const {language} = usePreferences();
  const [request, setRequest] = useState<Request>();
  const pending = useRef<Request | undefined>(undefined);
  useEffect(() => () => pending.current?.finish(false), []);
  const confirm = useCallback<DemoConfirmation>((message, signal) => {
    if (signal?.aborted || pending.current) return Promise.resolve(false);
    return new Promise<boolean>(resolve => {
      const abort = () => item.finish(false);
      const item: Request = {message, finish: accepted => {
        if (pending.current !== item) return;
        signal?.removeEventListener('abort', abort);
        pending.current = undefined;
        setRequest(undefined);
        resolve(accepted);
      }};
      pending.current = item;
      signal?.addEventListener('abort', abort, {once:true});
      setRequest(item);
    });
  }, []);
  return {confirm, confirmation: request && <DemoDialog title={t(language,'demoConfirmTitle')}
    busy={false} close={() => request.finish(false)}>
    <p style={{overflowWrap:'anywhere'}}>{request.message}</p>
    <div className="demo-footer">
      <button type="button" data-autofocus className="demo-button" onClick={() => request.finish(false)}>{t(language,'cancel')}</button>
      <button type="button" className="primary-button" onClick={() => request.finish(true)}>{t(language,'demoConfirmAction')}</button>
    </div>
  </DemoDialog>};
}
