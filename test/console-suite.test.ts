import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { build } from 'esbuild';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { computeNextRunAt } from '../src/scheduler';
import {
  buildOfflinePromptEnhancement,
  buildPromptEnhanceMetaPrompt,
  parsePromptEnhanceResponse,
  renderConsoleAppIconSvg,
  renderPwaManifest,
} from '../src/console-features';

const ORIGIN = 'https://bridge.example.test';
const TOKEN = 'suite-owner-token-0123456789abcdef0123456789abcdef';
const AGENT_TOK = 'suite-agent-token-0123456789abcdef0123456789abcdef';

const prodBundle = build({
  entryPoints: ['src/index.ts'],
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'browser',
  external: ['cloudflare:workers', 'node:crypto', 'node:buffer'],
}).then((r) => r.outputFiles[0]!.text);

test('Phase 1 & 3 unit: PWA manifest/icon, prompt enhancer parsing/offline fallback, and Beijing-time scheduler math', async () => {
  const mRes = renderPwaManifest();
  assert.equal(mRes.status, 200);
  const manifest = (await mRes.json()) as { start_url: string; display: string; icons: Array<{ src: string }> };
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.start_url, '/console');
  assert.equal(manifest.icons[0]?.src, '/console-icon.svg');

  const iconRes = renderConsoleAppIconSvg();
  assert.equal(iconRes.status, 200);
  assert.match(await iconRes.text(), /<svg/);

  const meta = buildPromptEnhanceMetaPrompt({ draft: '做一条猫咪纸箱改造视频', category: 'video' });
  assert.match(meta, /视频\/分镜/);
  assert.match(meta, /猫咪纸箱改造视频/);

  const parsed = parsePromptEnhanceResponse(
    '```json\n{"enhancedPrompt":"【9:16 竖屏脚本】...","notes":"已补全分镜与光影","suggestions":["改成 15 秒","加反转结尾"]}\n```',
    'Mac-codex',
  );
  assert.equal(parsed.enhancedPrompt, '【9:16 竖屏脚本】...');
  assert.equal(parsed.suggestions.length, 2);
  assert.equal(parsed.engine, 'Mac-codex');

  const offline = buildOfflinePromptEnhancement({ draft: '做一段猫咪改造视频', category: 'auto' });
  assert.equal(offline.engine, 'offline-template');
  assert.match(offline.enhancedPrompt, /分镜表/);

  // Beijing Time (UTC+8): 2026-12-26 is Saturday. Next weekday 16:15 = Monday 2026-12-28 16:15 UTC+8 = 08:15 UTC.
  const satMorningUtc = Date.UTC(2026, 11, 26, 2, 0, 0);
  const nextWeekday = computeNextRunAt(
    { schedule_kind: 'weekdays', time_hhmm: '16:15', weekdays: '1,2,3,4,5', interval_minutes: 60, run_at: null, enabled: 1 },
    satMorningUtc,
  );
  assert.equal(nextWeekday, Date.UTC(2026, 11, 28, 8, 15, 0));

  const nextDaily = computeNextRunAt(
    { schedule_kind: 'daily', time_hhmm: '16:15', weekdays: '1,2,3,4,5', interval_minutes: 60, run_at: null, enabled: 1 },
    satMorningUtc,
  );
  assert.equal(nextDaily, Date.UTC(2026, 11, 26, 8, 15, 0));

  const nextInterval = computeNextRunAt(
    { schedule_kind: 'interval', time_hhmm: '09:00', weekdays: '', interval_minutes: 30, run_at: null, enabled: 1 },
    satMorningUtc,
  );
  assert.equal(nextInterval, satMorningUtc + 30 * 60_000);
});

test('Phase 5 daemon RPC unit: sandboxed workspace browse, read, and path-traversal / secret blocking', async () => {
  // @ts-expect-error ESM .mjs daemon helper has no .d.ts
  const { handleDaemonRpc } = await import('../clients/local-daemon/rpc-handlers.mjs');
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'wx-ws-rpc-'));
  try {
    mkdirSync(path.join(tmpDir, 'notes'));
    writeFileSync(path.join(tmpDir, 'notes', 'hello.md'), '# Hello\nSecret: my-secret-tok-123456\n');
    writeFileSync(path.join(tmpDir, '.env'), 'SECRET=123');
    const ctx = {
      config: { workdir: tmpDir, workerLabel: 'Test-Mac', runtime: 'agy', bridgeToken: 'my-secret-tok-123456' },
      harness: { runTurn: async () => ({ ok: true, replyText: 'ok' }) },
      capabilities: { workspaces: [{ name: 'demo', label: 'demo', path: tmpDir }] },
    };

    const list = (await handleDaemonRpc({ method: 'ws_browse', params: { workspace: 'demo', subpath: '' } }, ctx)) as {
      items: Array<{ name: string; isDir: boolean }>;
    };
    assert.ok(list.items.some((i) => i.name === 'notes' && i.isDir));
    assert.ok(!list.items.some((i) => i.name === '.env'));

    const file = (await handleDaemonRpc({ method: 'ws_read', params: { workspace: 'demo', subpath: 'notes/hello.md' } }, ctx)) as {
      kind: string;
      content: string;
    };
    assert.equal(file.kind, 'text');
    assert.match(file.content, /# Hello/);
    assert.ok(!file.content.includes('my-secret-tok-123456'));

    await assert.rejects(
      () => handleDaemonRpc({ method: 'ws_read', params: { workspace: 'demo', subpath: '../etc/passwd' } }, ctx),
      /非法路径/,
    );
    await assert.rejects(
      () => handleDaemonRpc({ method: 'ws_read', params: { workspace: 'demo', subpath: '.env' } }, ctx),
      /禁止远程访问/,
    );

    // P0-2 Hard Sandbox test: tenant_turn MUST run in ~/.weixin-agent-gateway/family-sandbox with sandboxedTenant=true, NEVER Owner's workspace!
    let capturedOpts: Record<string, unknown> = {};
    const tenantCtx = {
      config: { workdir: tmpDir, workerLabel: 'Test-Mac', runtime: 'codex', bridgeToken: 'my-secret-tok-123456' },
      harness: {
        runTurn: async (_ev: unknown, _st: unknown, _cfg: unknown, _run: unknown, opts: Record<string, unknown>) => {
          capturedOpts = opts;
          return { ok: true, replyText: '沙箱安全回复 my-secret-tok-123456' };
        },
      },
      capabilities: { workspaces: [{ name: 'demo', label: 'demo', path: tmpDir }] },
    };
    const tRes = (await handleDaemonRpc(
      { method: 'tenant_turn', params: { prompt: '你好', workspace: 'demo', blockedPaths: ['inote/personal'] } },
      tenantCtx,
    )) as { text: string; workspace: string; sandboxed: boolean };
    assert.equal(tRes.workspace, 'family-sandbox');
    assert.equal(tRes.sandboxed, true);
    assert.equal(capturedOpts.sandboxedTenant, true);
    assert.match(String(capturedOpts.cwd || ''), /family-sandbox$/);
    assert.ok(!String(capturedOpts.cwd || '').includes(tmpDir));
    assert.ok(!tRes.text.includes('my-secret-tok-123456'));
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('End-to-end Phases 1-5: 365d bookmark/PWA, prompt enhancer RPC, macros, multimodal upload, live logs, jobs, dual PK, summary edit, workspace RPC, telemetry', async () => {
  const script = await prodBundle;
  let servedInbound = false;
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script,
      compatibilityDate: '2025-04-01',
      compatibilityFlags: ['nodejs_compat'],
      bindings: {
        BRIDGE_TOKEN: TOKEN,
        AGENT_TOKEN: AGENT_TOK,
        APP_ORIGIN: ORIGIN,
        GROK_DEBOUNCE_MS: '0',
      },
      durableObjects: { ACCOUNTS: { className: 'WeixinAccount', useSQLite: true } },
      outboundService: async (request) => {
      const u = new URL(request.url);
      if (u.pathname.endsWith('/get_bot_qrcode')) {
        return Response.json({ qrcode: 'qr-1', qrcode_img_content: 'https://weixin.example/qr' });
      }
      if (u.pathname.endsWith('/get_qrcode_status')) {
        return Response.json({
          status: 'confirmed',
          bot_token: 'mock-bot-token',
          ilink_bot_id: 'bot-1',
          baseurl: 'https://ilinkai.weixin.qq.com',
          ilink_user_id: 'owner-1',
        });
      }
      if (u.pathname.endsWith('/getconfig')) return Response.json({ ret: 0, typing_ticket: 'ticket-1' });
      if (u.pathname.endsWith('/sendtyping')) return Response.json({ ret: 0 });
      if (u.pathname.endsWith('/sendmessage')) return Response.json({ ret: 0 });
      if (u.pathname.endsWith('/getupdates')) {
        if (!servedInbound) {
          servedInbound = true;
          return Response.json({
            ret: 0,
            get_updates_buf: 'cursor-1',
            msgs: [
              {
                message_id: 9101,
                from_user_id: 'owner-1',
                message_type: 1,
                context_token: 'ctx-tok-suite',
                item_list: [{ type: 1, text_item: { text: '你好' } }],
              },
            ],
          });
        }
        return Response.json({ ret: 0, get_updates_buf: 'cursor-1', msgs: [] });
      }
      return Response.json({ ok: true });
    },
    }),
  );

  try {
    // 1. Bind owner account & seed initial WeChat context
    const ownerHeaders = { Authorization: `Bearer ${TOKEN}` };
    await mf.dispatchFetch(`${ORIGIN}/api/login/start`, { method: 'POST', headers: ownerHeaders });
    await mf.dispatchFetch(`${ORIGIN}/api/login/status`, { method: 'POST', headers: ownerHeaders });
    await new Promise((r) => setTimeout(r, 1300));

    // 2. Connect two mock local WS workers (Mac-A agy + Mac-Codex)
    const dispatchedEvents: Array<Record<string, unknown>> = [];
    const connectWorker = async (workerId: string, runtime: string, label: string, priority: number) => {
      const res = await mf.dispatchFetch(`${ORIGIN}/ws/agent`, {
        headers: {
          Authorization: `Bearer ${TOKEN}`,
          Upgrade: 'websocket',
          'X-Worker-Id': workerId,
          'X-Worker-Runtime': runtime,
          'X-Worker-Label': label,
          'X-Worker-Priority': String(priority),
          'X-Worker-Ready': 'true',
        },
      });
      assert.equal(res.status, 101);
      const ws = res.webSocket!;
      ws.accept();
      ws.send(
        JSON.stringify({
          type: 'capabilities',
          ready: true,
          supportsModel: true,
          supportsWorkspace: true,
          workspaces: [{ name: 'workspace', label: 'workspace' }],
        }),
      );
      ws.addEventListener('message', (ev) => {
        const msg = JSON.parse(typeof ev.data === 'string' ? ev.data : String(ev.data)) as Record<string, unknown>;
        if (msg.type === 'dispatch') {
          const evt = msg.event as { messageId: string; attachments?: Array<{ messageId: string }> };
          dispatchedEvents.push(msg);
          ws.send(JSON.stringify({ type: 'ack', deliveryId: msg.deliveryId, messageId: evt.messageId }));
          ws.send(
            JSON.stringify({
              type: 'status',
              sessionId: 'default',
              messageId: evt.messageId,
              currentStep: `${label} 正在读取工作区代码`,
              stepCount: 2,
              liveLogs: [
                { ts: Date.now() - 2000, text: `${label} 已接单` },
                { ts: Date.now(), text: `${label} 正在读取工作区代码` },
              ],
            }),
          );
        } else if (msg.type === 'rpc') {
          if (msg.method === 'prompt_enhance') {
            ws.send(
              JSON.stringify({
                type: 'rpc_result',
                rpcId: msg.rpcId,
                ok: true,
                data: {
                  rawText: JSON.stringify({
                    enhancedPrompt: '【增强版分镜】9:16 竖屏 30 秒，前 3 秒强反差开场…',
                    notes: '已补充镜头节奏与光影规范',
                    suggestions: ['改成 15 秒', '纯无声 ASMR'],
                  }),
                  workerLabel: label,
                },
              }),
            );
          } else if (msg.method === 'ephemeral_run') {
            ws.send(
              JSON.stringify({
                type: 'rpc_result',
                rpcId: msg.rpcId,
                ok: true,
                data: {
                  text: `来自 ${label} 的深度回答：观点清晰且结构完整。`,
                  model: runtime === 'codex' ? 'gpt-6.3-astra' : 'neon-high',
                  workerLabel: label,
                  latencyMs: 1200,
                },
              }),
            );
          } else if (msg.method === 'ws_browse') {
            ws.send(
              JSON.stringify({
                type: 'rpc_result',
                rpcId: msg.rpcId,
                ok: true,
                data: { workspace: 'workspace', subpath: '', total: 1, items: [{ name: 'README.md', path: 'README.md', isDir: false, size: 128 }] },
              }),
            );
          }
        }
      });
      return ws;
    };

    const wsAgy = await connectWorker('mac-a-agy', 'agy', 'MacA (agy)', 100);
    const wsCodex = await connectWorker('mac-codex', 'codex', 'MacA (codex)', 90);

    // 3. PWA manifest (always clean /console with zero secrets) & SVG icon routes
    const manifestRes = await mf.dispatchFetch(`${ORIGIN}/manifest.webmanifest?k=testkey`);
    assert.equal(manifestRes.status, 200);
    const manifestBody = await manifestRes.text();
    assert.match(manifestBody, /"standalone"/);
    assert.ok(!manifestBody.includes('testkey'));
    const svgRes = await mf.dispatchFetch(`${ORIGIN}/console-icon.svg`);
    assert.equal(svgRes.status, 200);

    // 4. Unlock Console & verify legacy plaintext mint_bookmark is removed
    const unlock = await mf.dispatchFetch(`${ORIGIN}/api/console/unlock`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
      body: JSON.stringify({ key: AGENT_TOK }),
    });
    assert.equal(unlock.status, 200);
    const cookie = (unlock.headers.get('Set-Cookie') ?? '').split(';')[0]!;
    const authHeaders = { 'Content-Type': 'application/json', Origin: ORIGIN, Cookie: cookie };

    const legacyMintRes = await mf.dispatchFetch(`${ORIGIN}/api/console/action`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ action: 'mint_bookmark', label: 'iPhone Safari' }),
    });
    assert.equal(legacyMintRes.status, 400);

    // 5. Phase 1: Async Prompt Enhancer via /api/console/job + Quick Macros CRUD
    const enhStartRes = await mf.dispatchFetch(`${ORIGIN}/api/console/job`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ op: 'prompt_enhance', draft: '做一个猫咪纸箱视频', category: 'video' }),
    });
    assert.equal(enhStartRes.status, 200);
    const enhStart = (await enhStartRes.json()) as { ok: boolean; jobId: string };
    assert.equal(enhStart.ok, true);
    await new Promise((r) => setTimeout(r, 80));
    const enhPollRes = await mf.dispatchFetch(`${ORIGIN}/api/console/job?id=${encodeURIComponent(enhStart.jobId)}`, {
      headers: { Cookie: cookie },
    });
    const enhJson = (await enhPollRes.json()) as { status: string; result: { enhancedPrompt: string; suggestions: string[] } };
    assert.equal(enhJson.status, 'done');
    assert.match(enhJson.result.enhancedPrompt, /增强版分镜/);
    assert.equal(enhJson.result.suggestions.length, 2);

    const macroSave = await mf.dispatchFetch(`${ORIGIN}/api/console/action`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ action: 'save_macro', name: '腾讯日报', icon: '📈', prompt: '分析 {{股票}} 收盘走势' }),
    });
    assert.equal(macroSave.status, 200);

    // 6. Phase 2: Atomic Console Multimodal Upload + /admin/attachment?messageId=up-...
    const tinyPngB64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=';
    const mediaDispatch = await mf.dispatchFetch(`${ORIGIN}/api/console/action`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        action: 'dispatch_media',
        text: '请看这张控制台直传图',
        files: [{ name: 'shot.png', mimeType: 'image/png', base64: tinyPngB64 }],
      }),
    });
    assert.equal(mediaDispatch.status, 200);
    const mediaEvt = dispatchedEvents.find((d) => JSON.stringify(d).includes('shot.png')) as
      | { event: { attachments: Array<{ messageId: string }> } }
      | undefined;
    assert.ok(mediaEvt);
    const upId = mediaEvt!.event.attachments[0]!.messageId;
    assert.match(upId, /^up-/);
    const dlRes = await mf.dispatchFetch(`${ORIGIN}/admin/attachment?messageId=${encodeURIComponent(upId)}&index=0`, {
      headers: ownerHeaders,
    });
    assert.equal(dlRes.status, 200);
    assert.equal(dlRes.headers.get('Content-Type'), 'image/png');

    // Verify liveLogs surfaced in console state
    const liveStateRes = await mf.dispatchFetch(`${ORIGIN}/api/console/state`, { headers: { Cookie: cookie } });
    const liveState = (await liveStateRes.json()) as {
      pipeline: { inFlight: Array<{ liveLogs?: Array<{ text: string }> }> };
    };
    assert.ok(liveState.pipeline.inFlight.some((x) => (x.liveLogs?.length ?? 0) >= 2));

    // 7. Phase 3: Scheduled Jobs CRUD
    const jobSave = await mf.dispatchFetch(`${ORIGIN}/api/console/action`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        action: 'save_job',
        name: '港股收盘分析',
        prompt: '分析腾讯技术面',
        scheduleKind: 'weekdays',
        timeHhmm: '16:15',
        target: 'codex',
      }),
    });
    assert.equal(jobSave.status, 200);
    const jobJson = (await jobSave.json()) as { state: { scheduledJobs: Array<{ name: string; enabled: number; next_run_at: number | null }> } };
    const createdJob = jobJson.state.scheduledJobs.find((j) => j.name === '港股收盘分析');
    assert.ok(createdJob && createdJob.enabled === 1 && typeof createdJob.next_run_at === 'number');

    // 8. Phase 4: Async Multi-Model Compare via /api/console/job + Summary Edit + Export Session Reader
    const pkStartRes = await mf.dispatchFetch(`${ORIGIN}/api/console/job`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ op: 'multi_compare', prompt: '如何设计高可用网关？', targetA: 'mac-a-agy', targetB: 'mac-codex' }),
    });
    assert.equal(pkStartRes.status, 200);
    const pkStart = (await pkStartRes.json()) as { ok: boolean; jobId: string };
    await new Promise((r) => setTimeout(r, 80));
    const pkPollRes = await mf.dispatchFetch(`${ORIGIN}/api/console/job?id=${encodeURIComponent(pkStart.jobId)}`, {
      headers: { Cookie: cookie },
    });
    const pkJson = (await pkPollRes.json()) as { status: string; result: { pk: { result_a: string; result_b: string } } };
    assert.equal(pkJson.status, 'done');
    assert.match(pkJson.result.pk.result_a, /MacA \(agy\)/);
    assert.match(pkJson.result.pk.result_b, /MacA \(codex\)/);

    const sumEdit = await mf.dispatchFetch(`${ORIGIN}/api/console/action`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ action: 'edit_summary', sessionId: 'default', summary: '人工修正的跨端记忆摘要' }),
    });
    assert.equal(sumEdit.status, 200);

    const exportRes = await mf.dispatchFetch(`${ORIGIN}/api/console/rpc`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ op: 'export_session_reader', sessionId: 'default' }),
    });
    assert.equal(exportRes.status, 200);
    const exportJson = (await exportRes.json()) as { ok: boolean; path: string };
    assert.match(exportJson.path, /^\/r\/[A-Za-z0-9_-]{32,64}$/);

    // 9. Phase 5: Remote Workspace Browse RPC + 7-day Telemetry structure
    const wsBrowseRes = await mf.dispatchFetch(`${ORIGIN}/api/console/rpc`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ op: 'ws_browse', workerId: 'mac-a-agy', workspace: 'workspace', subpath: '' }),
    });
    assert.equal(wsBrowseRes.status, 200);
    const wsBrowseJson = (await wsBrowseRes.json()) as { ok: boolean; data: { items: Array<{ name: string }> } };
    assert.equal(wsBrowseJson.data.items[0]?.name, 'README.md');

    const finalStateRes = await mf.dispatchFetch(`${ORIGIN}/api/console/state`, { headers: { Cookie: cookie } });
    const finalState = (await finalStateRes.json()) as { telemetry: { windowDays: number }; pkRuns: unknown[]; scheduledJobs: unknown[]; macros: unknown[] };
    assert.equal(finalState.telemetry.windowDays, 7);
    assert.ok(finalState.pkRuns.length >= 1);
    assert.ok(finalState.scheduledJobs.length >= 1);
    assert.ok(finalState.macros.length >= 1);

    wsAgy.close();
    wsCodex.close();
  } finally {
    await mf.dispose();
  }
});
