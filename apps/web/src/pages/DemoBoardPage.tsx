import {useCallback, useEffect, useRef, useState} from 'react';
import {ArrowLeft, ChevronDown, CircleHelp, X} from 'lucide-react';
import {Link, useLocation, useNavigate, useParams, useSearchParams} from 'react-router';
import {ROUTES} from '../app/routes';
import {usePageTitle} from '../app/PageTitles';
import {usePreferences} from '../features/preferences/preferences';
import {t, type TranslationKey} from '../features/preferences/translations';
import {
  DemoRoomError, joinDemoRoom, manageDemoRoom,
  type DemoRole, type DemoRoom, type DemoRoomAction,
} from '../features/workflow/api/demoRooms';
import {DemoContext, type DemoPanel} from '../features/workflow/demo/DemoContext';
import {DemoDialog} from '../features/workflow/demo/DemoDialog';
import {
  allRooms, demoError, draftInfo, draftPath, endRoom, namedDraft, recoverRoom, rememberDraft,
  rememberRoom, roomAccess, roomPath, validDraftId, validRoomId, type RoomInfo,
} from '../features/workflow/demo/demoLibrary';
import WorkflowEditor from '../features/workflow/components/WorkflowEditor';
import {readLocalDocument} from '../features/workflow/localBoardStore';
import '../features/workflow/demo/demo.css';

export default function DemoBoardPage() {
  const {roomId, draftId} = useParams();
  const [search] = useSearchParams();
  const token = search.get('token');
  const requested = search.get('as');
  const role = requested === 'viewer' || requested === 'owner' || requested === 'editor' ? requested : undefined;
  // Changing routes or capabilities must discard the prior room and provider.
  return <DemoBoardContent key={JSON.stringify([roomId,draftId,token,role])}
    roomId={roomId} draftId={draftId} token={token} role={role} />;
}

function DemoBoardContent({roomId, draftId, token, role}: {
  roomId?: string; draftId?: string; token: string | null; role?: DemoRole;
}) {
  const {language} = usePreferences();
  const {state} = useLocation();
  const navigate = useNavigate();
  const [room, setRoom] = useState<DemoRoom>();
  const [error, setError] = useState<TranslationKey>();
  const [backup, setBackup] = useState<RoomInfo>();
  const [ready, setReady] = useState(false);
  const [header, setHeader] = useState<HTMLDivElement | null>(null);
  const [panel, open] = useState<DemoPanel>(state?.newRoom ? 'share' : null);
  const [shareRole, setShareRole] = useState<'editor'|'viewer'>(state?.shareRole === 'editor' ? 'editor' : 'viewer');
  const [name, rename] = useState('');
  const [retry, setRetry] = useState(0);
  const [busy, setBusy] = useState(false);
  const [offline, setOffline] = useState(false);
  const sequence = useRef(0);
  const joining = useRef<Promise<DemoRoom> | null>(null);
  const activeRoom = useRef<DemoRoom | undefined>(undefined);
  const workflowId = roomId ? 'demo-' + roomId : draftId ?? 'demo';
  usePageTitle('pageTitleLocalDraft',name,{enabled: Boolean(ready && draftId && namedDraft(draftId))});

  const stop = useCallback((entry: RoomInfo | undefined, revoked = entry?.revoked ?? false) => {
    ++sequence.current;
    activeRoom.current = undefined;
    open(null);
    setRoom(undefined);
    setReady(false);
    setError(revoked ? 'demoDenied' : 'roomExpired');
    // Reopening a closed entry only displays its status. Never close other roles on a retry.
    if (entry && !entry.closed) endRoom(entry.id, entry.role, revoked);
    setBackup(entry?.copy && !revoked ? entry : undefined);
  }, []);

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        allRooms(); // Clear expired capabilities even if their rooms are never reopened.
        if (draftId) {
          if (!validDraftId(draftId) || !await readLocalDocument(draftId)) {
            if (active) setError('demoDraftMissing');
            return;
          }
        }
        if (!active) return;
        if (!roomId) {
          rememberDraft(workflowId);
          rename(draftInfo(workflowId).name);
          setReady(true);
          return;
        }
        if (!validRoomId(roomId) || (token !== null && !validRoomId(token))) throw new DemoRoomError(400);
        // Following an explicit invitation never inherits a stored owner session.
        const stored = token === null ? roomAccess(roomId, role) : undefined;
        if (stored?.closed) { stop(stored); return; }
        if (!token && !stored) throw new DemoRoomError(404);
        joining.current ??= joinDemoRoom(roomId, token ? {
          token, nickname:t(language,'demoGuest',{id:crypto.randomUUID().slice(0,4)}),
          previousByRole: {
            editor: roomAccess(roomId,'editor')?.participantToken,
            viewer: roomAccess(roomId,'viewer')?.participantToken,
          },
        }
          : stored?.participantToken ? {participantToken: stored.participantToken} : {token: stored?.ownerToken});
        const joined = await joining.current;
        if (!active) return;
        if (joined.id !== roomId || (token && joined.role === 'owner') || (stored && joined.role !== stored.role))
          throw new DemoRoomError(403);
        rememberRoom(joined, true);
        if (token) {
          // Strip the invitation from history before mounting the editor or starting sign-in.
          navigate(roomPath(roomId, joined.role), {replace: true});
          return;
        }
        if (state?.newRoom) navigate(roomPath(roomId,joined.role),{replace:true,state:null});
        activeRoom.current = joined;
        setRoom(joined);
        setReady(true);
      } catch (cause) {
        if (!active) return;
        joining.current = null;
        const stored = roomId && token === null ? roomAccess(roomId, role) : undefined;
        if (stored && cause instanceof DemoRoomError && [403,404].includes(cause.status)) {
          stop(stored, cause.status === 403);
          return;
        }
        if (stored?.copy) setBackup(stored);
        setError(demoError(cause));
      }
    }
    void load();
    return () => { active = false; ++sequence.current; activeRoom.current = undefined; };
  }, [roomId, draftId, token, role, workflowId, navigate, retry, stop]);

  const actionPending = useRef(false);
  const manage = useCallback(async (action: DemoRoomAction) => {
    const previous = activeRoom.current;
    if (!previous || (action.action === 'state' && actionPending.current)) return;
    const generation = ++sequence.current;
    if (action.action !== 'state') actionPending.current = true;
    try {
      const next = await manageDemoRoom(previous.id, previous.token, action);
      if (generation !== sequence.current) return;
      setOffline(false);
      if ('closed' in next) { stop(roomAccess(previous.id, previous.role)); return; }
      if (JSON.stringify(previous) !== JSON.stringify(next)) {
        rememberRoom(next);
        activeRoom.current = next;
        setRoom(next);
      }
      return next;
    } catch (cause) {
      if (generation !== sequence.current) return;
      if (cause instanceof DemoRoomError && [403,404].includes(cause.status) && action.action === 'state')
        stop(roomAccess(previous.id, previous.role), cause.status === 403);
      else if (action.action === 'state') setOffline(true);
      else throw cause;
    } finally {
      if (action.action !== 'state') actionPending.current = false;
    }
  }, [stop]);
  useEffect(() => {
    if (!room) return;
    const refresh = () => { if (!document.hidden) void manage({action:'state'}); };
    const timer = window.setInterval(refresh, 8000);
    const expire = window.setTimeout(() => stop(roomAccess(room.id, room.role)), Math.max(0, room.expiresAt - Date.now()));
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('online', refresh);
    return () => {
      window.clearInterval(timer);
      window.clearTimeout(expire);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('online', refresh);
    };
  }, [room?.id, room?.role, room?.expiresAt, manage, stop]);
  const title = room?.name || name || t(language, 'demoStarter');
  return <DemoContext.Provider value={{room, name: title, rename, panel, open, manage, shareRole, setShareRole}}>
    <div className="demo-board-page">
      <header className="topbar demo-board-navigation" aria-label={t(language,'demoNavigation')}>
        <Link to={ROUTES.home} className="icon-control demo-home-link" aria-label={t(language,'requestBackHome')} title={t(language,'requestBackHome')}>
          <ArrowLeft size={20}/>
        </Link>
        <button type="button" className="demo-library-button" aria-label={t(language,'demoLibraryButton',{name:title})}
          title={title} onClick={()=> open('library')} disabled={!ready} aria-haspopup="dialog">
          <span>{title}</span><ChevronDown size={17} aria-hidden="true"/>
        </button>
        <span className="demo-board-badge">DEMO</span>
        <DemoHelp />
        {offline && <span role="status" className="demo-offline">{t(language,'demoRefreshPending')}</span>}
        <div ref={setHeader} className="demo-board-header workflow-header-actions" aria-label={t(language,'demoActions')} />
      </header>
      {!roomId && !draftId && ready && <DemoIntroduction/>}
      {error ? <main className="demo-recovery">
        <div>
          <h1 role="alert" className="demo-connection-status">{t(language,error)}</h1>
          {backup && <>
            <p>{t(language,'demoBackupNotice',{name:backup.name})}</p>
            <button type="button" className="primary-button" disabled={busy} onClick={async()=>{
              setBusy(true);
              try { navigate(draftPath(await recoverRoom(backup))); }
              catch { setError('demoNoBackup'); }
              finally { setBusy(false); }
            }}>{t(language,'demoRecover')}</button>
          </>}
          <div className="demo-row">
            <Link to={ROUTES.demo}>{t(language,'demoReturn')}</Link>
            {error !== 'roomExpired' && <button type="button" className="demo-button" disabled={busy}
              onClick={()=>{setError(undefined); setBackup(undefined); setRetry(key=>key+1);}}>{t(language,'retry')}</button>}
          </div>
        </div>
      </main> : !ready ? <p role="status">{t(language,'landingLoading')}</p>
      : <section className="workflow-page" aria-label={t(language,'demoStarter')}>
        <WorkflowEditor workflowId={workflowId} demoMode demoRoom={room} demoHeader={header}/>
      </section>}
    </div>
  </DemoContext.Provider>;
}

function DemoIntroduction() {
  const {language} = usePreferences();
  const [dismissed, dismiss] = useState(()=>{
    try {return localStorage.getItem('overdrive:demo:introduced')==='1';}
    catch {return false;}
  });
  useEffect(()=>{
    try { localStorage.setItem('overdrive:demo:introduced','1'); }
    catch { /* The welcome message can still be dismissed for this visit. */ }
  },[]);
  return dismissed ? null : <div className="demo-intro">
    <span>{t(language,'demoWelcome')}</span>
    <button type="button" className="icon-control" aria-label={t(language,'dismissNotice')} onClick={()=>dismiss(true)}><X size={16}/></button>
  </div>;
}

function DemoHelp(){
  const {language} = usePreferences();
  const [visible,show] = useState(false);
  const help = t(language,'demoHelp');
  return <>
    <button type="button" className="icon-control demo-help" title={help} aria-label={help} aria-haspopup="dialog"
      onClick={()=>show(true)}><CircleHelp size={19}/></button>
    {visible && <DemoDialog title={help} close={()=>show(false)} busy={false}>
      <h3>{t(language,'demoTryRun')}</h3>
      <p>{t(language,'demoTrySteps')}</p>
      <p className="demo-note">{t(language,'demoRunLimits')}</p>
      <h3>{t(language,'demoLibrary')}</h3>
      <p>{t(language,'demoHowToSave')}</p>
      <h3>{t(language,'editorCreateRoom')}</h3>
      <p>{t(language,'demoHowToShare')}</p>
      <h3>{t(language,'demoIntegrations')}</h3>
      <p>{t(language,'demoHowToTest')}</p>
    </DemoDialog>}
  </>;
}
