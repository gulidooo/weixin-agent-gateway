import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { parseWorkerParams, resolveWsOfflineFallback } from '../src/ws-pool';
import { executeGatewayCommand, parseGatewayCommand } from '../src/command-router';
import { resolveWebhookTargets } from '../src/webhook-adapter';
import { DatabaseSync } from 'node:sqlite';
import { SessionStore, type SqlExecutor } from '../src/session-store';

const TOKEN = 'ws-fixture-token-with-at-least-32-characters';
const ORIGIN = 'https://bridge.example.test';
const GROK_HOOK = 'https://grok.example.test/webhooks/wechat-fallback';
const GROK_SECRET = 'grok-fallback-secret-0123456789';

const fixtureBundle = build({
  entryPoints: ['test/fixtures/worker.ts'],
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'browser',
  external: ['cloudflare:workers', 'node:crypto', 'node:buffer'],
}).then((r) => r.outputFiles[0]!.text);

const prodBundle = build({
  entryPoints: ['src/index.ts'],
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'browser',
  external: ['cloudflare:workers', 'node:crypto', 'node:buffer'],
}).then((r) => r.outputFiles[0]!.text);

const textMsg = (id: string, body: string) => ({
  message_id: id,
  from_user_id: 'owner',
  message_type: 1,
  context_token: 'ctx-' + id,
  item_list: [{ type: 1, text_item: { text: body } }],
});

function createMemorySql(): SqlExecutor {
  const db = new DatabaseSync(':memory:');
  return {
    exec<T extends Record<string, SqlStorageValue> = Record<string, SqlStorageValue>>(
      query: string,
      ...bindings: unknown[]
    ) {
      const stmt = db.prepare(query);
      if (/^\s*SELECT\b/i.test(query)) {
        return { toArray: () => stmt.all(...(bindings as any[])) as unknown as T[] };
      }
      stmt.run(...(bindings as any[]));
      return { toArray: () => [] as T[] };
    },
  };
}

interface MockWorkerClient {
  ws: any;
  welcome: any;
  received: any[];
  close: () => void;
  send: (obj: unknown) => void;
  waitFor: (predicate: (msg: any) => boolean, timeoutMs?: number) => Promise<any>;
}

async function connectWorker(
  mf: Miniflare,
  opts: {
    baseUrl?: string;
    headers?: Record<string, string>;
    autoAck?: boolean;
    nack?: boolean;
  } = {},
): Promise<MockWorkerClient> {
  const res = await mf.dispatchFetch((opts.baseUrl ?? 'https://fixture.test') + '/ws/agent', {
    headers: {
      Upgrade: 'websocket',
      ...(opts.headers ?? {}),
    },
  });
  assert.equal(res.status, 101, `expected 101 WebSocket upgrade, got ${res.status}`);
  const ws = (res as any).webSocket;
  assert.ok(ws, 'response must carry webSocket');
  ws.accept();

  const received: any[] = [];
  const waiters: Array<{ predicate: (m: any) => boolean; resolve: (m: any) => void }> = [];

  ws.addEventListener('message', (ev: any) => {
    const parsed = JSON.parse(typeof ev.data === 'string' ? ev.data : String(ev.data));
    received.push(parsed);
    if (parsed.type === 'dispatch') {
      if (opts.nack) {
        ws.send(JSON.stringify({ type: 'nack', deliveryId: parsed.deliveryId, messageId: parsed.event?.messageId, reason: 'busy' }));
      } else if (opts.autoAck !== false) {
        ws.send(JSON.stringify({ type: 'ack', deliveryId: parsed.deliveryId, messageId: parsed.event?.messageId }));
      }
    }
    for (let i = waiters.length - 1; i >= 0; i--) {
      if (waiters[i]!.predicate(parsed)) {
        const w = waiters.splice(i, 1)[0]!;
        w.resolve(parsed);
      }
    }
  });

  const waitFor = (predicate: (msg: any) => boolean, timeoutMs = 4000) => {
    const existing = received.find(predicate);
    if (existing) return Promise.resolve(existing);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Timed out waiting for WS frame')), timeoutMs);
      waiters.push({
        predicate,
        resolve: (m) => {
          clearTimeout(timer);
          resolve(m);
        },
      });
    });
  };

  const welcome = await waitFor((m) => m.type === 'welcome');
  return {
    ws,
    welcome,
    received,
    close: () => {
      try {
        ws.close(1000, 'test_close');
      } catch {
        // ignore
      }
    },
    send: (obj: unknown) => ws.send(JSON.stringify(obj)),
    waitFor,
  };
}

test('parseWorkerParams sanitizes worker headers and query parameters', () => {
  const req = new Request('https://example.test/ws/agent?workerId=fallback&runtime=orca&priority=9999', {
    headers: {
      'X-Worker-Id': 'mac-pro_01',
      'X-Worker-Runtime': 'AGY',
      'X-Worker-Priority': '120',
      'X-Worker-Label': 'Daniel MacBook Pro\n\r',
    },
  });
  const parsed = parseWorkerParams(req);
  assert.equal(parsed.workerId, 'mac-pro_01');
  assert.equal(parsed.runtime, 'agy');
  assert.equal(parsed.priority, 120);
  assert.equal(parsed.label, 'Daniel MacBook Pro');

  const queryOnly = parseWorkerParams(new Request('https://example.test/ws/agent?workerId=mac-b&runtime=orca&priority=-5000'));
  assert.equal(queryOnly.workerId, 'mac-b');
  assert.equal(queryOnly.runtime, 'orca');
  assert.equal(queryOnly.priority, -1000);
  assert.equal(queryOnly.label, 'mac-b');
});

test('resolveWsOfflineFallback handles auto, explicit target, and queue/none modes', () => {
  const { targets, defaultTarget } = resolveWebhookTargets({
    GROK_WEBHOOK_URL: GROK_HOOK,
    GROK_WEBHOOK_SECRET: GROK_SECRET,
  });
  assert.equal(resolveWsOfflineFallback(undefined, targets, defaultTarget, 'agy')?.name, 'grok');
  assert.equal(resolveWsOfflineFallback('auto', targets, defaultTarget, 'agy')?.name, 'grok');
  assert.equal(resolveWsOfflineFallback('grok', targets, defaultTarget, 'agy')?.name, 'grok');
  assert.equal(resolveWsOfflineFallback('queue', targets, defaultTarget, 'agy'), null);
  assert.equal(resolveWsOfflineFallback('none', targets, defaultTarget, 'agy'), null);
  assert.equal(resolveWsOfflineFallback('grok', targets, defaultTarget, 'grok'), null);
});

test('command-router supports /nodes and displays online Mac workers', () => {
  assert.deepEqual(parseGatewayCommand('/nodes', false), { type: 'nodes' });
  assert.deepEqual(parseGatewayCommand('/status', false), { type: 'nodes' });
  assert.deepEqual(parseGatewayCommand('节点', false), { type: 'nodes' });

  const store = new SessionStore(createMemorySql());
  store.init();
  const reply = executeGatewayCommand(
    { type: 'nodes' },
    {
      store,
      availableTargets: ['grok', 'agy', 'orca', 'mac-pro'],
      defaultTargetName: 'grok',
      onlineWorkers: [
        { workerId: 'mac-pro', runtime: 'agy', priority: 100, label: 'MacBook-Pro', lastSeenAgoMs: 2000 },
      ],
      offlineFallbackTarget: 'grok',
      now: 1000,
    },
  );
  assert.match(reply, /在线本地节点（1 台）/);
  assert.match(reply, /MacBook-Pro \(mac-pro\) \| agy \| 优先级 100 \| 刚刚活跃/);
  assert.match(reply, /全离线自动降级：grok/);
});

test('production router enforces owner Bearer auth and Upgrade header on GET /ws/agent', { timeout: 15000 }, async () => {
  const AGENT_TOK = 'agent-dedicated-token-with-at-least-32-chars';
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: await prodBundle,
      compatibilityDate: '2026-10-30',
      compatibilityFlags: ['nodejs_compat'],
      bindings: { BRIDGE_TOKEN: TOKEN, AGENT_TOKEN: AGENT_TOK, APP_ORIGIN: ORIGIN },
      durableObjects: { ACCOUNTS: { className: 'WeixinAccount', useSQLite: true } },
    }),
  );
  try {
    // Missing auth -> 401
    assert.equal((await mf.dispatchFetch(ORIGIN + '/ws/agent', { headers: { Upgrade: 'websocket' } })).status, 401);
    // Wrong method -> 405
    assert.equal(
      (await mf.dispatchFetch(ORIGIN + '/ws/agent', { method: 'POST', headers: { Authorization: 'Bearer ' + TOKEN } })).status,
      405,
    );
    // Missing Upgrade header -> 426
    assert.equal(
      (await mf.dispatchFetch(ORIGIN + '/ws/agent', { headers: { Authorization: 'Bearer ' + TOKEN } })).status,
      426,
    );
    // Dedicated AGENT_TOKEN can connect /ws/agent, call /api/status and /mcp, but CANNOT call /api/disconnect or /admin/test-webhook
    const agentWorker = await connectWorker(mf, {
      baseUrl: ORIGIN,
      headers: {
        Authorization: 'Bearer ' + AGENT_TOK,
        'X-Worker-Id': 'mac-agent',
        'X-Worker-Runtime': 'agy',
        'X-Worker-Priority': '90',
      },
    });
    assert.equal(agentWorker.welcome.workerId, 'mac-agent');
    const agentStatus = await mf.dispatchFetch(ORIGIN + '/api/status', { headers: { Authorization: 'Bearer ' + AGENT_TOK } });
    assert.equal(agentStatus.status, 200);
    const agentDisconnect = await mf.dispatchFetch(ORIGIN + '/api/disconnect', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + AGENT_TOK, Origin: ORIGIN },
    });
    assert.equal(agentDisconnect.status, 401);
    const agentMcpList = await mf.dispatchFetch(ORIGIN + '/mcp', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + AGENT_TOK,
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 8, method: 'tools/list', params: {} }),
    });
    assert.equal(agentMcpList.status, 200);
    const agentTools = ((await agentMcpList.json()) as any).result.tools.map((t: any) => t.name);
    assert.equal(agentTools.includes('wechat_disconnect'), false, 'AGENT_TOKEN tools/list must hide wechat_disconnect');

    const agentMcpDisconnect = await mf.dispatchFetch(ORIGIN + '/mcp', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + AGENT_TOK,
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'wechat_disconnect', arguments: {} } }),
    });
    assert.equal(agentMcpDisconnect.status, 200);
    const agentMcpDisconnectBody = (await agentMcpDisconnect.json()) as any;
    assert.equal(agentMcpDisconnectBody.error?.code, -32602);
    agentWorker.close();
    await new Promise((r) => setTimeout(r, 40));

    // Valid owner Bearer + Upgrade -> 101 + welcome + ping/pong + /api/status lists worker
    const worker = await connectWorker(mf, {
      baseUrl: ORIGIN,
      headers: {
        Authorization: 'Bearer ' + TOKEN,
        'X-Worker-Id': 'mac-pro',
        'X-Worker-Runtime': 'agy',
        'X-Worker-Priority': '100',
        'X-Worker-Label': 'MacBook-Pro',
      },
    });
    assert.equal(worker.welcome.workerId, 'mac-pro');
    assert.equal(worker.welcome.priority, 100);

    worker.send({ type: 'ping', ts: Date.now() });
    const pong = await worker.waitFor((m) => m.type === 'pong');
    assert.equal(pong.workerId, 'mac-pro');

    const statusRes = await mf.dispatchFetch(ORIGIN + '/api/status', { headers: { Authorization: 'Bearer ' + TOKEN } });
    assert.equal(statusRes.status, 200);
    const status = (await statusRes.json()) as any;
    assert.equal(status.wsWorkers.length, 1);
    assert.equal(status.wsWorkers[0].workerId, 'mac-pro');
    assert.equal(status.wsWorkers[0].priority, 100);
    worker.close();
  } finally {
    await mf.dispose();
  }
});

test('multi-Mac WS pool dispatches by priority, fails over on timeout/nack, and falls back to Grok when all offline', { timeout: 25000 }, async () => {
  let nextMsgs: unknown[] = [];
  const grokHooks: any[] = [];
  const wechatSent: string[] = [];

  const mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: await fixtureBundle,
      compatibilityDate: '2026-10-30',
      compatibilityFlags: ['nodejs_compat'],
      bindings: {
        GROK_DEBOUNCE_MS: '0',
        GROK_WEBHOOK_URL: GROK_HOOK,
        GROK_WEBHOOK_SECRET: GROK_SECRET,
        WS_ACK_TIMEOUT_MS: '350',
      },
      durableObjects: { ACCOUNTS: { className: 'TestAccount', useSQLite: true } },
      outboundService: async (request) => {
        const url = new URL(request.url);
        if (url.hostname === 'grok.example.test') {
          grokHooks.push(JSON.parse(await request.text()));
          return new Response('ok');
        }
        if (url.pathname.endsWith('/getupdates')) {
          const msgs = nextMsgs;
          nextMsgs = [];
          return Response.json({ msgs, get_updates_buf: 'cursor-next' });
        }
        if (url.pathname.endsWith('/sendmessage')) {
          const body = (await request.json()) as any;
          const t = body?.msg?.item_list?.[0]?.text_item?.text ?? '';
          wechatSent.push(t);
          return Response.json({ ret: 0 });
        }
        throw new Error('Unexpected outbound: ' + request.url);
      },
    }),
  );

  const call = async (path: string, body?: unknown) => {
    const r = await mf.dispatchFetch('https://fixture.test' + path, {
      method: body === undefined ? 'GET' : 'POST',
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: r.status, data: (await r.json()) as any };
  };

  try {
    await call('/seed');

    // Connect two Macs: mac-pro (priority 100) and mac-air (priority 50)
    const macPro = await connectWorker(mf, {
      headers: {
        'X-Worker-Id': 'mac-pro',
        'X-Worker-Runtime': 'agy',
        'X-Worker-Priority': '100',
        'X-Worker-Label': 'MacBook-Pro',
      },
    });
    const macAir = await connectWorker(mf, {
      headers: {
        'X-Worker-Id': 'mac-air',
        'X-Worker-Runtime': 'agy',
        'X-Worker-Priority': '50',
        'X-Worker-Label': 'MacBook-Air',
      },
    });

    // Switch session to /route agy, verify /route orca is rejected (no hidden unconfigured aliases), and query /nodes
    nextMsgs = [textMsg('cmd-bad-orca', '/route orca'), textMsg('cmd-route', '/route agy'), textMsg('cmd-nodes', '/nodes')];
    await call('/poll');
    assert.ok(wechatSent.some((t) => t.includes('未配置目标「orca」')));
    assert.ok(wechatSent.some((t) => t.includes('绑定到路由：agy')));
    assert.ok(wechatSent.some((t) => t.includes('2. agy（本地自动热备') && t.includes('MacBook-Pro (mac-pro)') && t.includes('MacBook-Air (mac-air)')));

    // 1. Both online -> dispatched strictly to mac-pro (priority 100)
    nextMsgs = [textMsg('m-pro-1', '帮我查一下本地仓库状态')];
    await call('/poll');
    const proDispatch = await macPro.waitFor((m) => m.type === 'dispatch');
    assert.equal(proDispatch.event.messageId, 'm-pro-1');
    assert.equal(proDispatch.runtime, 'agy');
    assert.equal(macAir.received.filter((m) => m.type === 'dispatch').length, 0);
    assert.equal(grokHooks.length, 0);
    macPro.send({ type: 'result', deliveryId: proDispatch.deliveryId, messageId: 'm-pro-1', ok: true, repliedViaMcp: true });
    await new Promise((r) => setTimeout(r, 30));

    // 2. Replace mac-pro with a non-acking (hung/asleep) socket -> fails over to mac-air automatically!
    const hungPro = await connectWorker(mf, {
      headers: {
        'X-Worker-Id': 'mac-pro',
        'X-Worker-Runtime': 'agy',
        'X-Worker-Priority': '100',
        'X-Worker-Label': 'MacBook-Pro',
      },
      autoAck: false,
    });
    nextMsgs = [textMsg('m-failover-2', '主力机卡死时自动切备用机')];
    await call('/poll');
    const airDispatch = await macAir.waitFor((m) => m.type === 'dispatch' && m.event.messageId === 'm-failover-2');
    assert.equal(airDispatch.event.text, '主力机卡死时自动切备用机');
    assert.equal(grokHooks.length, 0);
    macAir.send({ type: 'result', deliveryId: airDispatch.deliveryId, messageId: 'm-failover-2', ok: true, repliedViaMcp: true });
    await new Promise((r) => setTimeout(r, 30));
    hungPro.close();

    // 3. Disconnect remaining Mac -> both offline -> auto fallback to Grok Bot HTTP webhook + offline notice!
    macAir.close();
    await new Promise((r) => setTimeout(r, 80));
    nextMsgs = [textMsg('m-offline-3', '两台电脑都合盖了')];
    await call('/poll');
    assert.equal(grokHooks.length, 1);
    assert.equal(grokHooks[0].messageId, 'm-offline-3');
    assert.equal(grokHooks[0].text, '两台电脑都合盖了');
    assert.ok(wechatSent.some((t) => t.includes('本地 agy 节点当前均离线') && t.includes('grok')));
  } finally {
    await mf.dispose();
  }
});

test('WS_OFFLINE_FALLBACK=queue holds messages offline and flushes immediately when a Mac connects', { timeout: 20000 }, async () => {
  let nextMsgs: unknown[] = [];
  const grokHooks: any[] = [];
  const wechatSent: string[] = [];

  const mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: await fixtureBundle,
      compatibilityDate: '2026-10-30',
      compatibilityFlags: ['nodejs_compat'],
      bindings: {
        GROK_DEBOUNCE_MS: '0',
        GROK_WEBHOOK_URL: GROK_HOOK,
        GROK_WEBHOOK_SECRET: GROK_SECRET,
        WS_OFFLINE_FALLBACK: 'queue',
      },
      durableObjects: { ACCOUNTS: { className: 'TestAccount', useSQLite: true } },
      outboundService: async (request) => {
        const url = new URL(request.url);
        if (url.hostname === 'grok.example.test') {
          grokHooks.push(await request.text());
          return new Response('ok');
        }
        if (url.pathname.endsWith('/getupdates')) {
          const msgs = nextMsgs;
          nextMsgs = [];
          return Response.json({ msgs, get_updates_buf: 'cursor-q' });
        }
        if (url.pathname.endsWith('/sendmessage')) {
          const body = (await request.json()) as any;
          wechatSent.push(body?.msg?.item_list?.[0]?.text_item?.text ?? '');
          return Response.json({ ret: 0 });
        }
        throw new Error('Unexpected outbound: ' + request.url);
      },
    }),
  );

  const call = async (path: string) => {
    const r = await mf.dispatchFetch('https://fixture.test' + path);
    return { status: r.status, data: (await r.json()) as any };
  };

  try {
    await call('/seed');
    // Bind to agy while Mac is online, then Mac goes offline (sleep)
    const initialMac = await connectWorker(mf, {
      headers: {
        'X-Worker-Id': 'mac-home',
        'X-Worker-Runtime': 'agy',
        'X-Worker-Priority': '80',
      },
    });
    nextMsgs = [textMsg('cmd-q-route', '/route agy')];
    await call('/poll');
    initialMac.close();
    await new Promise((r) => setTimeout(r, 80));

    // Message arrives while no Mac is online -> held in outbox, Grok NOT called, offline queue notice sent
    nextMsgs = [textMsg('m-queued-1', '等我开电脑再执行')];
    await call('/poll');
    assert.equal(grokHooks.length, 0);
    assert.equal((await call('/status')).data.grokWebhookPending, 1);
    assert.ok(wechatSent.some((t) => t.includes('消息已暂存')));

    // Mac comes online -> DO immediately flushes queued message over WebSocket!
    const mac = await connectWorker(mf, {
      headers: {
        'X-Worker-Id': 'mac-home',
        'X-Worker-Runtime': 'agy',
        'X-Worker-Priority': '80',
      },
    });
    const delivered = await mac.waitFor((m) => m.type === 'dispatch' && m.event.messageId === 'm-queued-1');
    assert.equal(delivered.event.text, '等我开电脑再执行');
    await new Promise((r) => setTimeout(r, 80));
    assert.equal((await call('/status')).data.grokWebhookPending, 0);
    mac.close();
  } finally {
    await mf.dispose();
  }
});

test('readiness probe skips unready Mac, dynamic models update /model, progress sends hint, and stop broadcasts cancel', { timeout: 20000 }, async () => {
  let nextMsgs: unknown[] = [];
  const wechatSent: string[] = [];

  const mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: await fixtureBundle,
      compatibilityDate: '2026-10-30',
      compatibilityFlags: ['nodejs_compat'],
      bindings: {
        GROK_DEBOUNCE_MS: '0',
        GROK_WEBHOOK_URL: GROK_HOOK,
        GROK_WEBHOOK_SECRET: GROK_SECRET,
      },
      durableObjects: { ACCOUNTS: { className: 'TestAccount', useSQLite: true } },
      outboundService: async (request) => {
        const url = new URL(request.url);
        if (url.pathname.endsWith('/getupdates')) {
          const msgs = nextMsgs;
          nextMsgs = [];
          return Response.json({ msgs, get_updates_buf: 'cursor-r' });
        }
        if (url.pathname.endsWith('/sendmessage')) {
          const body = (await request.json()) as any;
          wechatSent.push(body?.msg?.item_list?.[0]?.text_item?.text ?? '');
          return Response.json({ ret: 0 });
        }
        throw new Error('Unexpected outbound: ' + request.url);
      },
    }),
  );

  const call = async (path: string) => {
    const r = await mf.dispatchFetch('https://fixture.test' + path);
    return { status: r.status, data: (await r.json()) as any };
  };

  try {
    await call('/seed');
    // Connect Mac A (priority 100, NOT logged in) and Mac B (priority 50, READY with dynamic models)
    const macA = await connectWorker(mf, {
      headers: { 'X-Worker-Id': 'mac-a-agy', 'X-Worker-Runtime': 'agy', 'X-Worker-Priority': '100', 'X-Worker-Label': 'Mac-A' },
    });
    const macB = await connectWorker(mf, {
      headers: { 'X-Worker-Id': 'mac-b-agy', 'X-Worker-Runtime': 'agy', 'X-Worker-Priority': '50', 'X-Worker-Label': 'Mac-B' },
    });
    macA.send({ type: 'capabilities', ready: false, reason: '未登录 agy', models: [] });
    macB.send({
      type: 'capabilities',
      ready: true,
      reason: '',
      supportsModel: true,
      supportsWorkspace: true,
      models: [
        { id: 'gemini-5-preview', label: 'Gemini 5 Preview' },
        { id: 'claude-opus-5-5-high', label: 'Claude Opus 5.5 (High)' },
      ],
      workspaces: [
        { name: 'workspace', label: '默认总工作区' },
        { name: 'weixin-agent-gateway', label: 'weixin-agent-gateway' },
      ],
    });
    await new Promise((r) => setTimeout(r, 60));

    // /nodes shows Mac-A as unready, /model shows dynamic models, and ws 2 binds workspace!
    nextMsgs = [textMsg('c-nodes', '/nodes'), textMsg('c-route', 'route 2'), textMsg('c-model', '/model'), textMsg('c-ws', 'ws 2')];
    await call('/poll');
    assert.ok(wechatSent.some((t) => t.includes('未就绪(未登录 agy)')));
    assert.ok(wechatSent.some((t) => t.includes('Claude Opus 5.5 (High)')));
    assert.ok(wechatSent.some((t) => t.includes('工作区切换为：[2] weixin-agent-gateway')));

    // Even though route 2 picked mac-a-agy (higher priority), mac-a is unready -> automatically dispatches to mac-b with workspace & sessionMessageCount!
    nextMsgs = [textMsg('m-skip-unready', '测试跳过未登录节点')];
    await call('/poll');
    const bDispatch = await macB.waitFor((m) => m.type === 'dispatch' && m.event.messageId === 'm-skip-unready');
    assert.equal(bDispatch.event.text, '测试跳过未登录节点');
    assert.equal(bDispatch.event.workspace, 'weixin-agent-gateway');
    assert.equal(typeof bDispatch.event.sessionMessageCount, 'number');
    assert.equal(macA.received.filter((m) => m.type === 'dispatch').length, 0);

    // Progress frame delivers hint without marking message sent (stays pending for final reply)
    macB.send({ type: 'progress', deliveryId: bDispatch.deliveryId, messageId: 'm-skip-unready', text: '仍在处理中（已用时 30s）' });
    await new Promise((r) => setTimeout(r, 60));
    assert.ok(wechatSent.some((t) => t.includes('仍在处理中（已用时 30s）')));
    assert.equal((await call('/receive')).data.messages.some((m: any) => m.messageId === 'm-skip-unready'), true);

    // /stop command broadcasts cancel frame to online workers
    nextMsgs = [textMsg('c-stop', '/stop')];
    await call('/poll');
    const cancelFrame = await macB.waitFor((m) => m.type === 'cancel');
    assert.equal(cancelFrame.sessionId, 'default');
    assert.ok(wechatSent.some((t) => t.includes('发送中断信号')));

    macA.close();
    macB.close();
  } finally {
    await mf.dispose();
  }
});

test('native WeChat typing indicator suppresses text ack, /ps reads live WS status, and reply cancels typing', { timeout: 20000 }, async () => {
  let nextMsgs: unknown[] = [];
  const wechatSent: string[] = [];
  const typingCalls: Array<{ status: number; ticket: string }> = [];
  let getConfigCalls = 0;

  const mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: await fixtureBundle,
      compatibilityDate: '2026-10-30',
      compatibilityFlags: ['nodejs_compat'],
      bindings: {
        GROK_DEBOUNCE_MS: '0',
        GROK_WEBHOOK_URL: GROK_HOOK,
        GROK_WEBHOOK_SECRET: GROK_SECRET,
      },
      durableObjects: { ACCOUNTS: { className: 'TestAccount', useSQLite: true } },
      outboundService: async (request) => {
        const url = new URL(request.url);
        if (url.pathname.endsWith('/getupdates')) {
          const msgs = nextMsgs;
          nextMsgs = [];
          return Response.json({ msgs, get_updates_buf: 'cursor-t' });
        }
        if (url.pathname.endsWith('/getconfig')) {
          getConfigCalls++;
          return Response.json({ ret: 0, typing_ticket: 'ticket-abc-123' });
        }
        if (url.pathname.endsWith('/sendtyping')) {
          const body = (await request.json()) as any;
          typingCalls.push({ status: body.status, ticket: body.typing_ticket });
          return Response.json({ ret: 0 });
        }
        if (url.pathname.endsWith('/sendmessage')) {
          const body = (await request.json()) as any;
          wechatSent.push(body?.msg?.item_list?.[0]?.text_item?.text ?? '');
          return Response.json({ ret: 0 });
        }
        throw new Error('Unexpected outbound: ' + request.url);
      },
    }),
  );

  const call = async (path: string, body?: unknown) => {
    const r = await mf.dispatchFetch('https://fixture.test' + path, {
      method: body === undefined ? 'GET' : 'POST',
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: r.status, data: (await r.json()) as any };
  };

  try {
    await call('/seed');
    const mac = await connectWorker(mf, {
      headers: { 'X-Worker-Id': 'mac-pro-agy', 'X-Worker-Runtime': 'agy', 'X-Worker-Priority': '100', 'X-Worker-Label': 'MacBook-Pro' },
    });
    nextMsgs = [textMsg('c-route', '/route agy')];
    await call('/poll');

    // 1. User sends a question -> native typing status=1 sent via getconfig+sendtyping, NO "收到，正在处理。" text bubble!
    nextMsgs = [textMsg('m-typing-1', '看看我的交割单')];
    await call('/poll');
    const dispatched = await mac.waitFor((m) => m.type === 'dispatch' && m.event.messageId === 'm-typing-1');
    assert.equal(getConfigCalls, 1);
    assert.ok(typingCalls.some((c) => c.status === 1 && c.ticket === 'ticket-abc-123'));
    assert.equal(wechatSent.some((t) => t.includes('收到，正在处理')), false, 'native typing replaces noisy text ack');

    // 2. Worker pushes silent WS status frame -> /ps returns live step with zero unsolicited chat bubbles
    mac.send({
      type: 'status',
      deliveryId: dispatched.deliveryId,
      sessionId: 'default',
      messageId: 'm-typing-1',
      workspace: 'workspace',
      model: 'gemini-4-neon-high',
      currentStep: '联网搜索资料与行情',
      stepCount: 2,
      completedSteps: ['读取本地文件'],
      startedAt: Date.now() - 15_000,
      typing: true,
    });
    await new Promise((r) => setTimeout(r, 60));

    nextMsgs = [textMsg('c-ps', '/ps')];
    await call('/poll');
    assert.ok(wechatSent.some((t) => t.includes('当前步骤：联网搜索资料与行情（第 2 步）') && t.includes('读取本地文件')));

    // 3. Final reply sent -> typing indicator cancelled (status=2), result syncs conversationId to DO and clears /ps active task
    assert.equal((await call('/reply', { id: 'm-typing-1', text: '分析完成：建议观望。' })).data.status, 'sent');
    mac.send({
      type: 'result',
      deliveryId: dispatched.deliveryId,
      sessionId: 'default',
      messageId: 'm-typing-1',
      workspace: 'workspace',
      conversationId: 'conv-mac-sync-999',
      ok: true,
    });
    await new Promise((r) => setTimeout(r, 60));
    assert.ok(typingCalls.some((c) => c.status === 2));
    assert.equal((await call('/status')).data.activeSession.workerSessions['mac-pro-agy::workspace'], 'conv-mac-sync-999');

    nextMsgs = [textMsg('c-ps-after', '/ps')];
    await call('/poll');
    assert.ok(wechatSent.some((t) => t.includes('暂无正在运行的本地任务') && t.includes('agy -r conv-mac-sync-999')));

    // 4. Subsequent dispatch carries workerSessions for cloud-backed resume recovery
    nextMsgs = [textMsg('m-typing-2', '继续分析')];
    await call('/poll');
    const dispatched2 = await mac.waitFor((m) => m.type === 'dispatch' && m.event.messageId === 'm-typing-2');
    assert.equal(dispatched2.event.workerSessions?.['mac-pro-agy::workspace'], 'conv-mac-sync-999');

    mac.close();
  } finally {
    await mf.dispose();
  }
});

test('workspace-aware affinity routing picks the Mac owning the workspace and holds safely when that Mac is offline', { timeout: 20000 }, async () => {
  let nextMsgs: unknown[] = [];
  const grokHooks: string[] = [];
  const wechatSent: string[] = [];

  const mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: await fixtureBundle,
      compatibilityDate: '2026-10-30',
      compatibilityFlags: ['nodejs_compat'],
      bindings: {
        GROK_DEBOUNCE_MS: '0',
        GROK_WEBHOOK_URL: GROK_HOOK,
        GROK_WEBHOOK_SECRET: GROK_SECRET,
      },
      durableObjects: { ACCOUNTS: { className: 'TestAccount', useSQLite: true } },
      outboundService: async (request) => {
        const url = new URL(request.url);
        if (url.hostname === 'grok.example.test') {
          grokHooks.push(await request.text());
          return new Response('ok');
        }
        if (url.pathname.endsWith('/getupdates')) {
          const msgs = nextMsgs;
          nextMsgs = [];
          return Response.json({ msgs, get_updates_buf: 'cursor-ws-aff' });
        }
        if (url.pathname.endsWith('/sendmessage')) {
          const body = (await request.json()) as any;
          wechatSent.push(body?.msg?.item_list?.[0]?.text_item?.text ?? '');
          return Response.json({ ret: 0 });
        }
        if (url.pathname.endsWith('/getconfig')) return Response.json({ ret: 0, typing_ticket: 'tk-aff' });
        if (url.pathname.endsWith('/sendtyping')) return Response.json({ ret: 0 });
        throw new Error('Unexpected outbound: ' + request.url);
      },
    }),
  );

  const call = async (path: string) => {
    const r = await mf.dispatchFetch('https://fixture.test' + path);
    return { status: r.status, data: (await r.json()) as any };
  };

  try {
    await call('/seed');
    // Mac A (priority 100) has workspace + ai-video-studio; Mac B (priority 50) has workspace + sony-tv-agent
    const macA = await connectWorker(mf, {
      headers: {
        'X-Worker-Id': 'mac-a-agy',
        'X-Worker-Runtime': 'agy',
        'X-Worker-Label': 'Mac-A',
        'X-Worker-Priority': '100',
      },
    });
    const macB = await connectWorker(mf, {
      headers: {
        'X-Worker-Id': 'mac-b-agy',
        'X-Worker-Runtime': 'agy',
        'X-Worker-Label': 'Mac-B',
        'X-Worker-Priority': '50',
      },
    });
    macA.send({
      type: 'capabilities',
      ready: true,
      supportsWorkspace: true,
      workspaces: [
        { name: 'workspace', label: '默认总工作区' },
        { name: 'ai-video-studio', label: 'ai-video-studio' },
      ],
    });
    macB.send({
      type: 'capabilities',
      ready: true,
      supportsWorkspace: true,
      workspaces: [
        { name: 'workspace', label: '默认总工作区' },
        { name: 'sony-tv-agent', label: 'sony-tv-agent' },
      ],
    });
    await new Promise((r) => setTimeout(r, 80));

    // Switch session to agy pool and select Mac-B-only workspace 'sony-tv-agent'
    nextMsgs = [textMsg('cmd-r', '/route agy'), textMsg('cmd-w', '/ws sony-tv-agent')];
    await call('/poll');

    // Even though Mac A has higher priority (100 > 50), message MUST route directly to Mac B!
    nextMsgs = [textMsg('m-aff-1', '打开客厅电视')];
    await call('/poll');
    const deliveredB = await macB.waitFor((m) => m.type === 'dispatch' && m.event.messageId === 'm-aff-1');
    assert.equal(deliveredB.event.workspace, 'sony-tv-agent');
    assert.equal(macA.received.some((m) => m.type === 'dispatch' && m.event?.messageId === 'm-aff-1'), false);

    // Now Mac B disconnects while workspace is still sony-tv-agent -> MUST NOT silently run on Mac A or fall back to Grok!
    macB.close();
    await new Promise((r) => setTimeout(r, 80));
    nextMsgs = [textMsg('m-aff-2', '调大电视音量')];
    await call('/poll');
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(macA.received.some((m) => m.type === 'dispatch' && m.event?.messageId === 'm-aff-2'), false);
    assert.equal(grokHooks.length, 0);
    assert.ok(wechatSent.some((t) => t.includes('sony-tv-agent') && t.includes('暂存')));

    macA.close();
  } finally {
    await mf.dispose();
  }
});
