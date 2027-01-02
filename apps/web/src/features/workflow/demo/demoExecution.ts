import type {DemoConfirmation} from './useDemoConfirmation';
import { hasDiscordWebhook, sensitiveKey, sensitiveHeader } from '../../../../../../packages/shared/src/boardTransferUrl.js';
import { csrfAwareFetch } from '../../security/csrf';
import { getPreferences } from '../../preferences/preferences';
import { t, type TranslationKey } from '../../preferences/translations';
import type { DemoRoom } from '../api/demoRooms';
import type { Graph } from '../collaboration/useCollaborativeWorkflow';
import type { WorkflowNode } from '../types/workflow';
import type { NodeRun, WorkflowRun } from '../components/ExecutionPanel';

export const demoBase = (import.meta.env.VITE_API_BASE_URL || '/backend').replace(/\/$/, '');
const reasons: Record<string, TranslationKey> = {
  DEMO_INVALID: 'demoInvalid', DEMO_NODE: 'demoUnsupported', DEMO_LIMIT: 'demoLimit',
  DEMO_GRAPH_LIMIT: 'demoGraphLimit', DEMO_HTTP_METHOD: 'demoMethod', DEMO_HTTP_URL: 'demoUrl',
  DEMO_HTTP_HEADERS: 'demoHeaders', DEMO_HTTP_KEY: 'demoKey', DEMO_HTTP_RESPONSE: 'demoResponse',
  DEMO_HTTP_NETWORK: 'demoNetwork', DEMO_SIZE: 'demoSize', DEMO_TOO_LARGE: 'demoSize',
  DEMO_CONFIRM: 'demoConfirm', DEMO_DISCORD_URL: 'demoDiscordUrl', DEMO_DISCORD_LIMIT: 'demoDiscordLimit',
  DEMO_WEBHOOK: 'demoHookInvalid', DEMO_WEBHOOK_INVALID: 'demoHookInvalid', DEMO_PRIVATE_RESULT: 'demoPrivateResult',
  DEMO_PERMISSION: 'demoNoAccess', DEMO_BUSY: 'demoBusy', DEMO_RESULT_NOT_FOUND: 'demoGone', DEMO_ROOM_NOT_FOUND: 'demoGone',
};
function demoErrorKey(code?: string | null) {
  return code && Object.hasOwn(reasons, code) ? reasons[code] : undefined;
}
function message(code?: string, status?: number) {
  return t(getPreferences().language, demoErrorKey(code) ??
    (status === 403 ? 'demoNoAccess' : status === 429 ? 'demoBusy' : status === 404 ? 'demoGone'
      : status === 413 ? 'demoSize' : status === 400 ? 'demoInvalid' : 'demoService'));
}

export async function postDemo<T>(path: string, body: object, signal?: AbortSignal): Promise<T> {
  const timeout = AbortSignal.timeout(45000);
  const response = await csrfAwareFetch(demoBase + '/api/demo/' + path, {
    method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' },
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout, body: JSON.stringify(body),
  }).catch(() => { throw Error(message()); });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw Error(message(data?.code ?? data?.errorCode, response.status));
  return data as T;
}

export type PrivateInput = { url?: string; apiKey?: string; header?: 'Authorization' | 'X-API-Key'; boundUrl?: string; json?: string };
export type DemoInputs = Map<string, PrivateInput>;

export function validateDemoConfig(config: Record<string, unknown>) {
  const sensitive = (key: string) => sensitiveKey.test(key) || sensitiveHeader.test(key) ||
    /^(?:key|auth|signature|sig|.*[-_]token)$/i.test(key);
  const unsafe = (rows: unknown) => Array.isArray(rows) && rows.some(row =>
    sensitive(String(row?.name).trim()) || hasDiscordWebhook(row?.value) || /\b(?:bearer|basic)\s+\S+/i.test(row?.value));
  const url = String(config.url ?? '');
  if (unsafe(config.headers) || unsafe(config.query) || /https?:\/\/[^/]*@/i.test(url) || hasDiscordWebhook(url) ||
      [...new URLSearchParams(url.split('?')[1] ?? '').keys()].some(sensitive))
    throw Error(t(getPreferences().language, 'demoSensitive'));
}

// Secrets are attached to the request only. Never mutate, serialize or broadcast them with a node.
async function options(confirm: DemoConfirmation, signal: AbortSignal, nodes: WorkflowNode[], inputs: DemoInputs, room?: DemoRoom, sample = false, shareResult = false) {
  const language = getPreferences().language;
  const entries: [string, object][] = [];
  let triggerData: unknown;
  let confirmWrites = false;
  for (const node of nodes) {
    const config = node.data.config ?? {};
    const input = inputs.get(node.id);
    if (node.type === 'httpRequest') {
      validateDemoConfig(config);
      if (input?.apiKey && !sample) {
        if (!input.boundUrl || input.boundUrl !== config.url || config.urlMode === 'expression')
          throw Error(t(language, 'demoKey'));
        entries.push([node.id, { apiKey: input.apiKey, header: input.header, origin: new URL(input.boundUrl).origin }]);
      }
    }
    if (node.type === 'discord') {
      if (shareResult || sample) throw Error(t(language, 'demoPrivateResult'));
      if (!input?.url) throw Error(t(language, 'demoDiscordUrl'));
      entries.push([node.id, { url: input.url }]);
      confirmWrites = true;
    }
    if (node.type === 'webhookTrigger' && input?.json?.trim()) {
      try {
        triggerData = JSON.parse(input.json);
        if (!triggerData || typeof triggerData !== 'object' || Array.isArray(triggerData)) throw Error();
      } catch { throw Error(t(language, 'demoHookBadJson')); }
    }
  }
  if (shareResult && entries.length) throw Error(t(language, 'demoPrivateResult'));
  if (confirmWrites && !await confirm(t(language, 'demoConfirm'), signal)) throw Error(t(language, 'runCancelled'));
  return {
    ...(room && { roomId: room.id, token: room.token }), sample, shareResult, confirmWrites, triggerData,
    ...(entries.length ? { privateInputs: Object.fromEntries(entries) } : {}),
  };
}

function localize<T extends { errorCode?: string; error?: string | null }>(result: T, language = getPreferences().language): T {
  const key = demoErrorKey(result?.errorCode ?? result?.error);
  return key ? { ...result, error: t(language, key), errorCode: undefined } : result;
}

// Preserve the original codes in shared results so each viewer can switch languages.
export function localizeDemoRun(run: WorkflowRun, language = getPreferences().language): WorkflowRun {
  return { ...localize(run, language), nodeRuns: run.nodeRuns?.map(node => localize(node, language)) };
}

export async function runDemoWorkflow(graph: Graph, triggerId: string, room: DemoRoom | undefined,
    targetNodeId: string | undefined, signal: AbortSignal, inputs: DemoInputs, sample: boolean, shareResult: boolean, confirm: DemoConfirmation) {
  const needed = new Set([targetNodeId]);
  if (targetNodeId) {
    let size = 0;
    while (size !== needed.size) {
      size = needed.size;
      for (const edge of graph.edges) if (needed.has(edge.target)) needed.add(edge.source);
    }
  }
  const scope = targetNodeId ? graph.nodes.filter(node => needed.has(node.id)) : graph.nodes;
  const run = await postDemo<WorkflowRun>('runs', {
    graph: { nodes: graph.nodes, edges: graph.edges, groups: [] }, triggerId, targetNodeId,
    ...await options(confirm, signal, scope, inputs, room, sample, shareResult),
  }, signal);
  return localizeDemoRun(run);
}

export async function runDemoStep(node: WorkflowNode, inputItems: unknown[], room: DemoRoom | undefined,
    signal: AbortSignal, inputs: DemoInputs, confirm: DemoConfirmation) {
  return localize(await postDemo<NodeRun>('steps', { node, inputItems, ...await options(confirm, signal, [node], inputs, room) }, signal));
}
