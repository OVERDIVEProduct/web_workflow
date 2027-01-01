import type { Collaborator } from "../collaboration/useCollaborativeWorkflow";
import { useContext, useEffect, useState } from "react";
import { isAutomaticTrigger, type WorkflowNodeKind } from "../types/workflow";
import { executableNodeKinds, nodeRegistry } from "../nodes/registry";
import { Upload } from "lucide-react";
import BoardSharingDialog from "./BoardSharingDialog";
import { usePreferences } from "../../preferences/preferences";
import { t, type TranslationKey } from "../../preferences/translations";
import { fetchBoardSharing } from "../api/boardSharing";
import { getRegisteredAccountId } from "../../profile/api/registrationApi";
import UserAvatar from '../../../components/ui/UserAvatar';
import { useCurrentAvatar } from '../../profile/useCurrentAvatar';
import type { DemoRoom } from '../api/demoRooms';
import { DemoContext } from '../demo/DemoContext';

const assets = "/images/editor";
const nodeTextKeys: Record<Exclude<WorkflowNodeKind, 'stickyNote'>, { name: TranslationKey; summary: TranslationKey }> = {
  manualTrigger: { name: 'nodeManualTrigger', summary: 'nodeManualTriggerSummary' },
  webhookTrigger: { name: 'nodeWebhookTrigger', summary: 'nodeWebhookTriggerSummary' },
  scheduleTrigger: { name: 'nodeScheduleTrigger', summary: 'nodeScheduleTriggerSummary' },
  httpRequest: { name: 'nodeHttpRequest', summary: 'nodeHttpRequestSummary' },
  discord: { name: 'nodeDiscord', summary: 'discordNodeDescription' },
  filter: { name: 'nodeFilter', summary: 'nodeFilterSummary' },
  if: { name: 'nodeIf', summary: 'nodeIfSummary' },
  set: { name: 'nodeSet', summary: 'nodeSetSummary' },
  sort: { name: 'nodeSort', summary: 'nodeSortSummary' },
  limit: { name: 'nodeLimit', summary: 'nodeLimitSummary' },
  splitOut: { name: 'nodeSplitOut', summary: 'nodeSplitOutSummary' },
  output: { name: 'nodeOutput', summary: 'nodeOutputSummary' },
};
const toolbarAssets = `${assets}/toolbar`;
const tools = executableNodeKinds.map((type) => {
  const definition = nodeRegistry[type];
  return {
    type,
    tag: definition.toolTag,
    nameKey: nodeTextKeys[type].name,
    summaryKey: nodeTextKeys[type].summary,
    icon: definition.icon,
    Icon: definition.Icon,
    order: definition.toolOrder,
  };
}).sort((a, b) => a.order - b.order);

export function EditorToolPanel({
  ready,
  showAutomaticTriggers,
  showDemoWebhook = false,
  showDiscord,
  onAdd,
}: {
  ready: boolean;
  showAutomaticTriggers: boolean;
  showDemoWebhook?: boolean;
  showDiscord: boolean;
  onAdd: (type: WorkflowNodeKind) => void;
}) {
  const { language } = usePreferences();
  const [query, setQuery] = useState("");
  const matches = tools.filter((tool) =>
    (showAutomaticTriggers || !isAutomaticTrigger(tool.type) || (showDemoWebhook && tool.type === 'webhookTrigger')) &&
    (showDiscord || tool.type !== "discord") &&
    `${t(language, tool.nameKey)} ${t("zh-TW", tool.nameKey)} ${t("en", tool.nameKey)} ${tool.type} ${nodeRegistry[tool.type].name} ${t(language, tool.summaryKey)} ${tool.tag}`
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  );
  return (
    <aside
      className="editor-tool-panel"
      id="editor-node-tools"
      aria-label={t(language, "nodes")}
    >
      <div className="editor-tool-heading">
        <h2>{t(language, "nodes")}</h2>
        <p>{t(language, "nodeToolsDescription")}</p>
      </div>
      <div className="editor-tool-divider" />
      <label className="editor-tool-search">
        <img src={`${assets}/search.svg`} width={16} height={16} alt="" />
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t(language, "searchTools")}
          aria-label={t(language, "searchNodeTools")}
        />
      </label>
      <div className="editor-tool-list">
        {matches.map((tool) => (
          <button
            key={tool.type}
            type="button"
            className="editor-tool-card"
            disabled={!ready}
            title={!ready ? t(language, "cannotAddNodeNow") : undefined}
            onClick={() => ready && onAdd(tool.type)}
            aria-label={t(language, "addNamedNode", { name: t(language, tool.nameKey) })}
          >
            <span className="editor-tool-card-top">
              {tool.Icon ? <tool.Icon aria-hidden="true" size={24} />
                : <img src={`${assets}/node-${tool.icon}.svg`} width={24} height={24} alt="" />}
              <span className="editor-tool-card-name">{t(language, tool.nameKey)}</span>
              <img
                src={`${assets}/add.svg`}
                width={18.5}
                height={18.5}
                alt=""
              />
            </span>
            <span className="editor-tool-card-summary">{t(language, tool.summaryKey)}</span>
          </button>
        ))}
        {!matches.length && (
          <p className="editor-search-empty">{t(language, "noMatchingTools")}</p>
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
    <div className="editor-dock" data-position={toolbarPosition} role="toolbar" aria-orientation={toolbarPosition === "side" ? "vertical" : "horizontal"} aria-label={t(language, "toolbarLabel")}>
      <button
        type="button"
        title={t(language, "select")}
        aria-label={t(language, "select")}
        aria-pressed={!commentMode && !activeAnnotation && mode === "select"}
        onClick={() => onMode("select")}
      >
        <img src={`${toolbarAssets}/select.svg`} width={24} height={24} alt="" />
      </button>
      <button
        type="button"
        title={t(language, "pan")}
        aria-label={t(language, "pan")}
        aria-pressed={!commentMode && !activeAnnotation && mode === "pan"}
        onClick={() => onMode("pan")}
      >
        <img src={`${toolbarAssets}/pan.svg`} width={24} height={24} alt="" />
      </button>
      <span className="editor-dock-divider" aria-hidden="true" />
      <button
        type="button"
        title={readOnly ? t(language, "stickyDisabled") : t(language, "sticky")}
        aria-label={t(language, "sticky")}
        disabled={readOnly}
        aria-pressed={!commentMode && activeAnnotation === "sticky"}
        onClick={() => !readOnly && onAnnotation("sticky")}
      >
        <img src={`${toolbarAssets}/sticky.svg`} width={24} height={24} alt="" />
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
          <img src={`${toolbarAssets}/${icon}.svg`} width={24} height={24} alt="" />
        </button>
      ))}
      <button data-tour="comment" type="button" title={t(language, "comment")} aria-label={t(language, "comment")}
        aria-pressed={commentMode} disabled={!onStartComment} onClick={onStartComment}>
        <img src={`${toolbarAssets}/comment.svg`} width={24} height={24} alt="" />
      </button>
      <span className="editor-dock-divider" aria-hidden="true" />
      <button
        type="button"
        className="editor-dock-wide"
        data-tour="catalog"
        disabled={!onToggleTemplatePanel}
        title={onToggleTemplatePanel ? t(language, "template") : t(language, "templateUnavailable")}
        aria-label={onToggleTemplatePanel ? t(language, "template") : t(language, "templateUnavailable")}
        aria-expanded={onToggleTemplatePanel ? templatePanelOpen : undefined}
        aria-controls={templatePanelOpen ? "editor-template-catalog" : undefined}
        onClick={onToggleTemplatePanel}
      >
        <img src={`${toolbarAssets}/template.svg`} width={24} height={24} alt="" />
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
        <img src={`${toolbarAssets}/nodes.svg`} width={24} height={24} alt="" />
      </button>
      <button type="button" className="editor-dock-wide" title={readOnly ? t(language, "importDisabled") : t(language, "import")} aria-label={t(language, "import")} disabled={readOnly || !onImport} onClick={readOnly ? undefined : onImport}>
        <img src={`${toolbarAssets}/import.svg`} width={24} height={24} alt="" />
      </button>
      <button type="button" className="editor-dock-wide" title={t(language, "export")} aria-label={t(language, "export")} disabled={!onExport} onClick={onExport}>
        <Upload size={24} aria-hidden="true" />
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
  const { language } = usePreferences();
  const currentAvatar = useCurrentAvatar();
  const demo = useContext(DemoContext);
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
  const demoLabel = !demoRoom ? t(language, 'localSave') : roomExpired ? t(language, 'roomExpired') : demoConnected
    ? t(language, 'usersOnlineRealtime', { count: onlineCount })
    : connectionStatus === 'connecting' || (connected && !ready) ? t(language, 'reconnecting') : t(language, 'collaborationDisconnected');
  const connectionLabel = localDraft ? t(language, 'localDraft') : connectionError || connectionStatus === "error" ? t(language, 'connectionError') : connectionStatus === "connected" ? t(language, 'liveConnection') : connectionStatus === "connecting" ? t(language, 'connecting') : connectionStatus === "disabled" ? t(language, 'notEnabled') : t(language, 'disconnected');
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
      setInviteMessage(t(language, 'collaborationLinkCopied'));
    } catch {
      setInviteLink(link);
      setInviteMessage(t(language, 'copyLinkToInviteCollaborators'));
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
          aria-label={t(language, 'onlineCollaborators')}
          title={t(language, 'onlineCollaboratorsCount', { count: onlineCount })}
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
          </span> : <small className="editor-connection-state">{connectionLabel}</small>}
        </summary>
        <div className="editor-session-popover">
          <p role="status">
            {localDraft ? t(language, 'localDraftCollaborationNotice')
              : connectionStatus === "connected" ? (ready ? t(language, 'websocketOnlineCount', { count: onlineCount }) : t(language, 'websocketWaitingSync'))
              : connectionStatus === "connecting" ? t(language, 'websocketConnecting')
              : connectionStatus === "error" || connectionError ? ready
                ? t(language, 'collaborationOfflineSyncUnconfirmed')
                : t(language, 'websocketFailedDocumentNotLoaded')
              : connected ? t(language, 'waitingInitialSync') : t(language, 'websocketDisconnectedReconnecting')}
          </p>
          {!localDraft && !demoMode && <p className="editor-room-id">Room：<code>{roomId}</code></p>}
          {demoRoom && <p>{t(language, 'roomExpiresAt', { date: new Date(demoRoom.expiresAt).toLocaleString(language === 'en' ? 'en-US' : 'zh-TW') })}</p>}
          {demoRoom && <button type="button" onClick={event => {
            event.currentTarget.closest('details')?.removeAttribute('open');
            demo?.open('share');
          }}>{t(language, 'demoRoomSettings')}</button>}
          {connectionError && <p role="alert">{connectionError}</p>}
          {onlineCount > 0 && (
            <ul className="editor-collaborator-list" aria-label={t(language, 'onlineUsers')}>
              {online.map(({ clientId, name, isSelf, avatarUrl, defaultAvatarUrl, color }) => (
                <li key={clientId}>
                  {color && <span className="editor-anonymous-color" style={{ backgroundColor: color }} aria-hidden="true" />}
                  {avatarImage(avatarUrl, defaultAvatarUrl, String(clientId), 20)}
                  <span>{demoRoom && isSelf ? demoRoom.nickname : name}</span>
                  {isSelf && <small>{t(language, 'you')}</small>}
                </li>
              ))}
            </ul>
          )}
        </div>
      </details>
      {boardId && sharingVerified && !localDraft && <button type="button" className="editor-invite" onClick={() => setSharingOpen(true)} disabled={!ready}>
        {t(language, 'share')}
      </button>}
      {demoMode && <button type="button" className="editor-invite" aria-haspopup="dialog" onClick={() => demo?.open('share')} disabled={!ready || !demo}>
        {t(language, !demoRoom || demoRoom.role === 'owner' || (demoRoom.role === 'editor' && demoRoom.permissions.allowEditorShare) ? 'share' : 'demoRoomSettings')}
      </button>}
      {!boardId && !demoMode && <button type="button" className="editor-invite" onClick={invite} disabled={localDraft || !connected || !ready}>
        {t(language, 'share')}
      </button>}
      {sharingOpen && boardId && sharingVerified && <BoardSharingDialog key={boardId} boardId={boardId} boardName={boardName} onClose={() => setSharingOpen(false)} />}
      {inviteMessage && (
        <div className="editor-invite-notice" role="status">
          <span>{inviteMessage}</span>
          {inviteLink && (
            <input
              aria-label={t(language, 'collaborationLink')}
              value={inviteLink}
              readOnly
              onFocus={(event) => event.target.select()}
            />
          )}
          <button
            type="button"
            aria-label={t(language, 'dismissNotice')}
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
