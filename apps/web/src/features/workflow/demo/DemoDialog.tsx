import {useEffect, useId, useRef, useState, type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import {X} from 'lucide-react';
import {usePreferences} from '../../preferences/preferences';
import {t, type TranslationKey} from '../../preferences/translations';
import {demoError} from './demoLibrary';

export type DemoTask = (work: () => Promise<void>) => Promise<void>;
export function useDemoTask() {
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<TranslationKey>();
  const perform: DemoTask = async work => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setFailure(undefined);
    try { await work(); }
    catch (error) { setFailure(demoError(error)); }
    finally { lock.current = false; setBusy(false); }
  };
  return {busy, failure, perform};
}

export function DemoDialog({title, busy, failure, children, close}: {
  title: string; busy: boolean; failure?: TranslationKey; children: ReactNode; close: () => void;
}) {
  const {language} = usePreferences();
  const headingId = useId();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    const prior = document.activeElement;
    dialog.showModal();
    dialog.querySelector<HTMLElement>('[data-autofocus], [autofocus]')?.focus();
    return () => {
      dialog.close();
      if (prior instanceof HTMLElement && prior.isConnected) prior.focus({preventScroll:true});
    };
  }, []);
  return createPortal(<dialog ref={ref} className="demo-dialog" aria-labelledby={headingId}
    onCancel={event => {event.preventDefault(); event.stopPropagation(); if (!busy) close();}}
    onKeyDown={event => event.stopPropagation()} onPointerDown={event => event.stopPropagation()}
    onClick={event => {event.stopPropagation(); if (event.target === event.currentTarget && !busy) close();}}>
    <div className="demo-dialog-inner">
      <header><h2 id={headingId}>{title}</h2>
        <button type="button" className="icon-control" aria-label={t(language,'close')} disabled={busy} onClick={close}><X size={19}/></button>
      </header>
      {failure && <p className="demo-alert" role="alert">{t(language,failure)}</p>}
      <fieldset disabled={busy} aria-busy={busy} className="demo-dialog-content">{children}</fieldset>
    </div>
  </dialog>, document.body);
}
