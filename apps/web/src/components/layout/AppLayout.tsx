import { Onboarding } from "../../features/onboarding/Onboarding";
import { boardPrincipal, boardSessionChanged, currentBoardSession, invalidateBoardSession } from "../../features/workflow/api/anonymousSession";
import { createMetadataSubscription, metadataSocketUrl, metadataChanged, metadataNoPoll } from "../../features/workflow/api/metadataEvents";
import { readTeamData, resetTeamData, refreshTeamData, teamStatus, teamDataChanged } from "../../features/teams/teamStore";
import { CommentBell } from "./CommentBell";
import { sharingSuccess } from "../../features/workflow/sharingFeedback";
import { UsersRound } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  NavLink,
  Link,
  Outlet,
  useLocation,
  useNavigate,
  matchPath,
} from "react-router";
import { ROUTES } from "../../app/routes";
import { boardsChanged, boardStorageChanged, getFormalBoards, refreshBoardsFromServer, resetServerBoards, type Board } from "../../features/workflow/boards";
import { accountChanged, getRegisteredAccountDetails, getRegisteredAccountId, loadCurrentAccount } from "../../features/profile/api/registrationApi";
import { FloatingMenuProvider } from "../ui/FloatingMenu";
import CreateBoardDialog from "./CreateBoardDialog";
import { ResumedTemplatePurchase } from '../../features/payments/TemplateUnlockDialog';
import { paidTemplate } from '../../../../../packages/shared/src/templateAccess.js';
import OpenNavButton from "./OpenNavButton";
import AccountMenu from './AccountMenu';
import BrandLogo from '../ui/BrandLogo';
import { usePreferences } from '../../features/preferences/preferences';
import { t, type TranslationKey } from '../../features/preferences/translations';
import "./boardTopbar.css";
import "./openNav.css";

const iconRoot = "/images/navigation";
const nav: { to: string; key: TranslationKey; icon: string }[] = [
  { to: ROUTES.dashboard, key: "navDashboard", icon: "home" },
  { to: ROUTES.workflows, key: "navBoards", icon: "grid" },
  { to: ROUTES.teams, key: "navTeams", icon: "team" },
  { to: ROUTES.settings, key: "settings", icon: "settings" },
  { to: ROUTES.profile, key: "navProfile", icon: "user" },
];

export type WorkspaceContext = {
  workflowHeader: HTMLDivElement | null;
  boards: Board[];
  boardListError: string;
  boardListLoading: boolean;
  openCreate: () => void;
  openCreateForProject: (projectId: string) => void;
  onInvitationAccepted: (boardId: string) => void;
};

export default function AppLayout() {
  const { language } = usePreferences();
  const { pathname, search } = useLocation();
  const editorRoute = matchPath("/workflows/:id", pathname);
  const navigate = useNavigate();
  const isEditor = Boolean(editorRoute);
  const isBoardList = pathname === ROUTES.workflows;
  const isTeams = pathname === ROUTES.teams;
  const isProjectPage = pathname.startsWith('/projects/');
  const searchPlaceholder = t(language, isTeams ? "searchTeams" : "searchBoards");
  const [workflowHeader, setWorkflowHeader] = useState<HTMLDivElement | null>(
    null,
  );
  const [boards, setBoards] = useState(getFormalBoards);
  const currentBoard = isEditor ? boards.find(board => board.id === editorRoute?.params.id) : undefined;
  const [,setTeamRevision]=useState(0);
  useEffect(()=>{const change=()=>setTeamRevision(n=>n+1);window.addEventListener(teamDataChanged,change);return()=>window.removeEventListener(teamDataChanged,change);},[]);
  const [accountId, setAccountId] = useState(getRegisteredAccountId);
  const [acceptedBoardId, setAcceptedBoardId] = useState<string>();
  useEffect(() => {
    if (!acceptedBoardId) return;
    const timer = window.setTimeout(() => setAcceptedBoardId(undefined), 3000);
    return () => window.clearTimeout(timer);
  }, [acceptedBoardId]);
  useEffect(() => setAcceptedBoardId(undefined), [accountId]);
  const [pendingTemplateId, setPendingTemplateId] = useState<string>();
  useEffect(() => {
    if (!accountId) return;
    try {
      const intent = JSON.parse(sessionStorage.getItem('overdrive:template-purchase-intent') ?? 'null');
      if (intent?.returnTo === pathname && paidTemplate(intent.templateId)) {
        setPendingTemplateId(intent.templateId);
        sessionStorage.removeItem('overdrive:template-purchase-intent');
      }
    } catch { /* no valid purchase intent */ }
  }, [accountId, pathname]);
  const [authReady, setAuthReady] = useState(false);
  const [principal, setPrincipal] = useState<string | null>(null);
  const [sessionExpired,setSessionExpired]=useState(false);
  const principalRef = useRef<string | null>(null);
  const [metadataReady,setMetadataReady]=useState(false);
  const accountRef = useRef(getRegisteredAccountId());
  const protectedBoardRoute = isEditor || isBoardList || pathname === ROUTES.dashboard || pathname === ROUTES.teams || pathname.startsWith("/teams/") || pathname.startsWith("/projects/");
  const [boardListError, setBoardListError] = useState("");
  const [boardListLoading, setBoardListLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [creatingProjectId, setCreatingProjectId] = useState<string>();
  const [sidebarOverride, setSidebarOverride] = useState<boolean>();
  const [compactViewport, setCompactViewport] = useState(() => window.matchMedia('(max-width: 650px)').matches);
  const sidebarExpanded = sidebarOverride ?? (!isEditor && !compactViewport);
  const [query, setQuery] = useState("");
  const routeTitleKey = nav.find(({ to }) => pathname === to || pathname.startsWith(`${to}/`))?.key;
  const title = routeTitleKey ? t(language, routeTitleKey) :
    (pathname === ROUTES.paymentTest
      ? t(language, "pagePaymentTest")
      : pathname === ROUTES.orders
        ? t(language, "pageOrders")
      : pathname.startsWith('/orders/')
        ? t(language, "pageOrderStatus")
        : isProjectPage
          ? t(language, "pageProjectManagement")
          : t(language, "pageNotFound"));
  const account = getRegisteredAccountDetails();
  const currentProject = currentBoard?.projectId
    ? readTeamData().projects.find(project => project.id === currentBoard.projectId)
    : undefined;
  const projectName = currentProject?.name || currentBoard?.projectName;

  useEffect(() => {
    let active = true;
    invalidateBoardSession(false);
    void loadCurrentAccount()
      .then(profile => {
        if (active) setAccountId(profile?.id ?? null);
      })
      .catch(() => {
        if (active) setAccountId(null);
      })
      .finally(() => {
        if (active) { resetServerBoards(); setBoards(getFormalBoards()); setAuthReady(true); }
      });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    setSidebarOverride(undefined);
  }, [isEditor]);

  useEffect(() => {
    setQuery(
      pathname === ROUTES.workflows || pathname === ROUTES.teams
        ? (new URLSearchParams(search).get("q") ?? "")
        : "",
    );
  }, [pathname, search]);

  useEffect(() => {
    setCreating(false);
  }, [pathname]);

  useEffect(() => {
    const media = window.matchMedia('(max-width: 650px)');
    const update = () => {
      setCompactViewport(media.matches);
      setSidebarOverride(undefined);
    };
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);

  function searchBoards(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const term = query.trim();
    navigate({
      pathname: isTeams ? ROUTES.teams : ROUTES.workflows,
      search: term ? new URLSearchParams({ q: term }).toString() : "",
    });
  }

  function openCreate(projectId?: string) {
    if (!principal) { navigate(ROUTES.login); return; }
    setCreatingProjectId(projectId);
    setCreating(true);
  }

  useEffect(() => {
    if (!authReady) return;
    let active = true;
    const refreshLocal = () => setBoards(boardPrincipal(currentBoardSession()) ? getFormalBoards() : []);
    let requestNumber = 0;
    const refreshRemote = async (force = false) => {
      const number = ++requestNumber;
      try { await refreshBoardsFromServer(force); if (active && number === requestNumber) setBoardListError(""); return true; }
      catch (error) { if (active && number === requestNumber) setBoardListError(error instanceof Error ? error.message : t(language, "boardListFetchError")); return false; }
      finally { if (active && number === requestNumber) setBoardListLoading(false); }
    };
    const sessionChanged = () => {
      const next = boardPrincipal(currentBoardSession());
      if (principalRef.current !== next) {
        const previous = principalRef.current;
        setSessionExpired(Boolean(previous?.startsWith("member:") && !next && getRegisteredAccountId()));
        principalRef.current = next;
        if (previous && !next) resetServerBoards();
        resetTeamData();
        if(next?.startsWith("member:")) void refreshTeamData();
        setBoards([]);
        setCreating(false); setCreatingProjectId(undefined);
      }
      setPrincipal(next);
    };
    const refreshAccount = (force = false) => {
      const next = getRegisteredAccountId();
      if (force || accountRef.current !== next) {
        accountRef.current = next;
        invalidateBoardSession();
        resetServerBoards();
        resetTeamData();
        setCreating(false); setCreatingProjectId(undefined);
      }
      setAccountId(next); refreshLocal(); setBoardListLoading(true); void refreshRemote(true);
    };
    const onAccountChanged = () => refreshAccount();
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || ["overdrive:boards", "overdrive:deleted-boards", "overdrive:board-names"].some(key => event.key === key || event.key?.startsWith(key + ":account:"))) refreshLocal();
      if (event.key === null || event.key === "overdrive:registered-account-id") refreshAccount(true);
      else if (event.key === boardStorageChanged) void refreshRemote(true);
    };
    const onFocus = () => { if (document.visibilityState === "visible") { void refreshRemote(); if(principalRef.current?.startsWith("member:")) void refreshTeamData(); } };
    const onLegacyPoll=()=>{if(document.visibilityState==="visible")void refreshRemote();};
    window.addEventListener("overdrive:legacy-board-poll",onLegacyPoll);
    let metadataTimer:ReturnType<typeof setTimeout>|undefined, metadataRunning=false, metadataDirty=false, retries=0;
    const scheduleMetadata = (delay=100) => {
      if(!active||metadataRunning||metadataTimer)return;
      metadataTimer=setTimeout(async()=>{
        metadataTimer=undefined;metadataRunning=true;
        try{while(active&&metadataDirty){
          metadataDirty=false;
          const principal=principalRef.current;
          if(!principal?.startsWith("member:"))break;
          const [ok]=await Promise.all([refreshRemote(true),refreshTeamData(true)]);
          if(!active||principalRef.current!==principal)break;
          if(!ok||teamStatus().error){if(retries<4){metadataDirty=true;retries++;}break;}
          retries=0;
        }}finally{metadataRunning=false;if(metadataDirty)scheduleMetadata(retries?1000*2**(retries-1):100);}
      },delay);
    };
    const onMetadata = () => {metadataDirty=true;retries=0;scheduleMetadata();};
    window.addEventListener(metadataChanged,onMetadata);
    window.addEventListener(accountChanged, onAccountChanged);
    window.addEventListener(boardSessionChanged, sessionChanged);
    sessionChanged();
    window.addEventListener(boardsChanged, refreshLocal);
    window.addEventListener('storage', onStorage);
    document.addEventListener("visibilitychange", onFocus);
    window.addEventListener("focus", onFocus);
    refreshAccount();
    return () => {
      active = false;
      clearTimeout(metadataTimer);
      window.removeEventListener(metadataChanged,onMetadata);
      window.removeEventListener("overdrive:legacy-board-poll",onLegacyPoll);
      window.removeEventListener(accountChanged, onAccountChanged);
      window.removeEventListener(boardSessionChanged, sessionChanged);
      window.removeEventListener(boardsChanged, refreshLocal);
      window.removeEventListener('storage', onStorage);
      document.removeEventListener("visibilitychange", onFocus);
      window.removeEventListener("focus", onFocus);
    };
  }, [authReady]);

  useEffect(()=>{
    setMetadataReady(false);
    if(!authReady||!principal?.startsWith("member:"))return;
    const accountId=principal.slice(7);
    return createMetadataSubscription({url:metadataSocketUrl(window.location.origin),accountId,
      isCurrent:()=>principalRef.current===principal&&getRegisteredAccountId()===accountId,
      onReady:setMetadataReady,onInvalidation:()=>window.dispatchEvent(new Event(metadataChanged)),
      onDenied:()=>{
        if(principalRef.current!==principal)return;
        invalidateBoardSession(false);
        void loadCurrentAccount().then(()=>refreshBoardsFromServer(true)).catch(()=>{ /* Existing auth/list state handles unavailable or expired sessions. */ });
      }});
  },[authReady,principal]);

  // NEW-04 acceptance gate: until isolated MySQL/browser/real cross-device validation,
  // default retains the original poll. Opt-in disables it only with a ready metadata stream.
  useEffect(()=>{
    if(!authReady||metadataNoPoll&&metadataReady)return;
    const timer=window.setInterval(()=>{window.dispatchEvent(new Event("overdrive:legacy-board-poll"));},15000);
    return()=>window.clearInterval(timer);
  },[authReady,metadataReady]);

  useEffect(() => {
    if (authReady) setBoards(boardPrincipal(currentBoardSession()) ? getFormalBoards() : []);
  }, [accountId, authReady]);

  function openCreateForProject(projectId: string) {
    openCreate(projectId);
  }

  if (!authReady) return <main className="page-content"><p className="panel">{t(language, "loadingWorkspace")}</p></main>;

  return (
    <FloatingMenuProvider>
    <div className={`app-shell${isEditor ? " app-shell-editor" : ""} ${sidebarExpanded ? "sidebar-expanded" : "sidebar-collapsed"}`}>
      <aside className="sidebar" id="app-sidebar">
        <div className="sidebar-content">
          <NavLink
            to={ROUTES.home}
            className="brand"
            target="_blank"
            rel="noopener noreferrer"
            aria-label={t(language, "navBrandHomeAria")}
            title={t(language, "navBrandHomeTitle")}
          >
            <BrandLogo compact={!sidebarExpanded} />
          </NavLink>
          <nav className="nav-list" aria-label={t(language, "navMain")}>
            {nav.map(({ to, key, icon }, index) => {
              const label = t(language, key);
              return (
              <div
                className={index === nav.length - 1 ? "nav-account" : undefined}
                key={to}
              >
                <NavLink
                  data-tour={key}
                  to={to}
                  aria-label={label}
                  title={label}
                  className={({ isActive }) =>
                    `nav-item${key === "navTeams" && language === "en" ? " nav-team-en" : ""}${isActive || (to === ROUTES.teams && isProjectPage) ? " active" : ""}`
                  }
                >
                  {icon === "team" ? (
                    <UsersRound size={20} aria-hidden="true" />
                  ) : (
                    <img
                      src={`${iconRoot}/${icon}.svg`}
                      width={20}
                      height={20}
                      alt=""
                    />
                  )}
                  <span>{label}</span>
                </NavLink>
                {to === ROUTES.workflows && (
                  <button
                    type="button"
                    className="nav-item nav-create"
                    onClick={() => openCreate()}
                    aria-label={t(language, "navCreateBoard")}
                    title={t(language, "navCreateBoard")}
                  >
                    <img
                      src={`${iconRoot}/board-add.svg`}
                      width={20}
                      height={20}
                      alt=""
                    />
                    <span>{t(language, "navCreateBoard")}</span>
                  </button>
                )}
              </div>
            );})}
          </nav>
        </div>
      </aside>
      <div className="main-area">
        <header className={`topbar${isBoardList ? " board-list-topbar" : ""}`}>
          <OpenNavButton expanded={sidebarExpanded} onToggle={() => setSidebarOverride(!sidebarExpanded)} />
          <span className={`topbar-title${isEditor ? " editor-title-path" : ""}`}>
            {isEditor ? <>
              {currentBoard?.projectId && projectName && <>
                <Link className="editor-project-link" to={ROUTES.projectBoards(currentBoard.projectId)} title={projectName}>{projectName}</Link>
                <span className="editor-title-divider" aria-hidden="true">/</span>
              </>}
              <span className="editor-board-name" title={currentBoard?.name}>{currentBoard?.name ?? t(language, "editorDefaultBoard")}</span>
            </> : title}
          </span>
          {isEditor ? (
            <div ref={setWorkflowHeader} className="workflow-header-actions" />
          ) : (
            <>
              <form
                role="search"
                className="topbar-search"
                onSubmit={searchBoards}
              >
                <input
                  className="field-control"
                  type="search"
                  aria-label={searchPlaceholder}
                  placeholder={searchPlaceholder}
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                />
                <button
                  type="submit"
                  className="icon-control"
                  aria-label={t(language, "search")}
                >
                  <img
                    src={isBoardList ? "/images/navigation/board-search.svg" : "/images/editor/search.svg"}
                    width={18}
                    height={18}
                    alt=""
                  />
                </button>
              </form>
              <AccountMenu account={account} />
            </>
          )}
          {principal?.startsWith("member:") && <CommentBell key={principal} account={principal.slice(7)} />}
        </header>
        <main className="page-content">
          {acceptedBoardId && acceptedBoardId === editorRoute?.params.id && (
            <p className="share-accepted-notice" role="status">{sharingSuccess('accept', language)}</p>
          )}
          {protectedBoardRoute && !principal ? <section className="panel" role="status">
            {boardListLoading ? t(language, "confirmingMember") : <><p>{sessionExpired ? (language==="en" ? "Your session expired. Please sign in again." : "登入已過期，請重新登入。") : boardListError || t(language, "loginRequiredBoard")}</p><Link to={ROUTES.login}>{t(language, "goToLogin")}</Link></>}
          </section> : <Outlet key={principal ?? accountId ?? "guest"}
            context={
              { workflowHeader, boards, boardListError, boardListLoading, openCreate: () => openCreate(), openCreateForProject, onInvitationAccepted: setAcceptedBoardId } satisfies WorkspaceContext
            }
          />}
        </main>
      </div>
      {principal?.startsWith("member:") && !pendingTemplateId && (creating || pathname === ROUTES.dashboard) && (
        <Onboarding key={principal + pathname + creating} account={principal.slice(7)} stage={creating ? "create" : "home"} />
      )}
      {pendingTemplateId && <ResumedTemplatePurchase templateId={pendingTemplateId} onClose={() => setPendingTemplateId(undefined)} />}
      {creating && principal && (
        <CreateBoardDialog
          projectId={creatingProjectId}
          onClose={() => setCreating(false)}
          onCreate={(board) => {
            setBoards(getFormalBoards());
            setCreating(false);
            setCreatingProjectId(undefined);
            navigate(ROUTES.workflow(board.id));
          }}
        />
      )}
    </div>
    </FloatingMenuProvider>
  );
}
