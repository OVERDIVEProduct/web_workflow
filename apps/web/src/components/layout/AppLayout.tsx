import { getBoardSession, logoutBoardAccount } from "../../features/workflow/api/anonymousSession";
import { Bell, UsersRound } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  NavLink,
  Outlet,
  useLocation,
  useNavigate,
  matchPath,
} from "react-router";
import { ROUTES } from "../../app/routes";
import { boardsChanged, boardStorageChanged, getBoards, refreshBoardsFromServer, resetServerBoards, type Board } from "../../features/workflow/boards";
import { accountChanged, getRegisteredAccountDetails, getRegisteredAccountId, loadCurrentAccount } from "../../features/profile/api/registrationApi";
import { FloatingMenuProvider } from "../ui/FloatingMenu";
import CreateBoardDialog from "./CreateBoardDialog";
import { ResumedTemplatePurchase } from '../../features/payments/TemplateUnlockDialog';
import { paidTemplate } from '../../../../../packages/shared/src/templateAccess.js';
import OpenNavButton from "./OpenNavButton";
import "./boardTopbar.css";
import "./openNav.css";

const iconRoot = "/images/navigation";
const nav = [
  { to: ROUTES.dashboard, label: "總覽", icon: "home" },
  { to: ROUTES.workflows, label: "白板清單", icon: "grid" },
  { to: ROUTES.teams, label: "團隊管理", icon: "team" },
  { to: ROUTES.settings, label: "設定", icon: "settings" },
  { to: ROUTES.profile, label: "帳號資訊", icon: "user" },
];

export type WorkspaceContext = {
  workflowHeader: HTMLDivElement | null;
  boards: Board[];
  boardListError: string;
  boardListLoading: boolean;
  openCreate: () => void;
  openCreateForProject: (projectId: string) => void;
};

export default function AppLayout() {
  const { pathname, search } = useLocation();
  const editorRoute = matchPath("/workflows/:id", pathname);
  const navigate = useNavigate();
  const isEditor = Boolean(editorRoute);
  const isBoardList = pathname === ROUTES.workflows;
  const isTeams = pathname === ROUTES.teams;
  const isProjectPage = pathname.startsWith('/projects/');
  const searchPlaceholder = isTeams ? "搜尋所有團隊和專案" : "關鍵字搜尋白板";
  const [workflowHeader, setWorkflowHeader] = useState<HTMLDivElement | null>(
    null,
  );
  const [boards, setBoards] = useState(getBoards);
  const [accountId, setAccountId] = useState(getRegisteredAccountId);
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
  const [boardListError, setBoardListError] = useState("");
  const [boardListLoading, setBoardListLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [creatingProjectId, setCreatingProjectId] = useState<string>();
  const [sidebarOverride, setSidebarOverride] = useState<boolean>();
  const [compactViewport, setCompactViewport] = useState(() => window.matchMedia('(max-width: 650px)').matches);
  const sidebarExpanded = sidebarOverride ?? (!isEditor && !compactViewport);
  const [query, setQuery] = useState("");
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [member, setMember] = useState(false);
  const [logoutError, setLogoutError] = useState("");
  useEffect(() => { if(accountMenuOpen) void getBoardSession().then(value=>setMember(value.kind === "member")).catch(()=>setMember(false)); }, [accountMenuOpen]);
  const accountMenuRef = useRef<HTMLDivElement>(null);
  const title =
    nav.find(({ to }) => pathname === to || pathname.startsWith(`${to}/`))
      ?.label ??
    (pathname === ROUTES.paymentTest
      ? "測試付款"
      : pathname === ROUTES.orders
        ? '我的訂單'
      : pathname.startsWith('/orders/')
        ? "訂單狀態"
        : isProjectPage
          ? "專案管理"
          : "找不到頁面");
  const account = getRegisteredAccountDetails();

  useEffect(() => {
    let active = true;
    void loadCurrentAccount()
      .then(profile => {
        if (active) setAccountId(profile?.id ?? null);
      })
      .catch(() => {
        // 允許 API 尚未啟動時繼續使用目前的本機訪客／帳號工作區。
        if (active) setAccountId(getRegisteredAccountId());
      })
      .finally(() => {
        if (active) { resetServerBoards(); setBoards(getBoards()); setAuthReady(true); }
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
    setAccountMenuOpen(false);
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

  useEffect(() => {
    if (!accountMenuOpen) return;
    const closeOnOutsidePointer = (event: PointerEvent) => {
      if (!accountMenuRef.current?.contains(event.target as Node)) {
        setAccountMenuOpen(false);
      }
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setAccountMenuOpen(false);
    };
    document.addEventListener("pointerdown", closeOnOutsidePointer);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsidePointer);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [accountMenuOpen]);

  function searchBoards(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const term = query.trim();
    navigate({
      pathname: isTeams ? ROUTES.teams : ROUTES.workflows,
      search: term ? new URLSearchParams({ q: term }).toString() : "",
    });
  }

  function openCreate(projectId?: string) {
    const activeBoardId = editorRoute?.params.id;
    const activeBoardProjectId = activeBoardId
      ? sessionStorage.getItem("overdrive:board-project:" + activeBoardId) ?? getBoards().find(board => board.id === activeBoardId)?.projectId
      : undefined;
    setCreatingProjectId(projectId ?? activeBoardProjectId ?? undefined);
    setCreating(true);
  }

  useEffect(() => {
    if (!authReady) return;
    let active = true;
    const refreshLocal = () => setBoards(getBoards());
    let requestNumber = 0;
    const refreshRemote = async (force = false) => {
      const number = ++requestNumber;
      try { await refreshBoardsFromServer(force); if (active && number === requestNumber) setBoardListError(""); }
      catch (error) { if (active && number === requestNumber) setBoardListError(error instanceof Error ? error.message : "無法更新伺服器白板清單。"); }
      finally { if (active && number === requestNumber) setBoardListLoading(false); }
    };
    const refreshAccount = () => { resetServerBoards(); setAccountId(getRegisteredAccountId()); refreshLocal(); setBoardListLoading(true); void refreshRemote(true); };
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || ["overdrive:boards", "overdrive:deleted-boards", "overdrive:board-names"].some(key => event.key === key || event.key?.startsWith(key + ":account:"))) refreshLocal();
      if (event.key === null || event.key === "overdrive:registered-account-id") refreshAccount();
      else if (event.key === boardStorageChanged) void refreshRemote(true);
    };
    const onFocus = () => { if (document.visibilityState === "visible") void refreshRemote(); };
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void refreshRemote(); }, 15000);
    window.addEventListener(accountChanged, refreshAccount);
    window.addEventListener(boardsChanged, refreshLocal);
    window.addEventListener('storage', onStorage);
    document.addEventListener("visibilitychange", onFocus);
    window.addEventListener("focus", onFocus);
    refreshAccount();
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener(accountChanged, refreshAccount);
      window.removeEventListener(boardsChanged, refreshLocal);
      window.removeEventListener('storage', onStorage);
      document.removeEventListener("visibilitychange", onFocus);
      window.removeEventListener("focus", onFocus);
    };
  }, [authReady]);

  useEffect(() => {
    if (authReady) setBoards(getBoards());
  }, [accountId, authReady]);

  function openCreateForProject(projectId: string) {
    openCreate(projectId);
  }

  if (!authReady) return <main className="page-content"><p className="panel">正在載入工作區…</p></main>;

  return (
    <FloatingMenuProvider>
    <div className={`app-shell${isEditor ? " app-shell-editor" : ""} ${sidebarExpanded ? "sidebar-expanded" : "sidebar-collapsed"}`}>
      <aside className="sidebar" id="app-sidebar">
        <div className="sidebar-content">
          <NavLink
            to={ROUTES.dashboard}
            className="brand"
            aria-label="LooGoo 首頁"
          >
            <span className="brand-mark">
              <img src={`${iconRoot}/zap.svg`} width={18} height={18} alt="" />
            </span>
            <span>LooGoo</span>
          </NavLink>
          <nav className="nav-list" aria-label="主要導覽">
            {nav.map(({ to, label, icon }, index) => (
              <div
                className={index === nav.length - 1 ? "nav-account" : undefined}
                key={to}
              >
                <NavLink
                  to={to}
                  aria-label={label}
                  title={label}
                  className={({ isActive }) =>
                    `nav-item${isActive || (to === ROUTES.teams && isProjectPage) ? " active" : ""}`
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
                    aria-label="建立白板"
                    title="建立白板"
                  >
                    <img
                      src={`${iconRoot}/board-add.svg`}
                      width={20}
                      height={20}
                      alt=""
                    />
                    <span>建立白板</span>
                  </button>
                )}
              </div>
            ))}
          </nav>
        </div>
      </aside>
      <div className="main-area">
        <header className={`topbar${isBoardList ? " board-list-topbar" : ""}`}>
          <OpenNavButton expanded={sidebarExpanded} onToggle={() => setSidebarOverride(!sidebarExpanded)} />
          <span className="topbar-title">
            {isEditor
              ? (boards.find((board) => board.id === editorRoute?.params.id)
                  ?.name ?? "團隊協作白板")
              : title}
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
                  aria-label="搜尋"
                >
                  <img
                    src={isBoardList ? "/images/navigation/board-search.svg" : "/images/editor/search.svg"}
                    width={18}
                    height={18}
                    alt=""
                  />
                </button>
              </form>
              {!isBoardList && (
                <>
                  <span className="topbar-tag">開發版本</span>
                  <button
                    type="button"
                    className="icon-control"
                    aria-label="通知（尚未開放）"
                    title="通知尚未開放"
                    disabled
                  >
                    <Bell size={18} />
                  </button>
                </>
              )}
              <div className="topbar-account-menu" ref={accountMenuRef}>
                <button
                  type="button"
                  className="topbar-account icon-control"
                  aria-label="開啟使用者選單"
                  aria-expanded={accountMenuOpen}
                  aria-haspopup="menu"
                  title="使用者選單"
                  onClick={() => setAccountMenuOpen(value => !value)}
                >
                  <img
                    src={`${iconRoot}/user.svg`}
                    width={20}
                    height={20}
                    alt=""
                  />
                </button>
                {accountMenuOpen && (
                  <div className="topbar-account-card-list" role="menu" aria-label="使用者選單">
                    {account ? <NavLink
                        to={ROUTES.profile}
                        className="topbar-account-card"
                        role="menuitem"
                        onClick={() => setAccountMenuOpen(false)}
                      >
                        <img src={`${iconRoot}/user.svg`} width={20} height={20} alt="" />
                        <span>{account.displayName}的帳號資訊</span>
                      </NavLink> : <NavLink
                        to={ROUTES.login}
                        className="topbar-account-card"
                        role="menuitem"
                        onClick={() => setAccountMenuOpen(false)}
                      >
                        <img src={`${iconRoot}/user.svg`} width={20} height={20} alt="" />
                        <span>登入帳號</span>
                      </NavLink>}
                    <NavLink to={ROUTES.orders} className="topbar-account-card" role="menuitem" onClick={() => setAccountMenuOpen(false)}>
                      <span>我的訂單</span>
                    </NavLink>
                    <NavLink
                      to={ROUTES.login}
                      className="topbar-account-card topbar-account-switch"
                      role="menuitem"
                      onClick={() => setAccountMenuOpen(false)}
                    >
                      <span>切換帳號</span>
                    </NavLink>
                    {(member || account) && <button type="button" className="topbar-account-card" role="menuitem" onClick={async () => { try { await logoutBoardAccount(); await loadCurrentAccount(); window.location.assign(ROUTES.login); } catch(error){ setLogoutError(error instanceof Error ? error.message : "登出失敗。"); } }}>登出（保留本機白板）</button>}
                    {logoutError && <p role="alert">{logoutError}</p>}
                    <div className="topbar-account-card topbar-account-card-placeholder" aria-hidden="true" />
                  </div>
                )}
              </div>
            </>
          )}
        </header>
        <main className="page-content">
          <Outlet key={accountId ?? "guest"}
            context={
              { workflowHeader, boards, boardListError, boardListLoading, openCreate: () => openCreate(), openCreateForProject } satisfies WorkspaceContext
            }
          />
        </main>
      </div>
      {pendingTemplateId && <ResumedTemplatePurchase templateId={pendingTemplateId} onClose={() => setPendingTemplateId(undefined)} />}
      {creating && (
        <CreateBoardDialog
          projectId={creatingProjectId}
          onClose={() => setCreating(false)}
          onCreate={(board) => {
            setBoards(getBoards());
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
