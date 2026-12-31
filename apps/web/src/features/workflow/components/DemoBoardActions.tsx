import {useEffect, useRef, useState} from 'react';
import {useNavigate} from 'react-router';
import {ROUTES} from '../../../app/routes';
import {usePreferences} from '../../preferences/preferences';
import {t} from '../../preferences/translations';
import {getBoardSession} from '../api/anonymousSession';
import {canSaveDemo} from '../api/demoRooms';
import {exportBoardJson} from '../api/boardTransfer';
import {BoardTransferError} from '../api/boardTransferFeedback';
import {importBoardJsonToServer} from '../api/workflowApi';
import {saveBoard} from '../boards';
import {draftPath, newDraft} from '../demo/demoLibrary';
import {useDemoControls} from '../demo/DemoContext';
import {DemoDialog, useDemoTask} from '../demo/DemoDialog';
import {DemoLibraryDialog} from '../demo/DemoLibraryDialog';
import {DemoShareDialog} from '../demo/DemoShareDialog';
import type {WorkflowDocument} from '../types/workflow';

export type DemoActions = {
  workflowId: string;
  ready: boolean;
  textDraft?: boolean;
  connected?: boolean;
  canWrite: boolean;
  busy: boolean;
  saved: 'pending' | 'saved' | 'error';
  member?: boolean;
  flush: () => Promise<WorkflowDocument | null>;
  restore: () => void;
  onImport: () => void;
  onExport: () => void;
};
export type DemoOperations = DemoActions & {
  snapshot: () => Promise<WorkflowDocument>;
  leave: () => Promise<void>;
};
const pendingSave = 'overdrive:demo:resume-copy';

export function DemoBoardActions(props: DemoActions) {
  const {language} = usePreferences();
  const {room, open, panel, manage} = useDemoControls();
  const {ready, busy, canWrite, flush, workflowId, saved} = props;
  const [resumeName, setResumeName] = useState('');
  const allowed = canSaveDemo(room);
  const {perform, failure} = useDemoTask();
  useEffect(() => {
    if (!ready || !allowed) return;
    try {
      const intent = JSON.parse(sessionStorage.getItem(pendingSave) ?? 'null');
      if (!intent || intent.id !== workflowId) return;
      sessionStorage.removeItem(pendingSave);
      if (intent.until > Date.now()) {
        setResumeName(intent.name);
        open('account');
      }
    } catch { /* Returning to the saved draft remains possible without the prompt. */ }
  }, [ready, allowed, workflowId, open]);
  const snapshot = async () => {
    if (!ready || !allowed) throw new BoardTransferError('transferSavePending');
    if (room?.role === 'editor') {
      const current = await manage({action:'state'});
      if (!current || !canSaveDemo(current)) throw new BoardTransferError('transferPermissionChanged');
    }
    const graph = await flush();
    if (!graph) throw new BoardTransferError('transferSavePending');
    return graph;
  };
  const leave = async () => {
    if (busy || !ready) throw new BoardTransferError('transferSavePending');
    if (allowed) await snapshot();
  };
  const actions = {...props, snapshot, leave};
  const status = props.textDraft ? canWrite ? 'editorTextDraft' : 'editorReadOnlyDraft'
    : room && !props.connected ? 'editorRoomOffline'
    : !allowed ? 'demoNoCopy'
    : saved === 'error' ? 'editorLocalError'
    : saved === 'pending' ? 'editorLocalSaving'
    : room ? 'editorRoomConnected' : 'editorLocalSaved';
  return <>
    <div className="editor-durability-status" data-saved={allowed && ready && saved==='saved'}>
      <span role="status">{t(language,status)}</span>
      {allowed && canWrite && <button type="button" disabled={!ready}
        onClick={()=>void perform(async()=>{await snapshot();})}>{t(language,'editorSaveShortcut')}</button>}
      {allowed && <button type="button" disabled={!ready || busy} onClick={()=>open('account')}>
        {t(language,'editorAccountCopy')}
      </button>}
      {room && <RoomTimer expiresAt={room.expiresAt} />}
      {failure && <span role="alert">{t(language,failure)}</span>}
    </div>
    {panel === 'library' && <DemoLibraryDialog {...actions}/>}
    {panel === 'share' && <DemoShareDialog {...actions}/>}
    {(panel === 'account' || panel === 'copy') && allowed &&
      <SaveDialog key={panel} {...actions} account={panel === 'account'} initial={resumeName}/>}
  </>;
}

function RoomTimer({expiresAt}: {expiresAt: number}) {
  const {language} = usePreferences();
  const {open} = useDemoControls();
  const [now, setNow] = useState(Date.now);
  const seconds = Math.max(0,Math.ceil((expiresAt-now)/1000));
  const near = seconds <= 900;
  const warning = seconds <= 60 ? 1 : seconds <= 300 ? 5 : near ? 15 : 0;
  useEffect(()=>{
    const timer = setInterval(()=>setNow(Date.now()),near ? 1000 : 15000);
    return ()=>clearInterval(timer);
  },[near]);
  const clock = Math.floor(seconds/60) + ':' + String(seconds%60).padStart(2,'0');
  return <button className="demo-countdown" data-warning={warning} type="button" onClick={()=>open('share')}>
    <span aria-live="polite">{warning ? t(language,'demoDue',{minutes:warning}) : t(language,'expiresAt')}</span>
    {' '}<time>{clock}</time>
  </button>;
}

function SaveDialog({initial, account, snapshot, ready, busy: running, workflowId, member}: DemoOperations & {account:boolean; initial:string}) {
  const {language} = usePreferences();
  const {room, name, open} = useDemoControls();
  const navigate = useNavigate();
  const {perform,busy,failure} = useDemoTask();
  const [boardName,setName] = useState((account && initial || t(language,account?'demoAccountName':'demoCopyName',{name})).slice(0,120));
  const [identity, setIdentity] = useState<string | null>();
  const [checking, setChecking] = useState(account);
  const active = useRef(false);
  useEffect(()=>{
    active.current = true;
    if (account) {
      setChecking(true);
      void getBoardSession().then(session=>{
        if (active.current) setIdentity(session.kind==='member' && session.personal ? session.principalId ?? null : null);
      }).catch(()=>{ if(active.current) setIdentity(null); })
        .finally(()=>{if(active.current)setChecking(false);});
    }
    return ()=>{active.current=false;};
  },[account,member]);
  const label = t(language, account ? 'editorAccountCopy' : 'editorLocalCopy');
  const disabled = !ready || running || checking || !boardName.trim();
  function signIn(route: string){
    void perform(async()=>{
      const source = await snapshot();
      // A temporary room may expire while the user completes sign-in.
      const id = room ? await newDraft(name, source) : workflowId;
      if (!active.current) return;
      sessionStorage.setItem(pendingSave, JSON.stringify({id, name:boardName.trim(), until:Date.now()+3600000}));
      navigate(route+'?'+new URLSearchParams({returnTo:draftPath(id)}));
    });
  }
  function submit() {
    void perform(async()=>{
      const source = await snapshot();
      const value = boardName.trim();
      if (!account) {
        const id = await newDraft(value,source);
        if (active.current) navigate(draftPath(id));
        return;
      }
      const current = await getBoardSession();
      if (!active.current) return;
      if (!identity || current.kind !== 'member' || !current.personal || current.principalId !== identity) {
        setIdentity(null);
        throw new BoardTransferError('transferSessionExpired');
      }
      const document = exportBoardJson({boardName:value, graph:source, includePinnedData:false});
      const {boardId} = await importBoardJsonToServer(undefined,document);
      if (!active.current) return;
      saveBoard({id:boardId,name:value,owner:'self',accessRole:'owner',storage:'server',
        isMine:true,isDirectShare:false,canMove:true,createdAt:Date.now()});
      navigate(ROUTES.workflow(boardId));
    });
  }
  return <DemoDialog title={label} close={()=>open(null)} busy={busy} failure={failure}>
    <form onSubmit={event=>{event.preventDefault();if (!disabled) {
      if (account && !identity) signIn(ROUTES.login);
      else submit();
    }}}>
      <label>{t(language,'boardName')}
        <input required value={boardName} maxLength={120} onChange={event=>setName(event.target.value)}/>
      </label>
      {account ? <>
        <p>{t(language,'demoAccountCopyInfo')}</p>
        <p className="demo-note">{t(language,'demoAccountLimits')}</p>
        {!checking && !identity && <p>{t(language,'demoResumeLogin')}</p>}
      </> : <p>{t(language,'demoLocalCopyInfo')}</p>}
      <div className="demo-footer">
        <button className="demo-button" type="button" onClick={()=>open(null)}>{t(language,'cancel')}</button>
        {account && !identity && !checking && <button className="demo-button" type="button" disabled={disabled}
          onClick={()=>signIn(ROUTES.register)}>{t(language,'landingRegister')}</button>}
        <button className="primary-button" type="submit" disabled={disabled}>
          {busy||checking?t(language,'processing'):account&&!identity?t(language,'landingLogin'):label}
        </button>
      </div>
    </form>
  </DemoDialog>;
}
