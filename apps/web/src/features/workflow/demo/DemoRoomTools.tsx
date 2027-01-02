import {useDemoConfirmation} from './useDemoConfirmation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useReactFlow, useViewport, ViewportPortal, type XYPosition } from '@xyflow/react';
import { X } from 'lucide-react';
import { usePreferences } from '../../preferences/preferences';
import { t, workflowStatus } from '../../preferences/translations';
import type { DemoRoom } from '../api/demoRooms';
import type { WorkflowRun } from '../components/ExecutionPanel';
import type { WorkflowNode } from '../types/workflow';
import { demoBase, postDemo } from './demoExecution';
import './demoRoomTools.css';

type Message = { id: string; authorId: string; authorName: string; body: string; createdAt: number };
type Thread = { id: string; point: XYPosition; resolved: boolean; messages: Message[] };
type Summary = { id: string; executorName: string; createdAt: string; status: string };
type Hook = { enabled: boolean; path?: string; secret?: string; method?: string };
type Tab = 'comments' | 'results' | 'webhook';
type Draft = { point?: XYPosition; threadId?: string; messageId?: string; text: string };
type Props = {
  room: DemoRoom; nodes: WorkflowNode[]; open: boolean; canRun: boolean; webhookRevision: number;
  onOpen: (value: boolean) => void; onShareRun: () => void; onView: (run: WorkflowRun) => void;
};

function Markers({threads, onSelect}: {threads: Thread[]; onSelect: (thread: Thread) => void}) {
  const {zoom} = useViewport();
  const {language} = usePreferences();
  return <ViewportPortal>
    {threads.map((thread, index) => !thread.resolved && <div className="board-comment-anchor" key={thread.id}
      style={{left: thread.point.x, top: thread.point.y, transform: 'scale(' + 1 / zoom + ')'}}>
      <button className="board-comment-marker demo-comment-marker nodrag nopan" type="button"
        aria-label={t(language, 'commentViewBy', {name: thread.messages[0].authorName})}
        title={thread.messages[0].body} onClick={() => onSelect(thread)}>{index + 1}</button>
    </div>)}
  </ViewportPortal>;
}

export function DemoRoomTools({room, nodes, open, onOpen, canRun, onShareRun, onView, webhookRevision}: Props) {
  const {confirm, confirmation} = useDemoConfirmation();
  const {language} = usePreferences();
  const flow = useReactFlow();
  const [tab, setTab] = useState<Tab>('comments');
  const [threads, setThreads] = useState<Thread[]>([]);
  const [runs, setRuns] = useState<Summary[]>([]);
  const [hook, setHook] = useState<Hook>();
  const hookVersion = useRef(0);
  const [draft, setDraft] = useState<Draft>();
  const [placing, setPlacing] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const version = useRef(0);
  const {id, token, role, permissions} = room;
  const canComment = role !== 'viewer' || permissions.allowViewerComments;
  const canRead = role !== 'viewer' || permissions.allowViewerResults;
  const trigger = nodes.find(node => node.type === 'webhookTrigger');
  const selected = tab === 'results' && !canRead ? 'comments' : tab;
  const request = useCallback(<T,>(kind: Tab, body: object, signal?: AbortSignal) =>
    postDemo<T>('rooms/' + encodeURIComponent(id) + '/' + kind, {token, ...body}, signal), [id, token]);

  // Refresh markers while the panel is closed. A slower poll must never replace a newer local edit.
  useEffect(() => {
    if (busy) return;
    const controller = new AbortController();
    const captured = version.current;
    const valid = () => !controller.signal.aborted && version.current === captured;
    let timer: number;
    async function poll() {
      try {
        const comments = await request<{threads: Thread[]}>('comments', {action: 'list'}, controller.signal);
        if (valid()) setThreads(comments.threads);
        if (valid() && open && selected === 'results' && canRead) {
          const history = await request<{runs: Summary[]}>('results', {}, controller.signal);
          if (valid()) setRuns(history.runs);
        }
      } catch (cause) { if (valid() && open) setError((cause as Error).message); }
      if (valid()) timer = window.setTimeout(poll, open ? 3500 : 8000);
    }
    void poll();
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [busy, open, selected, canRead, request]);

  useEffect(() => {
    // Invalidate any in-flight create/rotate response as well as the displayed secret.
    ++hookVersion.current;
    setHook(undefined);
    if (!open || selected !== 'webhook' || role !== 'owner') return;
    const controller = new AbortController();
    request<Hook>('webhook', {action: 'state'}, controller.signal).then(value => {
      if (!controller.signal.aborted) setHook(value);
    }).catch(cause => { if (!controller.signal.aborted) setError(cause.message); });
    return () => controller.abort();
  }, [open, selected, role, request, webhookRevision]);

  useEffect(() => {
    if (!open) { setPlacing(false); setError(''); return; }
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape' || document.querySelector('dialog[open]')) return;
      event.stopPropagation();
      if (placing) setPlacing(false);
      else onOpen(false);
    }
    document.addEventListener('keydown', escape, true);
    return () => document.removeEventListener('keydown', escape, true);
  }, [open, placing, onOpen]);

  async function perform(task: () => Promise<void>) {
    if (busy) return;
    version.current++;
    setBusy(true);
    setError('');
    try { await task(); }
    catch (cause) { setError((cause as Error).message); }
    finally { setBusy(false); }
  }
  function comment(body: object) {
    void perform(async () => {
      const response = await request<{threads: Thread[]}>('comments', body);
      setThreads(response.threads);
      setDraft(undefined);
    });
  }
  async function manage(action: 'create' | 'disable' | 'rotate') {
    if (action === 'rotate' && !await confirm(t(language, 'demoHookRotateConfirm'))) return;
    const current = hookVersion.current;
    void perform(async () => {
      const next = await request<Hook>('webhook', {action, triggerId: trigger?.id});
      if (current === hookVersion.current) setHook(next);
    });
  }
  function showThread(thread: Thread) {
    setTab('comments');
    onOpen(true);
    requestAnimationFrame(() => document.getElementById('room-thread-' + thread.id)?.scrollIntoView({block: 'nearest'}));
  }
  function compose(threadId?: string, message?: Message) {
    setDraft({threadId, messageId: message?.id, text: message?.body ?? ''});
  }
  const locale = language === 'zh-TW' ? 'zh-TW' : 'en-US';
  return <>
    {confirmation}
    <Markers threads={threads} onSelect={showThread} />
    {open && placing && canComment && <button type="button" className="board-comment-placement nodrag nopan"
      aria-label={t(language, 'demoChooseSpot')} onClick={event => {
        const bounds = event.currentTarget.getBoundingClientRect();
        const point = flow.screenToFlowPosition(event.detail ? {x: event.clientX, y: event.clientY} :
          {x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2});
        setDraft({point, text: ''});
        setPlacing(false);
      }} />}
    {open && createPortal(
      <aside className="demo-room-tools nodrag nopan nowheel" aria-label={t(language, 'demoRoomTools')}
        onPointerDown={event => event.stopPropagation()} onKeyDown={event => event.stopPropagation()}
        onClick={event => event.stopPropagation()}>
        <div className="demo-room-tools-row">
          <button aria-pressed={selected === 'comments'} onClick={() => setTab('comments')}>{t(language, 'boardComments')}</button>
          {canRead && <button aria-pressed={selected === 'results'} onClick={() => {setTab('results'); setPlacing(false);}}>{t(language, 'demoRoomRuns')}</button>}
          {role === 'owner' && <button aria-pressed={selected === 'webhook'} onClick={() => {setTab('webhook'); setPlacing(false);}}>{t(language, 'nodeTypeWebhook')}</button>}
          <button aria-label={t(language, 'close')} onClick={() => onOpen(false)}><X size={16} /></button>
        </div>
        {error && <p role="alert">{error}</p>}
        {selected === 'comments' && <>
          {canComment && !draft && <button onClick={() => setPlacing(!placing)}>
            {t(language, placing ? 'cancel' : 'demoPlaceComment')}</button>}
          {placing && canComment && <p role="status">{t(language, 'demoChooseSpot')}</p>}
          {draft && canComment && <form onSubmit={event => {
            event.preventDefault();
            comment({action: draft.messageId ? 'edit' : draft.threadId ? 'reply' : 'add',
              threadId: draft.threadId, messageId: draft.messageId, point: draft.point, body: draft.text});
          }}>
            <textarea autoFocus rows={3} value={draft.text} maxLength={2000} disabled={busy}
              aria-label={t(language, draft.threadId ? 'commentReplyPlaceholder' : 'demoPlaceComment')}
              onChange={event => setDraft({...draft, text: event.target.value})} />
            <div className="demo-room-tools-row">
              <button type="submit" disabled={busy || !draft.text.trim()}>
                {t(language, draft.messageId ? 'save' : draft.threadId ? 'commentSubmitReply' : 'demoAddMessage')}</button>
              <button type="button" disabled={busy} onClick={() => setDraft(undefined)}>{t(language, 'cancel')}</button>
            </div>
          </form>}
          {!threads.length && !draft && <p>{t(language, 'commentEmptyBoard')}</p>}
          <div className="demo-room-thread-list">
            {threads.map((thread, index) => <article key={thread.id} id={'room-thread-' + thread.id}>
              <div className="demo-room-tools-row">
                <button onClick={() => void flow.setCenter(thread.point.x, thread.point.y, {zoom: 1})}>#{index+1} {t(language, 'demoLocate')}</button>
                {thread.resolved && <strong>{t(language, 'commentResolved')}</strong>}
                {role !== 'viewer' && <button disabled={busy || !!draft} onClick={() =>
                  comment({action:'resolve', threadId:thread.id, resolved:!thread.resolved})}>
                  {t(language, thread.resolved ? 'demoReopen' : 'demoResolve')}</button>}
              </div>
              {thread.messages.map(message => <div key={message.id}>
                <b>{message.authorName}</b> <small>{new Date(message.createdAt).toLocaleString(locale)}</small>
                <p>{message.body}</p>
                {canComment && <div className="demo-room-tools-row">
                  {message.authorId === room.participantId && <button disabled={busy || !!draft}
                    onClick={() => compose(thread.id, message)}>{t(language, 'commentEdit')}</button>}
                  {(message.authorId === room.participantId || role === 'owner') && <button disabled={busy || !!draft}
                    onClick={async () => { if (await confirm(t(language, 'demoDeleteMessage')))
                      comment({action:'delete', threadId:thread.id, messageId:message.id}); }}>{t(language, 'commentDelete')}</button>}
                </div>}
              </div>)}
              {canComment && !thread.resolved && <button disabled={busy || !!draft} onClick={() => compose(thread.id)}>
                {t(language, 'commentReplyPlaceholder')}</button>}
            </article>)}
          </div>
        </>}
        {selected === 'results' && canRead && <>
          <p>{t(language, 'demoRunsNote')}</p>
          {canRun && <button onClick={async () => {if (await confirm(t(language, 'demoRunShareConfirm'))) onShareRun();}}>
            {t(language, 'demoRunShare')}</button>}
          {!runs.length && <p>{t(language, 'demoRunsEmpty')}</p>}
          {runs.map(run => <button disabled={busy} key={run.id} onClick={() => void perform(async () => {
            const detail = await request<{run: WorkflowRun}>('results', {runId: run.id});
            onView(detail.run);
          })}>{run.executorName} · {workflowStatus(language, run.status)} · {new Date(run.createdAt).toLocaleString(locale)}</button>)}
        </>}
        {selected === 'webhook' && role === 'owner' && <>
          <p>{t(language, 'demoHookHelp')}</p>
          {hook?.enabled && hook.path && <>
            <code>{hook.method} {new URL(demoBase + hook.path, location.origin).href}</code>
            {hook.secret && <><p>{t(language, 'demoHookSecret')}</p><code>Authorization: Bearer {hook.secret}</code></>}
            <button disabled={busy} onClick={() => manage('rotate')}>{t(language, 'demoHookRotate')}</button>
            <button disabled={busy} onClick={() => manage('disable')}>{t(language, 'demoHookOff')}</button>
          </>}
          {hook && !hook.enabled && <button disabled={busy || !trigger} onClick={() => manage('create')}>{t(language, 'demoHookCreate')}</button>}
        </>}
      </aside>, document.body)}
  </>;
}
