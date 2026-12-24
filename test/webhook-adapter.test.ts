import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import {
  AgyWebhookStrategy,
  GenericWebhookStrategy,
  GrokWebhookStrategy,
  OrcaWebhookStrategy,
  buildNormalizedBurstEvent,
  getWebhookStrategy,
  listWebhookStrategies,
  postWebhook,
  registerWebhookStrategy,
  resolveWebhookTargets,
  type NormalizedWeixinEvent,
  type WebhookStrategy,
} from '../src/webhook-adapter';

const hmac = (secret: string, data: string) =>
  createHmac('sha256', secret).update(data, 'utf8').digest('hex');

const sampleEvent: NormalizedWeixinEvent = {
  event: 'wechat.message.created',
  messageId: 'm-100',
  mergedMessageIds: ['m-99', 'm-100'],
  text: '帮我看看五粮液持仓',
  hasAttachment: false,
  attachmentCount: 0,
  attachments: [],
  createdAt: '2026-12-24T12:00:00.000Z',
  sessionId: 's-inv',
  sessionName: '投资复盘',
};

test('GrokWebhookStrategy formats backward-compatible payload and signs t=<ts>,v1=<hex>', async () => {
  const strategy = new GrokWebhookStrategy();
  const body = strategy.formatBody(sampleEvent);
  const parsed = JSON.parse(body);
  assert.equal(parsed.event, 'wechat.message.created');
  assert.equal(parsed.messageId, 'm-100');
  assert.deepEqual(parsed.mergedMessageIds, ['m-99', 'm-100']);
  assert.equal(parsed.text, '帮我看看五粮液持仓');
  assert.equal(parsed.sessionId, 's-inv');
  assert.equal(parsed.sessionName, '投资复盘');

  const secret = 'grok-secret-12345678';
  const ts = 1798113600;
  const headers = await strategy.buildHeaders({ id: 'm-100', body, secret, timestamp: ts });
  assert.equal(headers['X-Webhook-Id'], 'm-100');
  assert.equal(headers['X-Grok-Signature'], `t=${ts},v1=${hmac(secret, `${ts}.${body}`)}`);

  // Without sessionId/sessionName, omits those keys for byte-level legacy compatibility
  const legacyBody = strategy.formatBody({
    event: 'wechat.message.created',
    messageId: 'm-1',
    text: 'hi',
    hasAttachment: false,
    attachmentCount: 0,
    attachments: [],
    createdAt: '2026-12-24T12:00:00.000Z',
  });
  assert.deepEqual(Object.keys(JSON.parse(legacyBody)), [
    'event',
    'messageId',
    'text',
    'hasAttachment',
    'attachmentCount',
    'attachments',
    'createdAt',
  ]);
});

test('AgyWebhookStrategy formats agy envelope and signs X-Agy-Signature: sha256=<hex>', async () => {
  const strategy = new AgyWebhookStrategy();
  const body = strategy.formatBody(sampleEvent);
  const parsed = JSON.parse(body);
  assert.equal(parsed.protocol, 'weixin-agent-gateway/v1');
  assert.equal(parsed.runtime, 'agy');
  assert.deepEqual(parsed.session, { id: 's-inv', name: '投资复盘' });
  assert.equal(parsed.message.id, 'm-100');
  assert.deepEqual(parsed.message.mergedIds, ['m-99', 'm-100']);
  assert.equal(parsed.message.text, '帮我看看五粮液持仓');

  const secret = 'agy-secret-12345678';
  const headers = await strategy.buildHeaders({ id: 'm-100', body, secret, timestamp: 1798113600 });
  assert.equal(headers['X-Agy-Signature'], `sha256=${hmac(secret, body)}`);
  assert.equal(headers['X-Webhook-Id'], 'm-100');

  // Optional secret omitted
  const noSecretHeaders = await strategy.buildHeaders({ id: 'm-100', body, timestamp: 1798113600 });
  assert.equal(noSecretHeaders['X-Agy-Signature'], undefined);
});

test('OrcaWebhookStrategy formats orca envelope and signs X-Orca-Signature: t=<ts>,v1=<hex>', async () => {
  const strategy = new OrcaWebhookStrategy();
  const body = strategy.formatBody(sampleEvent);
  const parsed = JSON.parse(body);
  assert.equal(parsed.protocol, 'weixin-agent-gateway/v1');
  assert.equal(parsed.runtime, 'orca');
  assert.deepEqual(parsed.session, { id: 's-inv', name: '投资复盘' });
  assert.equal(parsed.payload.messageId, 'm-100');
  assert.deepEqual(parsed.payload.mergedMessageIds, ['m-99', 'm-100']);
  assert.equal(parsed.payload.hasAttachment, false);

  const secret = 'orca-secret-12345678';
  const ts = 1798113600;
  const headers = await strategy.buildHeaders({ id: 'm-100', body, secret, timestamp: ts });
  assert.equal(headers['X-Orca-Signature'], `t=${ts},v1=${hmac(secret, `${ts}.${body}`)}`);
});

test('GenericWebhookStrategy formats generic envelope and signs X-Webhook-Signature: sha256=<hex>', async () => {
  const strategy = new GenericWebhookStrategy();
  const body = strategy.formatBody(sampleEvent);
  const parsed = JSON.parse(body);
  assert.equal(parsed.source, 'weixin');
  assert.equal(parsed.event, 'wechat.message.created');
  assert.deepEqual(parsed.session, { id: 's-inv', name: '投资复盘' });
  assert.equal(parsed.message.messageId, 'm-100');

  const secret = 'generic-secret-12345678';
  const headers = await strategy.buildHeaders({ id: 'm-100', body, secret, timestamp: 1798113600 });
  assert.equal(headers['X-Webhook-Signature'], `sha256=${hmac(secret, body)}`);
});

test('resolveWebhookTargets supports backward-compat GROK_WEBHOOK_URL, single override, and WEBHOOK_TARGETS_JSON', () => {
  // 1. Backward-compatible Grok env
  const legacy = resolveWebhookTargets({
    GROK_WEBHOOK_URL: 'https://grok.example.test/hook',
    GROK_WEBHOOK_SECRET: 'secret-0123456789',
  });
  assert.equal(legacy.defaultTarget?.name, 'grok');
  assert.equal(legacy.targets.size, 1);

  // Missing secret for legacy GROK_WEBHOOK_URL is rejected
  const invalidLegacy = resolveWebhookTargets({
    GROK_WEBHOOK_URL: 'https://grok.example.test/hook',
  });
  assert.equal(invalidLegacy.defaultTarget, null);
  assert.equal(invalidLegacy.targets.size, 0);

  // 2. Single-target adapter override
  const single = resolveWebhookTargets({
    WEBHOOK_ADAPTER: 'agy',
    WEBHOOK_URL: 'https://agy.example.test/hook',
    WEBHOOK_SECRET: 'agy-secret-01234567',
  });
  assert.equal(single.defaultTarget?.name, 'agy');
  assert.equal(single.defaultTarget?.strategy.name, 'agy');

  // 3. Multi-target WEBHOOK_TARGETS_JSON
  const multi = resolveWebhookTargets({
    GROK_WEBHOOK_URL: 'https://grok.example.test/hook',
    GROK_WEBHOOK_SECRET: 'grok-secret-01234567',
    WEBHOOK_TARGETS_JSON: JSON.stringify([
      { name: 'agy', adapter: 'agy', url: 'https://agy.example.test/hook', secret: 'agy-secret-01234567' },
      { name: 'orca', adapter: 'orca', url: 'https://orca.example.test/hook', default: true },
      { name: 'bad-http', adapter: 'generic', url: 'http://insecure.example.test/hook' },
      { name: 'bad-adapter', adapter: 'unknown', url: 'https://unknown.example.test/hook' },
    ]),
  });
  assert.deepEqual(Array.from(multi.targets.keys()).sort(), ['agy', 'grok', 'orca']);
  assert.equal(multi.defaultTarget?.name, 'orca');
});

test('custom WebhookStrategy can be registered and dispatched via postWebhook', async () => {
  const custom: WebhookStrategy = {
    name: 'custom-test',
    formatBody: (event) => JSON.stringify({ customId: event.messageId, text: event.text }),
    buildHeaders: async ({ id }) => ({ 'Content-Type': 'application/json', 'X-Custom-Id': id }),
  };
  registerWebhookStrategy(custom);
  assert.ok(listWebhookStrategies().includes('custom-test'));
  assert.equal(getWebhookStrategy('custom-test'), custom);

  let captured: { url: string; headers: Record<string, string>; body: string } | null = null;
  const res = await postWebhook(
    { url: new URL('https://custom.example.test/in'), strategy: custom },
    'id-42',
    buildNormalizedBurstEvent([{ messageId: 'id-42', text: 'ping', attachments: [], createdAt: Date.now() }]),
    async (input, init) => {
      captured = {
        url: String(input),
        headers: init?.headers as Record<string, string>,
        body: String(init?.body),
      };
      return new Response('ok', { status: 200 });
    },
  );
  assert.equal(res.ok, true);
  assert.equal(captured!.url, 'https://custom.example.test/in');
  assert.equal(captured!.headers['X-Custom-Id'], 'id-42');
  assert.deepEqual(JSON.parse(captured!.body), { customId: 'id-42', text: 'ping' });

  // 3xx redirect rejected
  const redir = await postWebhook(
    { url: new URL('https://custom.example.test/in'), strategy: custom },
    'id-43',
    '{}',
    async () => new Response(null, { status: 302, headers: { Location: 'https://evil.test' } }),
  );
  assert.equal(redir.ok, false);
  assert.equal(redir.error, 'redirect_not_allowed');
});
