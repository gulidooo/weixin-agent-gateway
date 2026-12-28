// Reverse WebSocket Worker Pool inside the WeixinAccount Durable Object.
// Local Macs / hosts connect outbound to GET /ws/agent with Bearer BRIDGE_TOKEN,
// eliminating public tunnels while providing sub-second liveness detection,
// priority-based multi-Mac failover, and graceful cloud fallback.
import {
  getWebhookStrategy,
  type NormalizedWeixinEvent,
  type WebhookTarget,
} from './webhook-adapter';

export const WS_WORKER_TAG = 'agent-worker';
export const DEFAULT_HEARTBEAT_INTERVAL_MS = 15_000;
export const DEFAULT_WORKER_STALE_MS = 45_000;
export const DEFAULT_WS_ACK_TIMEOUT_MS = 3_000;
export const BUILTIN_WS_RUNTIMES = ['agy', 'codex', 'pi', 'orca'] as const;

export interface WorkerModelInfo {
  id: string;
  label: string;
}

export interface WorkerEffortInfo {
  id: string;
  label: string;
}

export interface WorkerWorkspaceInfo {
  name: string;
  label: string;
  owners?: string[];
  exclusive?: boolean;
}

export interface WorkerMeta {
  workerId: string;
  runtime: string;
  priority: number;
  label: string;
  connectedAt: number;
  lastSeenAt: number;
  ready: boolean;
  readyReason?: string;
  supportsModel: boolean;
  supportsEffort: boolean;
  supportsWorkspace: boolean;
  defaultModel?: string;
  defaultEffort?: string;
  defaultWorkspace?: string;
  models?: WorkerModelInfo[];
  efforts?: WorkerEffortInfo[];
  workspaces?: WorkerWorkspaceInfo[];
}

export interface WorkerSummary extends WorkerMeta {
  healthy: boolean;
  lastSeenAgoMs: number;
}

export interface WsDispatchResult {
  ok: boolean;
  workerId?: string;
  label?: string;
  runtime?: string;
  tried: string[];
  reason?: 'no_online_workers' | 'all_workers_failed' | 'workspace_unavailable';
  missingWorkspace?: string;
}

export interface WsPoolOptions {
  heartbeatIntervalMs?: number;
  staleTimeoutMs?: number;
  ackTimeoutMs?: number;
}

export interface LiveLogEntry {
  ts: number;
  text: string;
}

export interface LiveTaskProgress {
  sessionId: string;
  messageId: string;
  workerId: string;
  workerLabel: string;
  workspace?: string;
  model?: string;
  currentStep: string;
  stepCount: number;
  completedSteps: string[];
  liveLogs?: LiveLogEntry[];
  startedAt: number;
  updatedAt: number;
}

export interface WsRpcResult {
  ok: boolean;
  workerId?: string;
  workerLabel?: string;
  runtime?: string;
  data?: unknown;
  error?: string;
}

export interface WsInboundResult {
  kind: 'ping' | 'ack' | 'nack' | 'result' | 'capabilities' | 'progress' | 'status' | 'rpc_result' | 'ignored';
  workerId?: string;
  workerLabel?: string;
  runtime?: string;
  sessionId?: string;
  deliveryId?: string;
  messageId?: string;
  rpcId?: string;
  rpcData?: unknown;
  ok?: boolean;
  repliedViaMcp?: boolean;
  ready?: boolean;
  readyReason?: string;
  progressText?: string;
  typing?: boolean;
  liveProgress?: LiveTaskProgress;
  conversationId?: string;
  workspace?: string;
  error?: string;
}

interface PendingAck {
  socket: WebSocket;
  workerId: string;
  resolve: (outcome: { ok: boolean; reason?: string }) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface PendingRpc {
  socket: WebSocket;
  workerId: string;
  workerLabel: string;
  runtime: string;
  resolve: (outcome: WsRpcResult) => void;
  timer: ReturnType<typeof setTimeout>;
}

const WORKER_ID_RE = /^[a-zA-Z0-9._-]{1,64}$/;
const RUNTIME_RE = /^[a-z0-9_-]{1,32}$/;

function sanitizeWorkerId(raw: string | null | undefined): string {
  const trimmed = raw?.trim() ?? '';
  if (WORKER_ID_RE.test(trimmed)) return trimmed;
  const cleaned = trimmed.replace(/[^a-zA-Z0-9._-]/g, '-').replace(/^-+|-+$/g, '').slice(0, 64);
  return cleaned || `worker-${crypto.randomUUID().slice(0, 8)}`;
}

function sanitizeRuntime(raw: string | null | undefined): string {
  const trimmed = raw?.trim().toLowerCase() ?? '';
  if (RUNTIME_RE.test(trimmed)) return trimmed;
  return 'agy';
}

function sanitizePriority(raw: string | null | undefined): number {
  if (!raw || !raw.trim()) return 0;
  const n = Number(raw);
  if (!Number.isFinite(n)) return 0;
  return Math.max(-1000, Math.min(1000, Math.trunc(n)));
}

function sanitizeLabel(raw: string | null | undefined, fallback: string): string {
  const cleaned = (raw ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim()
    .slice(0, 64);
  return cleaned || fallback;
}

function sanitizeModels(raw: unknown): WorkerModelInfo[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: WorkerModelInfo[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const id = typeof obj.id === 'string' ? obj.id.trim().slice(0, 80) : '';
    if (!id || !/^[a-zA-Z0-9._/(): -]{2,80}$/.test(id)) continue;
    const key = id.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const label =
      typeof obj.label === 'string' && obj.label.trim()
        ? obj.label.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 80)
        : id;
    out.push({ id, label });
    if (out.length >= 40) break;
  }
  return out;
}

function sanitizeEfforts(raw: unknown): WorkerEffortInfo[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: WorkerEffortInfo[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const id = typeof obj.id === 'string' ? obj.id.trim().toLowerCase().slice(0, 32) : '';
    if (!id || !/^[a-z0-9._-]{1,32}$/.test(id)) continue;
    if (seen.has(id)) continue;
    seen.add(id);
    const label =
      typeof obj.label === 'string' && obj.label.trim()
        ? obj.label.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 64)
        : id;
    out.push({ id, label });
    if (out.length >= 12) break;
  }
  return out;
}

function sanitizeWorkspaces(raw: unknown): WorkerWorkspaceInfo[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: WorkerWorkspaceInfo[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const name = typeof obj.name === 'string' ? obj.name.trim().slice(0, 80) : '';
    if (!name || !/^[a-zA-Z0-9._\u4e00-\u9fff-]{1,80}$/.test(name)) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const label =
      typeof obj.label === 'string' && obj.label.trim()
        ? obj.label.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 80)
        : name;
    out.push({ name, label });
    if (out.length >= 25) break;
  }
  return out;
}

export function parseWorkerParams(request: Request): Omit<WorkerMeta, 'connectedAt' | 'lastSeenAt' | 'ready' | 'readyReason' | 'supportsModel' | 'supportsEffort' | 'supportsWorkspace' | 'models' | 'efforts' | 'workspaces'> {
  const url = new URL(request.url);
  const workerId = sanitizeWorkerId(request.headers.get('X-Worker-Id') ?? url.searchParams.get('workerId'));
  const runtime = sanitizeRuntime(request.headers.get('X-Worker-Runtime') ?? url.searchParams.get('runtime'));
  const priority = sanitizePriority(request.headers.get('X-Worker-Priority') ?? url.searchParams.get('priority'));
  const label = sanitizeLabel(request.headers.get('X-Worker-Label') ?? url.searchParams.get('label'), workerId);
  return { workerId, runtime, priority, label };
}

/**
 * Resolves the HTTP webhook fallback target when no healthy WS worker is online
 * for a requested local runtime (e.g. 'agy' or 'orca').
 *
 * - WS_OFFLINE_FALLBACK = 'none' | 'queue' | 'off' -> null (hold in outbox until a Mac reconnects)
 * - WS_OFFLINE_FALLBACK = '<targetName>' -> that specific configured HTTP webhook target
 * - unset or 'auto' -> 'grok' target if configured, otherwise defaultTarget (if distinct)
 */
export function resolveWsOfflineFallback(
  rawPolicy: string | undefined,
  targets: ReadonlyMap<string, WebhookTarget>,
  defaultTarget: WebhookTarget | null,
  requestedTarget: string,
): WebhookTarget | null {
  const policy = rawPolicy?.trim().toLowerCase() ?? '';
  if (policy === 'none' || policy === 'queue' || policy === 'off') return null;

  const normalizedReq = requestedTarget.trim().toLowerCase();
  if (policy && policy !== 'auto') {
    if (policy === normalizedReq) return null;
    return targets.get(policy) ?? null;
  }

  const grok = targets.get('grok');
  if (grok && grok.name !== normalizedReq) return grok;
  if (defaultTarget && defaultTarget.name !== normalizedReq) return defaultTarget;
  return null;
}

function readAttachment(ws: WebSocket): WorkerMeta | null {
  try {
    const raw = ws.deserializeAttachment();
    if (!raw || typeof raw !== 'object') return null;
    const obj = raw as Partial<WorkerMeta>;
    if (typeof obj.workerId !== 'string' || typeof obj.runtime !== 'string') return null;
    return {
      workerId: obj.workerId,
      runtime: obj.runtime,
      priority: typeof obj.priority === 'number' ? obj.priority : 0,
      label: typeof obj.label === 'string' && obj.label ? obj.label : obj.workerId,
      connectedAt: typeof obj.connectedAt === 'number' ? obj.connectedAt : Date.now(),
      lastSeenAt: typeof obj.lastSeenAt === 'number' ? obj.lastSeenAt : Date.now(),
      ready: obj.ready !== false,
      supportsModel: obj.supportsModel !== false,
      supportsEffort: obj.supportsEffort === true,
      supportsWorkspace: obj.supportsWorkspace !== false,
      ...(typeof obj.defaultModel === 'string' && obj.defaultModel ? { defaultModel: obj.defaultModel } : {}),
      ...(typeof obj.defaultEffort === 'string' && obj.defaultEffort ? { defaultEffort: obj.defaultEffort } : {}),
      ...(typeof obj.defaultWorkspace === 'string' && obj.defaultWorkspace ? { defaultWorkspace: obj.defaultWorkspace } : {}),
      ...(typeof obj.readyReason === 'string' && obj.readyReason ? { readyReason: obj.readyReason } : {}),
      ...(Array.isArray(obj.models) ? { models: sanitizeModels(obj.models) } : {}),
      ...(Array.isArray(obj.efforts) ? { efforts: sanitizeEfforts(obj.efforts) } : {}),
      ...(Array.isArray(obj.workspaces) ? { workspaces: sanitizeWorkspaces(obj.workspaces) } : {}),
    };
  } catch {
    return null;
  }
}

function safeClose(ws: WebSocket, code: number, reason: string): void {
  try {
    ws.close(code, reason);
  } catch {
    // Socket may already be closed.
  }
}

export class WsWorkerPool {
  private readonly pending = new Map<string, PendingAck>();
  private readonly pendingRpcs = new Map<string, PendingRpc>();
  private readonly activeTasks = new Map<string, LiveTaskProgress>();
  private readonly heartbeatIntervalMs: number;
  private readonly staleTimeoutMs: number;
  private readonly ackTimeoutMs: number;

  constructor(
    private readonly ctx: DurableObjectState,
    options: WsPoolOptions = {},
  ) {
    this.heartbeatIntervalMs = options.heartbeatIntervalMs ?? DEFAULT_HEARTBEAT_INTERVAL_MS;
    this.staleTimeoutMs = options.staleTimeoutMs ?? DEFAULT_WORKER_STALE_MS;
    this.ackTimeoutMs = options.ackTimeoutMs ?? DEFAULT_WS_ACK_TIMEOUT_MS;
  }

  /** Accepts an authenticated WebSocket upgrade and registers the worker node. */
  accept(request: Request, now = Date.now()): { response: Response; meta: WorkerMeta } {
    const params = parseWorkerParams(request);
    const readyHeader = request.headers.get('X-Worker-Ready');
    const supportsLocalCaps = (BUILTIN_WS_RUNTIMES as readonly string[]).includes(params.runtime);
    const meta: WorkerMeta = {
      ...params,
      connectedAt: now,
      lastSeenAt: now,
      ready: readyHeader ? readyHeader.toLowerCase() !== 'false' : true,
      supportsModel: supportsLocalCaps,
      supportsEffort: false,
      supportsWorkspace: supportsLocalCaps,
    };

    // Replace any stale/duplicate socket carrying the same workerId.
    for (const existing of this.ctx.getWebSockets(WS_WORKER_TAG)) {
      const existingMeta = readAttachment(existing);
      if (existingMeta?.workerId === meta.workerId) {
        this.failPendingForSocket(existing, 'replaced_by_reconnect');
        safeClose(existing, 4000, 'replaced_by_reconnect');
      }
    }

    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    this.ctx.acceptWebSocket(server, [WS_WORKER_TAG]);
    server.serializeAttachment(meta);

    try {
      server.send(
        JSON.stringify({
          type: 'welcome',
          workerId: meta.workerId,
          runtime: meta.runtime,
          priority: meta.priority,
          label: meta.label,
          heartbeatIntervalMs: this.heartbeatIntervalMs,
          staleTimeoutMs: this.staleTimeoutMs,
          serverTime: now,
        }),
      );
    } catch {
      safeClose(server, 1011, 'welcome_send_failed');
    }

    return {
      response: new Response(null, { status: 101, webSocket: client }),
      meta,
    };
  }

  /** Handles an incoming WebSocket frame from a connected worker daemon. */
  handleMessage(ws: WebSocket, raw: string | ArrayBuffer, now = Date.now()): WsInboundResult {
    const meta = readAttachment(ws);
    if (!meta) return { kind: 'ignored' };

    // Any valid frame refreshes liveness.
    meta.lastSeenAt = now;
    try {
      ws.serializeAttachment(meta);
    } catch {
      // Best-effort attachment refresh.
    }

    const text = typeof raw === 'string' ? raw : new TextDecoder().decode(raw);
    let parsed: Record<string, unknown>;
    try {
      const obj = JSON.parse(text);
      if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return { kind: 'ignored', workerId: meta.workerId };
      parsed = obj as Record<string, unknown>;
    } catch {
      return { kind: 'ignored', workerId: meta.workerId };
    }

    const type = typeof parsed.type === 'string' ? parsed.type : '';
    switch (type) {
      case 'ping': {
        try {
          ws.send(
            JSON.stringify({
              type: 'pong',
              ts: now,
              workerId: meta.workerId,
            }),
          );
        } catch {
          this.failPendingForSocket(ws, 'pong_send_failed');
          safeClose(ws, 1011, 'pong_send_failed');
        }
        return { kind: 'ping', workerId: meta.workerId };
      }

      case 'ack': {
        const deliveryId = typeof parsed.deliveryId === 'string' ? parsed.deliveryId : '';
        const messageId = typeof parsed.messageId === 'string' ? parsed.messageId : '';
        if (deliveryId) {
          this.resolvePending(deliveryId, ws, { ok: true });
        }
        return { kind: 'ack', workerId: meta.workerId, deliveryId, messageId };
      }

      case 'nack': {
        const deliveryId = typeof parsed.deliveryId === 'string' ? parsed.deliveryId : '';
        const messageId = typeof parsed.messageId === 'string' ? parsed.messageId : '';
        const reason = typeof parsed.reason === 'string' ? parsed.reason : 'nack';
        if (deliveryId) {
          this.resolvePending(deliveryId, ws, { ok: false, reason });
        }
        return { kind: 'nack', workerId: meta.workerId, deliveryId, messageId, error: reason };
      }

      case 'capabilities': {
        const ready = parsed.ready !== false;
        const readyReason =
          typeof parsed.reason === 'string'
            ? parsed.reason.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 120)
            : '';
        const models = sanitizeModels(parsed.models);
        const efforts = sanitizeEfforts(parsed.efforts);
        const workspaces = sanitizeWorkspaces(parsed.workspaces);
        const defaultModel =
          typeof parsed.defaultModel === 'string'
            ? parsed.defaultModel.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 80)
            : '';
        const defaultEffort =
          typeof parsed.defaultEffort === 'string'
            ? parsed.defaultEffort.replace(/[\u0000-\u001f\u007f]/g, '').trim().toLowerCase().slice(0, 32)
            : '';
        const defaultWorkspace =
          typeof parsed.defaultWorkspace === 'string'
            ? parsed.defaultWorkspace.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 80)
            : '';
        meta.ready = ready;
        if (typeof parsed.supportsModel === 'boolean') meta.supportsModel = parsed.supportsModel;
        if (typeof parsed.supportsEffort === 'boolean') meta.supportsEffort = parsed.supportsEffort;
        if (typeof parsed.supportsWorkspace === 'boolean') meta.supportsWorkspace = parsed.supportsWorkspace;
        if (defaultModel) meta.defaultModel = defaultModel;
        else delete meta.defaultModel;
        if (defaultEffort) meta.defaultEffort = defaultEffort;
        else delete meta.defaultEffort;
        if (defaultWorkspace) meta.defaultWorkspace = defaultWorkspace;
        else delete meta.defaultWorkspace;
        if (readyReason) meta.readyReason = readyReason;
        else delete meta.readyReason;
        if (models !== undefined) meta.models = models;
        if (efforts !== undefined) meta.efforts = efforts;
        if (workspaces !== undefined) meta.workspaces = workspaces;
        try {
          ws.serializeAttachment(meta);
        } catch {
          // Best-effort attachment persist.
        }
        return { kind: 'capabilities', workerId: meta.workerId, ready, ...(readyReason ? { readyReason } : {}) };
      }

      case 'status': {
        const sessionId =
          typeof parsed.sessionId === 'string' && parsed.sessionId.trim()
            ? parsed.sessionId.trim().slice(0, 128)
            : 'default';
        const messageId = typeof parsed.messageId === 'string' ? parsed.messageId.trim().slice(0, 256) : '';
        const currentStep =
          typeof parsed.currentStep === 'string' && parsed.currentStep.trim()
            ? parsed.currentStep.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 120)
            : '正在处理中';
        const stepCount =
          typeof parsed.stepCount === 'number' && Number.isFinite(parsed.stepCount) && parsed.stepCount >= 0
            ? Math.min(999, Math.floor(parsed.stepCount))
            : 0;
        const completedSteps = Array.isArray(parsed.completedSteps)
          ? parsed.completedSteps
              .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
              .map((x) => x.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 80))
              .slice(-6)
          : [];
        const startedAt =
          typeof parsed.startedAt === 'number' && Number.isFinite(parsed.startedAt) && parsed.startedAt > 0
            ? parsed.startedAt
            : now;
        const workspace =
          typeof parsed.workspace === 'string' && parsed.workspace.trim()
            ? parsed.workspace.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 80)
            : undefined;
        const model =
          typeof parsed.model === 'string' && parsed.model.trim()
            ? parsed.model.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 80)
            : undefined;
        const existingTask = this.activeTasks.get(sessionId);
        const existingLogs =
          existingTask && existingTask.messageId === messageId && Array.isArray(existingTask.liveLogs)
            ? existingTask.liveLogs
            : [];
        const incomingLogs: LiveLogEntry[] = Array.isArray(parsed.liveLogs)
          ? parsed.liveLogs
              .filter((x): x is Record<string, unknown> => Boolean(x) && typeof x === 'object')
              .map((x) => ({
                ts: typeof x.ts === 'number' && Number.isFinite(x.ts) ? x.ts : now,
                text: typeof x.text === 'string' ? x.text.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 220) : '',
              }))
              .filter((x) => x.text.length > 0)
              .slice(-30)
          : [];
        let mergedLogs: LiveLogEntry[];
        if (incomingLogs.length > 0) {
          mergedLogs = incomingLogs;
        } else {
          mergedLogs = [...existingLogs];
          const last = mergedLogs[mergedLogs.length - 1];
          if (!last || last.text !== currentStep) {
            mergedLogs.push({ ts: now, text: currentStep });
            if (mergedLogs.length > 30) mergedLogs = mergedLogs.slice(-30);
          }
        }
        const liveProgress: LiveTaskProgress = {
          sessionId,
          messageId,
          workerId: meta.workerId,
          workerLabel: meta.label,
          ...(workspace ? { workspace } : {}),
          ...(model ? { model } : {}),
          currentStep,
          stepCount,
          completedSteps,
          liveLogs: mergedLogs,
          startedAt,
          updatedAt: now,
        };
        this.activeTasks.set(sessionId, liveProgress);
        return {
          kind: 'status',
          workerId: meta.workerId,
          sessionId,
          messageId,
          typing: parsed.typing !== false,
          liveProgress,
        };
      }

      case 'rpc_result': {
        const rpcId = typeof parsed.rpcId === 'string' ? parsed.rpcId : '';
        const ok = parsed.ok === true;
        const errText = typeof parsed.error === 'string' ? parsed.error.slice(0, 300) : undefined;
        if (rpcId) {
          const entry = this.pendingRpcs.get(rpcId);
          if (entry && entry.socket === ws) {
            clearTimeout(entry.timer);
            this.pendingRpcs.delete(rpcId);
            entry.resolve({
              ok,
              workerId: entry.workerId,
              workerLabel: entry.workerLabel,
              runtime: entry.runtime,
              ...(parsed.data !== undefined ? { data: parsed.data } : {}),
              ...(errText ? { error: errText } : {}),
            });
          }
        }
        return {
          kind: 'rpc_result',
          workerId: meta.workerId,
          workerLabel: meta.label,
          runtime: meta.runtime,
          rpcId,
          ok,
          ...(parsed.data !== undefined ? { rpcData: parsed.data } : {}),
          ...(errText ? { error: errText } : {}),
        };
      }

      case 'progress': {
        const deliveryId = typeof parsed.deliveryId === 'string' ? parsed.deliveryId : '';
        const messageId = typeof parsed.messageId === 'string' ? parsed.messageId : '';
        const progressText =
          typeof parsed.text === 'string'
            ? parsed.text.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 300)
            : '';
        return { kind: 'progress', workerId: meta.workerId, deliveryId, messageId, progressText };
      }

      case 'result': {
        const deliveryId = typeof parsed.deliveryId === 'string' ? parsed.deliveryId : '';
        const messageId = typeof parsed.messageId === 'string' ? parsed.messageId : '';
        const sessionId = typeof parsed.sessionId === 'string' ? parsed.sessionId.trim() : '';
        const ok = parsed.ok === true;
        const repliedViaMcp = parsed.repliedViaMcp === true;
        const conversationId =
          typeof parsed.conversationId === 'string' && parsed.conversationId.trim()
            ? parsed.conversationId.trim().slice(0, 128)
            : undefined;
        const workspace =
          typeof parsed.workspace === 'string' && parsed.workspace.trim()
            ? parsed.workspace.trim().slice(0, 80)
            : undefined;
        const error = typeof parsed.error === 'string' ? parsed.error.slice(0, 300) : undefined;
        this.clearActiveTask({ workerId: meta.workerId, sessionId, messageId });
        return {
          kind: 'result',
          workerId: meta.workerId,
          sessionId,
          deliveryId,
          messageId,
          ok,
          repliedViaMcp,
          ...(conversationId ? { conversationId } : {}),
          ...(workspace ? { workspace } : {}),
          error,
        };
      }

      default:
        return { kind: 'ignored', workerId: meta.workerId };
    }
  }

  handleClose(ws: WebSocket): string | null {
    const meta = readAttachment(ws);
    if (meta) this.clearActiveTask({ workerId: meta.workerId });
    this.failPendingForSocket(ws, 'disconnected');
    return meta?.workerId ?? null;
  }

  handleError(ws: WebSocket): string | null {
    const meta = readAttachment(ws);
    if (meta) this.clearActiveTask({ workerId: meta.workerId });
    this.failPendingForSocket(ws, 'socket_error');
    return meta?.workerId ?? null;
  }

  /** Returns live progress for a session if updated within the last 60 seconds. */
  getActiveTask(sessionId: string, now = Date.now()): LiveTaskProgress | null {
    const task = this.activeTasks.get(sessionId);
    if (!task) return null;
    if (now - task.updatedAt > 60_000) {
      this.activeTasks.delete(sessionId);
      return null;
    }
    return task;
  }

  /** Returns all live tasks currently active across all sessions. */
  listAllActiveTasks(now = Date.now()): LiveTaskProgress[] {
    const out: LiveTaskProgress[] = [];
    for (const [sid, task] of this.activeTasks.entries()) {
      if (now - task.updatedAt > 60_000) {
        this.activeTasks.delete(sid);
        continue;
      }
      out.push(task);
    }
    return out;
  }

  /** Force-disconnects a specific worker node by workerId (operator intervention). */
  kickWorker(workerId: string): boolean {
    const lower = workerId.trim().toLowerCase();
    if (!lower) return false;
    let kicked = false;
    for (const ws of this.ctx.getWebSockets(WS_WORKER_TAG)) {
      const meta = readAttachment(ws);
      if (!meta || meta.workerId.toLowerCase() !== lower) continue;
      this.clearActiveTask({ workerId: meta.workerId });
      this.failPendingForSocket(ws, 'kicked_by_operator');
      safeClose(ws, 4008, 'kicked_by_operator');
      kicked = true;
    }
    return kicked;
  }

  clearActiveTask(filter: { workerId?: string; sessionId?: string; messageId?: string }): void {
    for (const [sid, task] of this.activeTasks.entries()) {
      if (filter.sessionId && sid === filter.sessionId) {
        this.activeTasks.delete(sid);
        continue;
      }
      if (filter.messageId && task.messageId === filter.messageId) {
        this.activeTasks.delete(sid);
        continue;
      }
      if (filter.workerId && !filter.sessionId && !filter.messageId && task.workerId === filter.workerId) {
        this.activeTasks.delete(sid);
      }
    }
  }

  /** Lists healthy workers (evicting stale sockets past staleTimeoutMs), sorted by priority DESC. */
  listWorkers(now = Date.now()): WorkerSummary[] {
    const active: WorkerSummary[] = [];
    for (const ws of this.ctx.getWebSockets(WS_WORKER_TAG)) {
      const meta = readAttachment(ws);
      if (!meta) continue;
      const age = Math.max(0, now - meta.lastSeenAt);
      if (ws.readyState !== 1 || age > this.staleTimeoutMs) {
        this.failPendingForSocket(ws, 'heartbeat_timeout');
        safeClose(ws, 4001, 'heartbeat_timeout');
        continue;
      }
      active.push({
        ...meta,
        healthy: true,
        lastSeenAgoMs: age,
      });
    }
    active.sort((a, b) => {
      if (b.priority !== a.priority) return b.priority - a.priority;
      if (b.lastSeenAt !== a.lastSeenAt) return b.lastSeenAt - a.lastSeenAt;
      return a.connectedAt - b.connectedAt;
    });
    return active;
  }

  /**
   * Returns healthy sockets matching either an exact workerId or runtime name.
   * When an exact workerId is targeted (e.g. a preferred Mac), that Mac is tried FIRST,
   * followed by other online Macs of the same runtime as automatic failover;
   * if the preferred Mac is offline, workers whose runtime matches the target's `-<runtime>` suffix are used.
   */
  private matchCandidates(targetName: string, now = Date.now()): Array<{ ws: WebSocket; meta: WorkerMeta }> {
    const normalized = targetName.trim().toLowerCase();
    if (!normalized) return [];

    const healthy: Array<{ ws: WebSocket; meta: WorkerMeta }> = [];
    for (const ws of this.ctx.getWebSockets(WS_WORKER_TAG)) {
      const meta = readAttachment(ws);
      if (!meta) continue;
      const age = Math.max(0, now - meta.lastSeenAt);
      if (ws.readyState !== 1 || age > this.staleTimeoutMs) {
        this.failPendingForSocket(ws, 'heartbeat_timeout');
        safeClose(ws, 4001, 'heartbeat_timeout');
        continue;
      }
      // Never dispatch work to a node whose local runtime failed readiness probe (e.g. agy not logged in).
      if (!meta.ready) continue;
      healthy.push({ ws, meta });
    }

    const byPriority = (a: { meta: WorkerMeta }, b: { meta: WorkerMeta }) => {
      if (b.meta.priority !== a.meta.priority) return b.meta.priority - a.meta.priority;
      if (b.meta.lastSeenAt !== a.meta.lastSeenAt) return b.meta.lastSeenAt - a.meta.lastSeenAt;
      return a.meta.connectedAt - b.meta.connectedAt;
    };

    const exact = healthy.find((h) => h.meta.workerId.toLowerCase() === normalized);
    if (exact) {
      const peers = healthy
        .filter((h) => h !== exact && h.meta.runtime.toLowerCase() === exact.meta.runtime.toLowerCase())
        .sort(byPriority);
      return [exact, ...peers];
    }

    const runtimeMatches = healthy.filter((h) => h.meta.runtime.toLowerCase() === normalized).sort(byPriority);
    if (runtimeMatches.length > 0) return runtimeMatches;

    // Preferred workerId is currently offline: infer runtime from `-<runtime>` suffix (e.g. mac-pro-agy -> agy)
    // so another online Mac of the same runtime seamlessly takes over.
    const suffixMatches = healthy
      .filter((h) => normalized.endsWith('-' + h.meta.runtime.toLowerCase()))
      .sort(byPriority);
    return suffixMatches;
  }

  hasHealthyWorkers(targetName: string, now = Date.now()): boolean {
    return this.matchCandidates(targetName, now).length > 0;
  }

  /** Aggregates dynamically reported models from online ready workers (highest priority worker wins order). */
  getAvailableModels(runtime = 'agy', now = Date.now()): WorkerModelInfo[] {
    const workers = this.listWorkers(now).filter(
      (w) => w.ready && w.runtime.toLowerCase() === runtime.toLowerCase() && w.models && w.models.length > 0,
    );
    const merged: WorkerModelInfo[] = [];
    const seen = new Set<string>();
    for (const w of workers) {
      for (const m of w.models ?? []) {
        const key = m.id.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        merged.push(m);
      }
    }
    return merged;
  }

  /** Aggregates dynamically reported reasoning effort / thinking levels from online workers for a runtime. */
  getAvailableEfforts(runtime: string, now = Date.now()): WorkerEffortInfo[] {
    const workers = this.listWorkers(now).filter(
      (w) => w.ready && w.supportsEffort && w.runtime.toLowerCase() === runtime.toLowerCase() && w.efforts && w.efforts.length > 0,
    );
    const merged: WorkerEffortInfo[] = [];
    const seen = new Set<string>();
    for (const w of workers) {
      for (const e of w.efforts ?? []) {
        const key = e.id.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        merged.push(e);
      }
    }
    return merged;
  }

  /**
   * Aggregates dynamically reported workspaces scoped to targetName's online worker pool
   * (exact workerId, runtime pool, or all workspace-capable workers when targetName is empty/cloud).
   * Annotates single-machine workspaces with `exclusive: true` and `owners: [label]` when >1 Mac is in the pool.
   */
  getAvailableWorkspaces(targetName = '', now = Date.now()): WorkerWorkspaceInfo[] {
    const all = this.listWorkers(now).filter((w) => w.supportsWorkspace && w.workspaces && w.workspaces.length > 0);
    if (!all.length) return [];
    const normalized = targetName.trim().toLowerCase();
    let pool: WorkerSummary[];
    if (normalized) {
      const exact = all.find((w) => w.workerId.toLowerCase() === normalized);
      if (exact) {
        pool = [exact];
      } else {
        const byRuntime = all.filter((w) => w.runtime.toLowerCase() === normalized);
        pool = byRuntime.length > 0 ? byRuntime : all;
      }
    } else {
      pool = all;
    }

    const byKey = new Map<string, { name: string; label: string; owners: string[] }>();
    const order: string[] = [];
    for (const w of pool) {
      const ownerName = (w.label || w.workerId).trim();
      for (const ws of w.workspaces ?? []) {
        const key = ws.name.toLowerCase();
        const existing = byKey.get(key);
        if (existing) {
          if (!existing.owners.includes(ownerName)) existing.owners.push(ownerName);
        } else {
          byKey.set(key, { name: ws.name, label: ws.label, owners: [ownerName] });
          order.push(key);
        }
      }
    }

    const totalMachines = new Set(pool.map((w) => (w.label || w.workerId).trim())).size;
    return order.map((key) => {
      const item = byKey.get(key)!;
      const exclusive = totalMachines > 1 && item.owners.length < totalMachines;
      return {
        name: item.name,
        label: item.label,
        ...(exclusive ? { exclusive: true, owners: item.owners } : {}),
      };
    });
  }

  /** Broadcasts a cancel signal for a sessionId to all online workers; returns how many sockets were notified. */
  cancelSession(sessionId: string, now = Date.now()): string[] {
    this.activeTasks.delete(sessionId);
    const notified: string[] = [];
    const frame = JSON.stringify({ type: 'cancel', sessionId, ts: now });
    for (const ws of this.ctx.getWebSockets(WS_WORKER_TAG)) {
      const meta = readAttachment(ws);
      if (!meta || ws.readyState !== 1) continue;
      try {
        ws.send(frame);
        notified.push(meta.workerId);
      } catch {
        // Ignore broken sockets; stale sweep handles them.
      }
    }
    return notified;
  }

  /** Broadcasts an approval decision frame to all online workers. */
  broadcastApprovalDecision(token: string, decision: 'approved' | 'rejected', note: string, now = Date.now()): string[] {
    const notified: string[] = [];
    const frame = JSON.stringify({ type: 'approval_decision', token, decision, note, ts: now });
    for (const ws of this.ctx.getWebSockets(WS_WORKER_TAG)) {
      const meta = readAttachment(ws);
      if (!meta || ws.readyState !== 1) continue;
      try {
        ws.send(frame);
        notified.push(meta.workerId);
      } catch {
        // Ignore broken sockets.
      }
    }
    return notified;
  }

  /**
   * Dispatches an event to the highest-priority healthy worker matching targetName
   * (either exact workerId or runtime such as 'agy' / 'orca').
   * If the primary node times out, nacks, or disconnects, fails over immediately to the next online node.
   */
  async dispatch(
    targetName: string,
    event: NormalizedWeixinEvent,
    now = Date.now(),
    excludeWorkerIds?: ReadonlySet<string>,
  ): Promise<WsDispatchResult> {
    const allCandidates = this.matchCandidates(targetName, now);
    let candidates = excludeWorkerIds?.size
      ? allCandidates.filter((c) => !excludeWorkerIds.has(c.meta.workerId))
      : allCandidates;
    if (!candidates.length) {
      return { ok: false, tried: [], reason: 'no_online_workers' };
    }

    // Workspace-aware affinity routing: when event.workspace is specified, only route to workers
    // that actually possess that workspace (or legacy workers that haven't reported a workspace catalog).
    const requestedWs = (event.workspace ?? '').trim();
    const requestedWsLower = requestedWs.toLowerCase();
    if (requestedWsLower) {
      const anyReportedWs = candidates.some((c) => Array.isArray(c.meta.workspaces) && c.meta.workspaces.length > 0);
      if (anyReportedWs) {
        const affinity = candidates.filter((c) => {
          const list = c.meta.workspaces;
          if (!Array.isArray(list) || list.length === 0) return true;
          return list.some((w) => w.name.toLowerCase() === requestedWsLower);
        });
        if (affinity.length === 0) {
          return { ok: false, tried: [], reason: 'workspace_unavailable', missingWorkspace: requestedWs };
        }
        candidates = affinity;
      }
    }

    const tried: string[] = [];
    let workspaceMismatchCount = 0;
    for (const { ws, meta } of candidates) {
      tried.push(meta.workerId);
      const deliveryId = crypto.randomUUID();
      const strategy = getWebhookStrategy(meta.runtime) ?? getWebhookStrategy('generic');
      const payload = strategy ? JSON.parse(strategy.formatBody(event)) : event;

      const outcome = await this.sendAndAwaitAck(ws, meta, {
        type: 'dispatch',
        deliveryId,
        target: targetName,
        runtime: meta.runtime,
        event,
        payload,
        dispatchedAt: new Date(now).toISOString(),
      });

      if (outcome.ok) {
        return {
          ok: true,
          workerId: meta.workerId,
          label: meta.label,
          runtime: meta.runtime,
          tried,
        };
      }

      if (outcome.reason && outcome.reason.startsWith('workspace_not_found:')) {
        workspaceMismatchCount++;
      }

      if (outcome.reason === 'ack_timeout' || outcome.reason === 'send_error') {
        safeClose(ws, 4002, outcome.reason);
      }
    }

    if (requestedWs && workspaceMismatchCount > 0 && workspaceMismatchCount === tried.length) {
      return { ok: false, tried, reason: 'workspace_unavailable', missingWorkspace: requestedWs };
    }

    return { ok: false, tried, reason: 'all_workers_failed' };
  }

  private sendAndAwaitAck(
    ws: WebSocket,
    meta: WorkerMeta,
    frame: {
      type: 'dispatch';
      deliveryId: string;
      target: string;
      runtime: string;
      event: NormalizedWeixinEvent;
      payload: unknown;
      dispatchedAt: string;
    },
  ): Promise<{ ok: boolean; reason?: string }> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        const entry = this.pending.get(frame.deliveryId);
        if (entry) {
          this.pending.delete(frame.deliveryId);
          entry.resolve({ ok: false, reason: 'ack_timeout' });
        }
      }, this.ackTimeoutMs);

      this.pending.set(frame.deliveryId, {
        socket: ws,
        workerId: meta.workerId,
        resolve,
        timer,
      });

      try {
        ws.send(JSON.stringify(frame));
      } catch {
        const entry = this.pending.get(frame.deliveryId);
        if (entry) {
          clearTimeout(entry.timer);
          this.pending.delete(frame.deliveryId);
          entry.resolve({ ok: false, reason: 'send_error' });
        }
      }
    });
  }

  private resolvePending(deliveryId: string, ws: WebSocket, outcome: { ok: boolean; reason?: string }): void {
    const entry = this.pending.get(deliveryId);
    if (!entry || entry.socket !== ws) return;
    clearTimeout(entry.timer);
    this.pending.delete(deliveryId);
    entry.resolve(outcome);
  }

  /**
   * Fires an asynchronous hibernation-safe RPC frame and immediately returns the rpcId.
   * The matching `rpc_result` arrives later in `handleMessage()` and is correlated via DO SQLite.
   */
  sendRpcAsync(
    targetOrWorkerId: string,
    method: string,
    params: Record<string, unknown> = {},
    now = Date.now(),
  ): { ok: true; rpcId: string; workerId: string; workerLabel: string; runtime: string } | { ok: false; error: string } {
    let candidates = targetOrWorkerId.trim() ? this.matchCandidates(targetOrWorkerId, now) : [];
    if (!candidates.length && !targetOrWorkerId.trim()) {
      for (const ws of this.ctx.getWebSockets(WS_WORKER_TAG)) {
        const meta = readAttachment(ws);
        if (!meta || !meta.ready || ws.readyState !== 1) continue;
        if (now - meta.lastSeenAt > this.staleTimeoutMs) continue;
        candidates.push({ ws, meta });
      }
      candidates.sort((a, b) => b.meta.priority - a.meta.priority || b.meta.lastSeenAt - a.meta.lastSeenAt);
    }
    const chosen = candidates[0];
    if (!chosen) return { ok: false, error: '没有在线且就绪的本地 Mac 节点' };
    const rpcId = 'rpc-' + crypto.randomUUID();
    try {
      chosen.ws.send(JSON.stringify({ type: 'rpc', rpcId, method, params, ts: now }));
      return {
        ok: true,
        rpcId,
        workerId: chosen.meta.workerId,
        workerLabel: chosen.meta.label,
        runtime: chosen.meta.runtime,
      };
    } catch {
      return { ok: false, error: 'WebSocket 发送失败' };
    }
  }

  /**
   * Sends a synchronous request-response RPC frame to a healthy ready worker matching targetOrWorkerId
   * (or any highest-priority ready worker if targetOrWorkerId is empty).
   * Used for Prompt Enhancement, Dual-Engine Ephemeral PK, and Zero-LLM Remote Workspace Browsing.
   */
  async rpc(
    targetOrWorkerId: string,
    method: string,
    params: Record<string, unknown> = {},
    timeoutMs = 45_000,
    now = Date.now(),
  ): Promise<WsRpcResult> {
    let candidates = targetOrWorkerId.trim() ? this.matchCandidates(targetOrWorkerId, now) : [];
    if (!candidates.length && !targetOrWorkerId.trim()) {
      for (const ws of this.ctx.getWebSockets(WS_WORKER_TAG)) {
        const meta = readAttachment(ws);
        if (!meta || !meta.ready || ws.readyState !== 1) continue;
        if (now - meta.lastSeenAt > this.staleTimeoutMs) continue;
        candidates.push({ ws, meta });
      }
      candidates.sort((a, b) => b.meta.priority - a.meta.priority || b.meta.lastSeenAt - a.meta.lastSeenAt);
    }
    const chosen = candidates[0];
    if (!chosen) {
      return { ok: false, error: '没有在线且就绪的本地 Mac 节点' };
    }
    const rpcId = 'rpc-' + crypto.randomUUID();
    return new Promise<WsRpcResult>((resolve) => {
      const timer = setTimeout(() => {
        const entry = this.pendingRpcs.get(rpcId);
        if (entry) {
          this.pendingRpcs.delete(rpcId);
          entry.resolve({
            ok: false,
            workerId: entry.workerId,
            workerLabel: entry.workerLabel,
            runtime: entry.runtime,
            error: `节点 ${entry.workerLabel} RPC 超时（${Math.round(timeoutMs / 1000)}s）`,
          });
        }
      }, Math.max(1000, Math.min(180_000, timeoutMs)));

      this.pendingRpcs.set(rpcId, {
        socket: chosen.ws,
        workerId: chosen.meta.workerId,
        workerLabel: chosen.meta.label,
        runtime: chosen.meta.runtime,
        resolve,
        timer,
      });

      try {
        chosen.ws.send(JSON.stringify({ type: 'rpc', rpcId, method, params, ts: now }));
      } catch {
        const entry = this.pendingRpcs.get(rpcId);
        if (entry) {
          clearTimeout(entry.timer);
          this.pendingRpcs.delete(rpcId);
          entry.resolve({ ok: false, workerId: chosen.meta.workerId, error: 'WebSocket 发送失败' });
        }
      }
    });
  }

  private failPendingForSocket(ws: WebSocket, reason: string): void {
    for (const [deliveryId, entry] of this.pending.entries()) {
      if (entry.socket === ws) {
        clearTimeout(entry.timer);
        this.pending.delete(deliveryId);
        entry.resolve({ ok: false, reason });
      }
    }
    for (const [rpcId, entry] of this.pendingRpcs.entries()) {
      if (entry.socket === ws) {
        clearTimeout(entry.timer);
        this.pendingRpcs.delete(rpcId);
        entry.resolve({ ok: false, workerId: entry.workerId, workerLabel: entry.workerLabel, runtime: entry.runtime, error: reason });
      }
    }
  }
}
