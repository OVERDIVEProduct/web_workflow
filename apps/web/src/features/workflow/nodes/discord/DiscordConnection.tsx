import { useEffect, useRef, useState } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { isDiscordBroadcast, MAX_DISCORD_MEMBERS, type DiscordConfig, type DiscordMentionMode } from "../../../../../../../packages/shared/src/discordMessage.js";
import Checkbox from "../../../../components/ui/Checkbox";
import { usePreferences } from "../../../preferences/preferences";
import { t, type TranslationKey } from "../../../preferences/translations";
import { CsrfOriginError } from "../../../security/csrf";
import { fetchExecution, readExecutionJson } from "../../api/executionApi";
import DiscordEditDialog, { type Action, type Connection, type EditFields, type Editor } from "./DiscordEditDialog";
import { discordErrorKey } from "./discordErrors";

type Account = { accountId: string; connections: Connection[] };
// Only the owner's preview sees contact names. The board stores opaque IDs only.
export type DiscordSelection = { id: string; members: { id: string; name: string }[] };
type Props = {
  apiBase: string;
  boardId: string;
  selectedId: string;
  memberIds: string[];
  mentionMode: DiscordMentionMode;
  onChange: (patch: Partial<DiscordConfig>) => void;
  onConnection: (selection?: DiscordSelection) => void;
};

async function request(base: string, path: string, signal: AbortSignal, body?: object) {
  const response = await fetchExecution(base, path, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]), cache: "no-store", redirect: "error",
    ...(body && {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  });
  const result = await readExecutionJson(response);
  if (!response.ok) throw new Error(result?.code);
  return result;
}

function errorKey(error: unknown) {
  if (error instanceof CsrfOriginError) return "csrfOriginDenied";
  if (error instanceof Error && error.message === "LOGIN_REQUIRED") return "loginRequiredBoard";
  return (error instanceof Error && discordErrorKey(error.message)) || "discordUnavailable";
}

export default function DiscordConnection({ apiBase, boardId, selectedId, memberIds, mentionMode, onChange, onConnection }: Props) {
  const { language } = usePreferences();
  const [account, setAccount] = useState<Account>();
  const [attempt, setAttempt] = useState(0);
  const [pending, setPending] = useState<Action>();
  const [error, setError] = useState<TranslationKey>();
  const [verified, setVerified] = useState("");
  const [editor, setEditor] = useState<Editor>();
  const active = useRef<AbortController | null>(null);
  const path = "/boards/" + encodeURIComponent(boardId) + "/discord-connections";
  const current = account?.connections.find(entry => entry.id === selectedId);
  const members = current?.members ?? [];
  const available = memberIds.filter(id => members.some(member => member.id === id));
  const allSelected = members.length > 0 && available.length === members.length;
  const broadcast = isDiscordBroadcast(mentionMode);

  // A teammate's selection must survive opening the form, but can't authorize a test send.
  useEffect(() => {
    onConnection(current && { id: current.id, members: (current.members ?? []).map(({ id, name }) => ({ id, name })) });
    return () => onConnection(undefined);
  }, [current, onConnection]);

  useEffect(() => {
    const controller = new AbortController();
    setError(undefined);
    setAccount(undefined);
    request(apiBase, path, controller.signal).then(result => {
      if (!result?.accountId || !Array.isArray(result.connections)) throw new Error();
      if (!controller.signal.aborted) setAccount(result);
    }).catch(cause => {
      if (!controller.signal.aborted) setError(errorKey(cause));
    });
    return () => {
      controller.abort();
      active.current?.abort();
    };
  }, [apiBase, path, attempt]);

  function clearFeedback() {
    setError(undefined);
    setVerified("");
  }

  function edit(next?: Editor) {
    clearFeedback();
    setEditor(next);
  }

  function selectConnection(connectionId: string) {
    clearFeedback();
    onChange({ connectionId, memberIds: [], mentionMode: "none" });
  }

  function selectMode(mode: string) {
    if (isDiscordBroadcast(mode)) {
      const warning = t(language, mode === "everyone" ? "discordEveryoneWarning" : "discordHereWarning");
      if (!window.confirm(warning + "\n" + t(language, "discordConfirmAudience"))) return;
      onChange({ mentionMode: mode, memberIds: [], combine: true });
    } else if (mode === "none" || mode === "members") {
      onChange({ mentionMode: mode, memberIds: [] });
    }
  }

  async function submit(action: Action, fields: EditFields = {}) {
    if (!account || active.current) return;
    clearFeedback();
    const existing = action !== "test" && action !== "create";
    if (editor && "connection" in editor &&
        (editor.connection.id !== current?.id || editor.connection.revision !== current.revision)) {
      setEditor(undefined);
      return setError("discordChanged");
    }
    if (existing && !current) return;
    const controller = new AbortController();
    active.current = controller;
    setPending(action);
    try {
      const result = await request(apiBase, path, controller.signal, {
        action, expectedAccountId: account.accountId,
        ...(existing && { id: current?.id, revision: current?.revision }), ...fields,
      });
      if (controller.signal.aborted) return;
      if (action === "test" && result?.ok) {
        setVerified(result.webhookName || "Discord");
      } else if (action === "delete" && result?.ok) {
        setAccount({ ...account, connections: account.connections.filter(entry => entry.id !== selectedId) });
        selectConnection("");
      } else if (result?.connection?.id) {
        const updated: Connection = result.connection;
        const connections = action === "create" ? [...account.connections, updated]
          : account.connections.map(entry => entry.id === updated.id ? updated : entry);
        setAccount({ ...account, connections });
        if (action === "create") selectConnection(updated.id);
        // The vault replaces the opaque ID when someone changes a Discord user ID.
        // Never silently redirect this workflow to the new person.
        if (fields.memberId && memberIds.includes(fields.memberId) && !updated.members.some(member => member.id === fields.memberId))
          onChange({ memberIds: memberIds.filter(id => id !== fields.memberId) });
        edit();
      } else throw new Error();
    } catch (cause) {
      if (controller.signal.aborted) return;
      const key = errorKey(cause);
      if (["discordChanged", "discordForbidden", "loginRequiredBoard", "discordConnectionNotFound", "discordMemberMissing"].includes(key)) {
        setAccount(undefined);
        setEditor(undefined);
      }
      setError(key);
    } finally {
      active.current = null;
      if (!controller.signal.aborted) setPending(undefined);
    }
  }

  return (
    <div className="discord-field">
      <div className="discord-row">
        <label htmlFor="discord-connection">{t(language, "discordSendTo")}</label>
        <button type="button" className="discord-add" disabled={!account || !!pending} onClick={() => edit({ action: "create" })}>
          <Plus aria-hidden size={15} />{t(language, "discordAdd")}
        </button>
      </div>
      <div className="discord-row">
        <select id="discord-connection" className="nce-field-control" disabled={!account || !!pending}
          value={selectedId} onChange={event => selectConnection(event.target.value)}>
          <option value="">{t(language, !account && !error ? "processing" : "discordChooseConnection")}</option>
          {selectedId && !current && <option value={selectedId} disabled>
            {t(language, account ? "discordOtherConnection" : "discordLinked")}
          </option>}
          {account?.connections.map(entry => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
        </select>
        {current && <>
          <button type="button" disabled={!!pending} aria-label={t(language, "discordEdit")} title={t(language, "discordEdit")}
            onClick={() => edit({ action: "update", connection: current })}><Pencil aria-hidden size={16} /></button>
          <button type="button" disabled={!!pending} aria-label={t(language, "discordDelete")}
            title={t(language, "discordDelete")} onClick={() => {
              if (window.confirm(t(language, "discordDeleteConfirm", { name: current.name }))) void submit("delete");
            }}><Trash2 aria-hidden size={16} /></button>
        </>}
      </div>
      <div className="discord-field discord-audience">
        <label htmlFor="discord-mention-mode">{t(language, "discordAudience")}</label>
        <select id="discord-mention-mode" className="nce-field-control" disabled={!current || !!pending}
          value={mentionMode} onChange={event => selectMode(event.target.value)}>
          <option value="none">{t(language, "discordMentionNone")}</option>
          <option value="members">{t(language, "discordMentionMembers")}</option>
          <option value="everyone">{t(language, "discordMentionEveryone")}</option>
          <option value="here">{t(language, "discordMentionHere")}</option>
        </select>
        {broadcast && <p role="status" className="discord-notice">
          {t(language, mentionMode === "everyone" ? "discordEveryoneWarning" : "discordHereWarning")}
        </p>}
      </div>
      {current && mentionMode === "members" && <div className="discord-field discord-members" role="group" aria-labelledby="discord-members-title">
        <div className="discord-row">
          <span id="discord-members-title">{t(language, "discordMembers")}</span>
          <button type="button" className="discord-add" disabled={!!pending || members.length >= MAX_DISCORD_MEMBERS}
            onClick={() => edit({ action: "addMember", connection: current })}>
            <Plus aria-hidden size={15} />{t(language, "discordAddMember")}
          </button>
        </div>
        {members.length >= MAX_DISCORD_MEMBERS && <p>{t(language, "discordMemberLimit")}</p>}
        {available.length !== memberIds.length && <>
          <p className="discord-error" role="alert">{t(language, "discordMemberMissing")}</p>
          <button type="button" disabled={!!pending} onClick={() => onChange({ memberIds: available })}>{t(language, "discordRemoveMissing")}</button>
        </>}
        {!!members.length && <label className="discord-option discord-select-all" ref={label => {
          if (label?.control instanceof HTMLInputElement) label.control.indeterminate = !allSelected && available.length > 0;
        }}>
          <Checkbox checked={allSelected} disabled={!!pending || available.length !== memberIds.length}
            onChange={event => onChange({ memberIds: event.target.checked ? members.map(member => member.id) : [] })} />
          {t(language, "discordSelectAll")}
          <span aria-hidden>{available.length} / {members.length}</span>
        </label>}
        {members.map(member => {
          const editLabel = t(language, "discordEditNamed", { name: member.name });
          const deleteLabel = t(language, "discordDeleteNamed", { name: member.name });
          return <div className="discord-row" key={member.id}>
            <label className="discord-option">
              <Checkbox disabled={!!pending || available.length !== memberIds.length}
                checked={memberIds.includes(member.id)} onChange={event => onChange({
                  memberIds: event.target.checked ? [...memberIds, member.id] : memberIds.filter(id => id !== member.id),
                })} />
              <span>{member.name}</span>
            </label>
            <button type="button" aria-label={editLabel} title={editLabel} disabled={!!pending}
              onClick={() => edit({ action: "updateMember", connection: current, member })}><Pencil aria-hidden size={14} /></button>
            <button type="button" aria-label={deleteLabel} title={deleteLabel} disabled={!!pending}
              onClick={() => {
                if (window.confirm(t(language, "discordMemberDeleteConfirm", { name: member.name })))
                  void submit("deleteMember", { memberId: member.id });
              }}><Trash2 aria-hidden size={14} /></button>
          </div>;
        })}
        {!!members.length && <p>{t(language, "discordMemberHelp")}</p>}
      </div>}
      {!editor && error && <p className="discord-error" role="alert">{t(language, error)}</p>}
      {!account && error && <button type="button" onClick={() => setAttempt(attempt + 1)}>
        {t(language, error === "discordChanged" ? "discordReload" : "retry")}
      </button>}
      {editor && <DiscordEditDialog editor={editor} pending={pending} error={error} verified={verified}
        onInput={clearFeedback} onClose={() => edit()} onSubmit={submit} />}
    </div>
  );
}
