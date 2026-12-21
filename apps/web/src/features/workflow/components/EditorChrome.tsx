import type { Collaborator } from "../collaboration/useCollaborativeWorkflow";
import { useEffect, useState } from "react";
import type { WorkflowNodeKind } from "../types/workflow";
import { executableNodeKinds, nodeRegistry } from "../nodes/registry";
import { Download, Upload } from "lucide-react";
import BoardSharingDialog from "./BoardSharingDialog";
import { usePreferences } from "../../preferences/preferences";
import { t } from "../../preferences/translations";
import { fetchBoardSharing } from "../api/boardSharing";
import { getRegisteredAccountId } from "../../profile/api/registrationApi";
import UserAvatar from '../../../components/ui/UserAvatar';
import { useCurrentAvatar } from '../../profile/useCurrentAvatar';
import { demoRoomUrl, type DemoRoom } from '../api/demoRooms';

const assets = "/images/editor";
const tools = executableNodeKinds.map((type) => {
  const definition = nodeRegistry[type];
  return {
    type,
    tag: definition.toolTag,
    name: definition.toolName,
    summary: definition.toolSummary,
    icon: definition.icon,
    order: definition.toolOrder,
  };
}).sort((a, b) => a.order - b.order);

export function EditorToolPanel({
  ready,
  onAdd,
}: {
  ready: boolean;
  onAdd: (type: WorkflowNodeKind) => void;
}) {
  const [query, setQuery] = useState("");
  const matches = tools.filter((tool) =>
    `${tool.name} ${tool.type} ${tool.summary} ${tool.tag}`
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  );
  return (
    <aside
      className="editor-tool-panel"
      id="editor-node-tools"
      aria-label="節點工具"
    >
      <div className="editor-tool-heading">
        <h2>節點工具</h2>
        <p>選擇工具，開始串起你的工作自動化</p>
      </div>
      <div className="editor-tool-divider" />
      <label className="editor-tool-search">
        <img src={`${assets}/search.svg`} width={16} height={16} alt="" />
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="搜尋工具"
          aria-label="搜尋節點工具"
        />
      </label>
      <div className="editor-tool-list">
        {matches.map((tool) => (
          <button
            key={tool.type}
            type="button"
            className="editor-tool-card"
            disabled={!ready}
            title={!ready ? "目前無法新增節點" : undefined}
            onClick={() => ready && onAdd(tool.type)}
            aria-label={`新增${tool.name}`}
          >
            <span className="editor-tool-card-top">
              <img src={`${assets}/node-${tool.icon}.svg`} width={24} height={24} alt="" />
              <span className="editor-tool-card-name">{tool.name}</span>
              <img
                src={`${assets}/add.svg`}
                width={18.5}
                height={18.5}
                alt=""
              />
            </span>
            <span className="editor-tool-card-summary">{tool.summary}</span>
          </button>
        ))}
        {!matches.length && (
          <p className="editor-search-empty">找不到符合的工具</p>
        )}
      </div>
    </aside>
  );
}

export function EditorToolbar({
  readOnly = false,
  mode,
  onMode,
  activeAnnotation,
  onAnnotation,
  panelOpen,
  onTogglePanel,
  templatePanelOpen,
  onToggleTemplatePanel,
  onImport,
  onExport,
  commentMode,
  onStartComment,
}: {
  readOnly?: boolean;
  mode: "select" | "pan";
  onMode: (mode: "select" | "pan") => void;
  activeAnnotation?: "sticky" | "text" | "shape";
  panelOpen: boolean;
  onAnnotation: (kind: "sticky" | "text" | "shape") => void;
  onTogglePanel: () => void;
  templatePanelOpen?: boolean;
  onToggleTemplatePanel?: () => void;
  onImport?: () => void;
  onExport?: () => void;
  commentMode?: boolean;
  onStartComment?: () => void;
}) {
  const { language, toolbarPosition } = usePreferences();
  return (
    <div className="editor-dock" data-position={toolbarPosition} role="toolbar" aria-label={t(language, "toolbarLabel")}>
      <button
        type="button"
        title={t(language, "select")}
        aria-label={t(language, "select")}
        aria-pressed={!commentMode && !activeAnnotation && mode === "select"}
        onClick={() => onMode("select")}
      >
        <img src={`${assets}/select.svg`} width={24} height={24} alt="" />
      </button>
      <button
        type="button"
        title={t(language, "pan")}
        aria-label={t(language, "pan")}
        aria-pressed={!commentMode && !activeAnnotation && mode === "pan"}
        onClick={() => onMode("pan")}
      >
        <img src={`${assets}/pan.svg`} width={24} height={24} alt="" />
      </button>
      <span className="editor-dock-divider" />
      <button
        type="button"
        title={readOnly ? t(language, "stickyDisabled") : t(language, "sticky")}
        aria-label={t(language, "sticky")}
        disabled={readOnly}
        aria-pressed={!commentMode && activeAnnotation === "sticky"}
        onClick={() => !readOnly && onAnnotation("sticky")}
      >
        <img src={`${assets}/sticky.svg`} width={24} height={24} alt="" />
      </button>
      {(["text", "shape"] as const).map((icon) => (
        <button
          key={icon}
          type="button"
          aria-pressed={!commentMode && activeAnnotation === icon}
          title={readOnly ? t(language, icon === "text" ? "textDisabled" : "shapeDisabled") : t(language, icon)}
          aria-label={t(language, icon)}
          onClick={() => !readOnly && onAnnotation(icon)}
          disabled={readOnly}
        >
          <img src={`${assets}/${icon}.svg`} width={24} height={24} alt="" />
        </button>
      ))}
      <button type="button" title={t(language, "comment")} aria-label={t(language, "comment")}
        aria-pressed={commentMode} disabled={!onStartComment} onClick={onStartComment}>
        <img src={`${assets}/comment.svg`} width={24} height={24} alt="" />
      </button>
      <span className="editor-dock-divider" />
      <button
        type="button"
        className="editor-dock-wide"
        disabled={!onToggleTemplatePanel}
        title={onToggleTemplatePanel ? t(language, "template") : t(language, "templateUnavailable")}
        aria-label={onToggleTemplatePanel ? t(language, "template") : t(language, "templateUnavailable")}
        aria-expanded={onToggleTemplatePanel ? templatePanelOpen : undefined}
        aria-controls={templatePanelOpen ? "editor-template-catalog" : undefined}
        onClick={onToggleTemplatePanel}
      >
        <img src={`${assets}/template.svg`} width={24} height={24} alt="" />
      </button>
      <button
        type="button"
        className="editor-dock-wide"
        aria-expanded={panelOpen}
        aria-controls="editor-node-tools"
        aria-label={t(language, "nodes")}
        title={t(language, "nodes")}
        onClick={onTogglePanel}
      >
        <img src={`${assets}/nodes.svg`} width={24} height={24} alt="" />
      </button>
      <button type="button" className="editor-dock-wide" title={readOnly ? t(language, "importDisabled") : t(language, "import")} aria-label={t(language, "import")} disabled={readOnly || !onImport} onClick={readOnly ? undefined : onImport}>
        <Upload size={20} aria-hidden="true" />
      </button>
      <button type="button" className="editor-dock-wide" title={t(language, "export")} aria-label={t(language, "export")} disabled={!onExport} onClick={onExport}>
        <Download size={20} aria-hidden="true" />
      </button>
    </div>
  );
}

export function EditorHeaderActions({ connected, ready, collaborators, connectionStatus, connectionError, roomId, boardId, boardName, canManageSharing, localDraft = false, demoMode = false, demoRoom }: {
  connected: boolean; ready: boolean; collaborators: Collaborator[];
  connectionStatus: "connecting" | "connected" | "disconnected" | "error" | "disabled";
  connectionError: string; roomId: string; boardId?: string; boardName: string; canManageSharing: boolean; localDraft?: boolean;
  demoMode?: boolean; demoRoom?: DemoRoom;
}) {
  const currentAvatar = useCurrentAvatar();
  const online = connected && ready ? collaborators : [];
  const onlineCount = online.length;
  const [roomExpired, setRoomExpired] = useState(() => Boolean(demoRoom && demoRoom.expiresAt <= Date.now()));
  useEffect(() => {
    if (!demoRoom) { setRoomExpired(false); return; }
    const remaining = demoRoom.expiresAt - Date.now();
    setRoomExpired(remaining <= 0);
    if (remaining <= 0) return;
    const timer = window.setTimeout(() => setRoomExpired(true), remaining);
    return () => window.clearTimeout(timer);
  }, [demoRoom?.expiresAt]);
  const demoConnected = Boolean(demoRoom && !roomExpired && connected && ready && connectionStatus === 'connected');
  const demoLabel = !demoRoom ? '本機保存' : roomExpired ? '房間已到期' : demoConnected
    ? `${onlineCount} 人在線 · 即時協作`
    : connectionStatus === 'connecting' || (connected && !ready) ? '重新連線中' : '協作已斷線';
  const connectionLabel = localDraft ? "本機草稿" : connectionError || connectionStatus === "error" ? "連線錯誤" : connectionStatus === "connected" ? "即時連線" : connectionStatus === "connecting" ? "連線中" : connectionStatus === "disabled" ? "未啟用" : "已斷線";
  const [inviteMessage, setInviteMessage] = useState("");
  const [inviteLink, setInviteLink] = useState("");
  const [sharingOpen, setSharingOpen] = useState(false);
  const [verifiedShare, setVerifiedShare] = useState<{ boardId: string; account: string }>();
  const account = getRegisteredAccountId();
  const sharingVerified = Boolean(canManageSharing && account && verifiedShare?.account === account && verifiedShare.boardId === boardId);
  useEffect(() => {
    setVerifiedShare(undefined);
    setSharingOpen(false);
    if (!boardId || !account || !canManageSharing || localDraft) return;
    let current = true;
    // Verify the current sharing permission before exposing the editor action.
    void fetchBoardSharing(boardId, account).then(() => {
      if (current) setVerifiedShare({ boardId, account });
    }).catch(() => { /* 未確認分享權限時不顯示管理入口。 */ });
    return () => { current = false; };
  }, [boardId, account, canManageSharing, localDraft]);
  async function invite() {
    const link = window.location.href;
    try {
      await navigator.clipboard.writeText(link);
      setInviteMessage("協作連結已複製");
    } catch {
      setInviteLink(link);
      setInviteMessage("複製下方連結，邀請夥伴一起協作");
    }
  }
  const avatarImage = (avatarUrl: string | undefined, fallbackSrc: string | undefined, identity: string, size: number) => (
    <UserAvatar kind="guest" identity={identity} src={avatarUrl} fallbackSrc={fallbackSrc}
      width={size} height={size} alt="" className="editor-user-avatar" />
  );
  return (
    <>
      <details className="editor-session-menu">
        <summary
          aria-label="在線協作者"
          title={`目前 ${onlineCount} 人在線；查看在線協作者`}
        >
          <span className="editor-avatars">
            {online.slice(0, 3).map(({ clientId, avatarUrl, defaultAvatarUrl, color }, index) => (
              <span
                className={`editor-avatar editor-avatar-${index}`}
                key={clientId}
                style={color ? { borderColor: color, boxShadow: `0 0 0 1px ${color}` } : undefined}
              >
                {avatarImage(avatarUrl, defaultAvatarUrl, String(clientId), 24)}
              </span>
            ))}
            {onlineCount === 0 && (
              <span className="editor-avatar"><UserAvatar {...currentAvatar} width={24} height={24} alt="" className="editor-user-avatar" /></span>
            )}
            {onlineCount > 3 && (
              <span className="editor-avatar editor-avatar-more">
                +{onlineCount - 3}
              </span>
            )}
          </span>
          {demoMode ? <span className="demo-connection-status" role="status">
            {demoConnected && <span className="demo-connection-dot" aria-hidden="true" />}{demoLabel}
          </span> : <small className="editor-connection-state">WebSocket：{connectionLabel}</small>}
        </summary>
        <div className="editor-session-popover">
          <p role="status">
            {localDraft ? "本機草稿模式：編輯內容只保存在此瀏覽器，不會加入協作 Room。"
              : connectionStatus === "connected" ? (ready ? "WebSocket 已連線 · " + onlineCount + " 人在線" : "WebSocket 已連線，等待首次同步")
              : connectionStatus === "connecting" ? "WebSocket 連線中…"
              : connectionStatus === "error" || connectionError ? ready
                ? "即時協作暫時中斷；目前可離線編輯，伺服器同步狀態需重新確認。"
                : "WebSocket 連線失敗，尚未載入協作文件。"
              : connected ? "等待首次同步" : "WebSocket 已斷線，等待重新連線"}
          </p>
          {!localDraft && <p className="editor-room-id">Room：<code>{roomId}</code></p>}
          {demoRoom && <p>房間到期：{new Date(demoRoom.expiresAt).toLocaleString()}</p>}
          {demoRoom?.viewerToken && <button type="button" onClick={async () => {
            const url = demoRoomUrl(demoRoom.id, demoRoom.viewerToken!);
            try { await navigator.clipboard.writeText(url); }
            catch { window.prompt('複製檢視網址', url); }
          }}>複製檢視網址</button>}
          {connectionError && <p role="alert">{connectionError}</p>}
          {onlineCount > 0 && (
            <ul className="editor-collaborator-list" aria-label="在線使用者">
              {online.map(({ clientId, name, isSelf, avatarUrl, defaultAvatarUrl, color }) => (
                <li key={clientId}>
                  {color && <span className="editor-anonymous-color" style={{ backgroundColor: color }} aria-hidden="true" />}
                  {avatarImage(avatarUrl, defaultAvatarUrl, String(clientId), 20)}
                  <span>{name}</span>
                  {isSelf && <small>你</small>}
                </li>
              ))}
            </ul>
          )}
        </div>
      </details>
      {boardId && sharingVerified && !localDraft && <button type="button" className="editor-invite" onClick={() => setSharingOpen(true)} disabled={!ready}>
        分享
      </button>}
      {!boardId && <button type="button" className="editor-invite" onClick={invite} disabled={localDraft || !connected || !ready}>
        分享
      </button>}
      {sharingOpen && boardId && sharingVerified && <BoardSharingDialog key={boardId} boardId={boardId} boardName={boardName} onClose={() => setSharingOpen(false)} />}
      {inviteMessage && (
        <div className="editor-invite-notice" role="status">
          <span>{inviteMessage}</span>
          {inviteLink && (
            <input
              aria-label="協作連結"
              value={inviteLink}
              readOnly
              onFocus={(event) => event.target.select()}
            />
          )}
          <button
            type="button"
            aria-label="關閉通知"
            onClick={() => {
              setInviteMessage("");
              setInviteLink("");
            }}
          >
            ×
          </button>
        </div>
      )}
    </>
  );
}
