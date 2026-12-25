// Strategy Pattern Webhook Adapter Layer: decouples Weixin event ingestion from
// upstream agent runtimes (Grok Bot, Antigravity/Agy, Orca, or Generic webhooks).
// Secrets and URLs are never logged, stored in SQLite, or returned by any API.
import {
  GROK_EVENT,
  GROK_TEST_EVENT,
  GROK_TIMEOUT_MS,
  attachmentMeta,
  type BurstMessage,
  type GrokAttachmentMeta,
} from './grok-webhook';

export type WebhookAdapterName = 'grok' | 'agy' | 'orca' | 'generic';

export type NormalizedAttachmentMeta = GrokAttachmentMeta & { messageId?: string };

export interface NormalizedWeixinEvent {
  event: typeof GROK_EVENT | typeof GROK_TEST_EVENT;
  messageId: string;
  mergedMessageIds?: string[];
  text: string;
  hasAttachment: boolean;
  attachmentCount: number;
  attachments: NormalizedAttachmentMeta[];
  createdAt: string;
  sessionId?: string;
  sessionName?: string;
  sessionMessageCount?: number;
  model?: string;
  effort?: string;
  workspace?: string;
  viewMode?: 'auto' | 'reader' | 'text';
  workerSessions?: Record<string, string>;
}

export interface WebhookHeaderParams {
  id: string;
  body: string;
  secret?: string;
  timestamp: number;
}

export interface WebhookStrategy {
  readonly name: string;
  formatBody(event: NormalizedWeixinEvent): string;
  buildHeaders(params: WebhookHeaderParams): Promise<Record<string, string>>;
}

export interface WebhookTarget {
  name: string;
  adapter: string;
  url: URL;
  secret?: string;
  strategy: WebhookStrategy;
}

export interface WebhookEnv {
  GROK_WEBHOOK_URL?: string;
  GROK_WEBHOOK_SECRET?: string;
  WEBHOOK_ADAPTER?: string;
  WEBHOOK_URL?: string;
  WEBHOOK_SECRET?: string;
  WEBHOOK_TARGETS_JSON?: string;
}

export interface ResolvedWebhookTargets {
  targets: Map<string, WebhookTarget>;
  defaultTarget: WebhookTarget | null;
}

const hex = (bytes: ArrayBuffer): string =>
  Array.from(new Uint8Array(bytes), (n) => n.toString(16).padStart(2, '0')).join('');

/** Pure Web Crypto HMAC-SHA256 returning lowercase hex. */
export async function hmacSha256Hex(secret: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  return hex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(data)));
}

/** 100% backward-compatible Grok Bot strategy (X-Grok-Signature: t=<ts>,v1=<hex>). */
export class GrokWebhookStrategy implements WebhookStrategy {
  readonly name = 'grok' as const;

  formatBody(event: NormalizedWeixinEvent): string {
    const payload: Record<string, unknown> = {
      event: event.event,
      messageId: event.messageId,
    };
    if (event.mergedMessageIds && event.mergedMessageIds.length > 0) {
      payload.mergedMessageIds = event.mergedMessageIds;
    }
    payload.text = event.text;
    payload.hasAttachment = event.hasAttachment;
    payload.attachmentCount = event.attachmentCount;
    payload.attachments = event.attachments;
    payload.createdAt = event.createdAt;
    if (event.sessionId !== undefined) payload.sessionId = event.sessionId;
    if (event.sessionName !== undefined) payload.sessionName = event.sessionName;
    return JSON.stringify(payload);
  }

  async buildHeaders({ id, body, secret, timestamp }: WebhookHeaderParams): Promise<Record<string, string>> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-Webhook-Id': id,
    };
    if (secret) {
      const signature = await hmacSha256Hex(secret, `${timestamp}.${body}`);
      headers['X-Grok-Signature'] = `t=${timestamp},v1=${signature}`;
    }
    return headers;
  }
}

/** Antigravity (Agy) webhook bridge strategy (X-Agy-Signature: sha256=<hex>). */
export class AgyWebhookStrategy implements WebhookStrategy {
  readonly name = 'agy' as const;

  formatBody(event: NormalizedWeixinEvent): string {
    return JSON.stringify({
      protocol: 'weixin-agent-gateway/v1',
      runtime: 'agy',
      event: event.event,
      session: {
        id: event.sessionId ?? 'default',
        name: event.sessionName ?? 'default',
        ...(event.model ? { model: event.model } : {}),
        ...(event.workspace ? { workspace: event.workspace } : {}),
      },
      message: {
        id: event.messageId,
        ...(event.mergedMessageIds && event.mergedMessageIds.length > 0
          ? { mergedIds: event.mergedMessageIds }
          : {}),
        text: event.text,
        createdAt: event.createdAt,
        attachments: event.attachments,
      },
    });
  }

  async buildHeaders({ id, body, secret }: WebhookHeaderParams): Promise<Record<string, string>> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-Webhook-Id': id,
    };
    if (secret) {
      const signature = await hmacSha256Hex(secret, body);
      headers['X-Agy-Signature'] = `sha256=${signature}`;
    }
    return headers;
  }
}

/** Orca webhook bridge strategy (X-Orca-Signature: t=<ts>,v1=<hex>). */
export class OrcaWebhookStrategy implements WebhookStrategy {
  readonly name = 'orca' as const;

  formatBody(event: NormalizedWeixinEvent): string {
    return JSON.stringify({
      protocol: 'weixin-agent-gateway/v1',
      runtime: 'orca',
      event: event.event,
      session: {
        id: event.sessionId ?? 'default',
        name: event.sessionName ?? 'default',
        ...(event.model ? { model: event.model } : {}),
        ...(event.workspace ? { workspace: event.workspace } : {}),
      },
      payload: {
        messageId: event.messageId,
        ...(event.mergedMessageIds && event.mergedMessageIds.length > 0
          ? { mergedMessageIds: event.mergedMessageIds }
          : {}),
        text: event.text,
        hasAttachment: event.hasAttachment,
        attachments: event.attachments,
        createdAt: event.createdAt,
      },
    });
  }

  async buildHeaders({ id, body, secret, timestamp }: WebhookHeaderParams): Promise<Record<string, string>> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-Webhook-Id': id,
    };
    if (secret) {
      const signature = await hmacSha256Hex(secret, `${timestamp}.${body}`);
      headers['X-Orca-Signature'] = `t=${timestamp},v1=${signature}`;
    }
    return headers;
  }
}

/** Generic webhook envelope strategy (X-Webhook-Signature: sha256=<hex>). */
export class GenericWebhookStrategy implements WebhookStrategy {
  readonly name = 'generic' as const;

  formatBody(event: NormalizedWeixinEvent): string {
    return JSON.stringify({
      source: 'weixin',
      event: event.event,
      session: {
        id: event.sessionId ?? 'default',
        name: event.sessionName ?? 'default',
        ...(event.model ? { model: event.model } : {}),
        ...(event.workspace ? { workspace: event.workspace } : {}),
      },
      message: {
        messageId: event.messageId,
        ...(event.mergedMessageIds && event.mergedMessageIds.length > 0
          ? { mergedMessageIds: event.mergedMessageIds }
          : {}),
        text: event.text,
        hasAttachment: event.hasAttachment,
        attachmentCount: event.attachmentCount,
        attachments: event.attachments,
        createdAt: event.createdAt,
      },
    });
  }

  async buildHeaders({ id, body, secret }: WebhookHeaderParams): Promise<Record<string, string>> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-Webhook-Id': id,
    };
    if (secret) {
      const signature = await hmacSha256Hex(secret, body);
      headers['X-Webhook-Signature'] = `sha256=${signature}`;
    }
    return headers;
  }
}

const strategyRegistry = new Map<string, WebhookStrategy>([
  ['grok', new GrokWebhookStrategy()],
  ['agy', new AgyWebhookStrategy()],
  ['orca', new OrcaWebhookStrategy()],
  ['generic', new GenericWebhookStrategy()],
]);

export function getWebhookStrategy(name: string): WebhookStrategy | null {
  return strategyRegistry.get(name.trim().toLowerCase()) ?? null;
}

export function registerWebhookStrategy(strategy: WebhookStrategy): void {
  const key = strategy.name.trim().toLowerCase();
  if (!key) throw new Error('Strategy name must not be empty');
  strategyRegistry.set(key, strategy);
}

export function listWebhookStrategies(): string[] {
  return Array.from(strategyRegistry.keys());
}

function validateWebhookUrl(raw: string | undefined): URL | null {
  const trimmed = raw?.trim();
  if (!trimmed || trimmed.length > 2048) return null;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.hash) return null;
  return url;
}

function validateWebhookSecret(raw: string | undefined, required: boolean): string | undefined | null {
  const trimmed = raw?.trim();
  if (!trimmed) return required ? null : undefined;
  if (trimmed.length < 8 || trimmed.length > 1024 || /[\r\n]/.test(trimmed)) return null;
  return trimmed;
}

/**
 * Resolves configured webhook targets from environment bindings.
 * - Backward compatible: GROK_WEBHOOK_URL + GROK_WEBHOOK_SECRET automatically registers 'grok'.
 * - Single-target override: WEBHOOK_URL (+ optional WEBHOOK_ADAPTER, WEBHOOK_SECRET).
 * - Multi-target routing: WEBHOOK_TARGETS_JSON array of { name, adapter, url, secret?, default? }.
 */
export function resolveWebhookTargets(env: WebhookEnv): ResolvedWebhookTargets {
  const targets = new Map<string, WebhookTarget>();
  let defaultTarget: WebhookTarget | null = null;

  // 1. Backward-compatible Grok Bot secrets (both URL and secret required)
  const grokUrl = validateWebhookUrl(env.GROK_WEBHOOK_URL);
  const grokSecret = validateWebhookSecret(env.GROK_WEBHOOK_SECRET, true);
  const grokStrategy = getWebhookStrategy('grok');
  if (grokUrl && grokSecret && grokStrategy) {
    const target: WebhookTarget = {
      name: 'grok',
      adapter: 'grok',
      url: grokUrl,
      secret: grokSecret,
      strategy: grokStrategy,
    };
    targets.set('grok', target);
    defaultTarget = target;
  }

  // 2. Single-target adapter override
  const singleUrl = validateWebhookUrl(env.WEBHOOK_URL);
  if (singleUrl) {
    const adapterName = (env.WEBHOOK_ADAPTER?.trim().toLowerCase() || 'generic');
    const strategy = getWebhookStrategy(adapterName);
    const secret = validateWebhookSecret(env.WEBHOOK_SECRET, adapterName === 'grok');
    if (strategy && secret !== null) {
      const target: WebhookTarget = {
        name: adapterName,
        adapter: adapterName,
        url: singleUrl,
        ...(secret ? { secret } : {}),
        strategy,
      };
      targets.set(adapterName, target);
      defaultTarget = target;
    }
  }

  // 3. Multi-runtime targets via WEBHOOK_TARGETS_JSON
  if (env.WEBHOOK_TARGETS_JSON?.trim()) {
    try {
      const parsed = JSON.parse(env.WEBHOOK_TARGETS_JSON);
      if (Array.isArray(parsed)) {
        for (const entry of parsed) {
          if (!entry || typeof entry !== 'object') continue;
          const rawName = typeof entry.name === 'string' ? entry.name.trim().toLowerCase() : '';
          const rawAdapter = typeof entry.adapter === 'string' ? entry.adapter.trim().toLowerCase() : '';
          if (!rawName || rawName.length > 64 || !/^[a-z0-9_-]+$/.test(rawName)) continue;
          const strategy = getWebhookStrategy(rawAdapter);
          const url = validateWebhookUrl(typeof entry.url === 'string' ? entry.url : undefined);
          const secret = validateWebhookSecret(
            typeof entry.secret === 'string' ? entry.secret : undefined,
            false,
          );
          if (!strategy || !url || secret === null) continue;
          const target: WebhookTarget = {
            name: rawName,
            adapter: rawAdapter,
            url,
            ...(secret ? { secret } : {}),
            strategy,
          };
          targets.set(rawName, target);
          if (entry.default === true || !defaultTarget) {
            defaultTarget = target;
          }
        }
      }
    } catch {
      // Malformed JSON is silently ignored so polling never breaks.
    }
  }

  return { targets, defaultTarget };
}

export function buildNormalizedBurstEvent(
  messages: readonly BurstMessage[],
  session?: {
    id: string;
    name: string;
    model?: string;
    effort?: string;
    workspace?: string;
    viewMode?: '' | 'auto' | 'reader' | 'text';
    messageCount?: number;
    workerSessions?: Record<string, string>;
  },
): NormalizedWeixinEvent {
  const sessionFields = session
    ? {
        sessionId: session.id,
        sessionName: session.name,
        ...(session.model ? { model: session.model } : {}),
        ...(session.effort ? { effort: session.effort } : {}),
        ...(session.workspace ? { workspace: session.workspace } : {}),
        ...(session.viewMode ? { viewMode: session.viewMode } : {}),
        ...(typeof session.messageCount === 'number' ? { sessionMessageCount: session.messageCount } : {}),
        ...(session.workerSessions && Object.keys(session.workerSessions).length > 0
          ? { workerSessions: session.workerSessions }
          : {}),
      }
    : {};
  if (messages.length === 1) {
    const m = messages[0]!;
    const attachments = attachmentMeta(m.attachments);
    return {
      event: GROK_EVENT,
      messageId: m.messageId,
      text: m.text,
      hasAttachment: attachments.length > 0,
      attachmentCount: attachments.length,
      attachments,
      createdAt: new Date(m.createdAt).toISOString(),
      ...sessionFields,
    };
  }
  const latest = messages[messages.length - 1]!;
  const attachments = messages.flatMap((m) =>
    attachmentMeta(m.attachments).map((a) => ({ messageId: m.messageId, ...a })),
  );
  return {
    event: GROK_EVENT,
    messageId: latest.messageId,
    mergedMessageIds: messages.map((m) => m.messageId),
    text: messages.map((m) => m.text).filter((t) => t.trim()).join('\n'),
    hasAttachment: attachments.length > 0,
    attachmentCount: attachments.length,
    attachments,
    createdAt: new Date(latest.createdAt).toISOString(),
    ...sessionFields,
  };
}

export function buildNormalizedTestEvent(
  now: number,
  session?: { id: string; name: string },
): NormalizedWeixinEvent {
  return {
    event: GROK_TEST_EVENT,
    messageId: 'test-' + crypto.randomUUID(),
    text: 'Webhook connectivity test from weixin-agent-gateway. No WeChat message was received; do not reply to the user.',
    hasAttachment: false,
    attachmentCount: 0,
    attachments: [],
    createdAt: new Date(now).toISOString(),
    ...(session ? { sessionId: session.id, sessionName: session.name } : {}),
  };
}

/** Dispatches a normalized event or pre-formatted body via the target's selected strategy. */
export async function postWebhook(
  target: Pick<WebhookTarget, 'url' | 'secret' | 'strategy'>,
  id: string,
  eventOrBody: NormalizedWeixinEvent | string,
  fetcher: typeof fetch = fetch,
): Promise<{ ok: boolean; status: number; error?: string }> {
  try {
    const body = typeof eventOrBody === 'string' ? eventOrBody : target.strategy.formatBody(eventOrBody);
    const timestamp = Math.floor(Date.now() / 1000);
    const headers = await target.strategy.buildHeaders({
      id,
      body,
      secret: target.secret,
      timestamp,
    });
    const response = await fetcher(target.url.href, {
      method: 'POST',
      redirect: 'manual',
      signal: AbortSignal.timeout(GROK_TIMEOUT_MS),
      headers,
      body,
    });
    await response.body?.cancel();
    if (response.status >= 300 && response.status < 400) {
      return { ok: false, status: response.status, error: 'redirect_not_allowed' };
    }
    return { ok: response.ok, status: response.status };
  } catch (error) {
    // Never include error text: some runtimes echo the request URL.
    return {
      ok: false,
      status: 0,
      error:
        error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')
          ? 'timeout'
          : 'network_error',
    };
  }
}
