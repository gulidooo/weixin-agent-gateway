import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { renderMarkdownToHtml } from '../src/markdown-render';
import { renderUnifiedDiffHtml } from '../src/approval';

const TOKEN = 'reader-fixture-token-with-at-least-32-chars';
const AGENT_TOK = 'reader-agent-token-with-at-least-32-chars';
const ORIGIN = 'https://bridge.example.test';

const prodBundle = build({
  entryPoints: ['src/index.ts'],
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'browser',
  external: ['cloudflare:workers', 'node:crypto', 'node:buffer'],
}).then((r) => r.outputFiles[0]!.text);

test('renderMarkdownToHtml renders GFM tables, code blocks, quotes, lists, and escapes XSS safely', () => {
  const md = [
    '## 核心结论',
    '',
    '> 保持**观望**，勿追高',
    '',
    '| 标的 | 价格 |',
    '| --- | ---: |',
    '| 五粮液 | 128.5 |',
    '',
    '```ts',
    'const x = "<script>alert(1)</script>";',
    '```',
    '',
    '危险注入：<script>alert(1)</script> [click](javascript:alert(1)) [ok](https://example.com)',
  ].join('\n');

  const html = renderMarkdownToHtml(md);
  assert.match(html, /<h2>核心结论<\/h2>/);
  assert.match(html, /<blockquote>保持<strong>观望<\/strong>，勿追高<\/blockquote>/);
  assert.match(html, /<div class="table-wrap"><table>/);
  assert.match(html, /<td style="text-align:right">128\.5<\/td>/);
  assert.match(html, /class="copy-code-btn"/);
  assert.match(html, /href="https:\/\/example\.com"/);
  assert.ok(!html.includes('<script>'), 'raw script tags must be escaped');
  assert.ok(!html.includes('href="javascript:'), 'javascript: URLs must never become clickable links');
});

test('POST /api/render-doc requires auth and GET /r/:token serves strict-CSP HTML reader page', { timeout: 15000 }, async () => {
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
    // Unauthenticated creation rejected
    const unauth = await mf.dispatchFetch(ORIGIN + '/api/render-doc', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ markdown: '# hi' }),
    });
    assert.equal(unauth.status, 401);

    // Seed one context entry so session timeline tab renders alongside current reply
    await mf.dispatchFetch(ORIGIN + '/mcp', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + AGENT_TOK,
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'ctx_append', arguments: { role: 'user', content: '帮我对比五粮液和腾讯' } },
      }),
    });

    // AGENT_TOKEN creates encrypted reader doc with sessionId
    const createRes = await mf.dispatchFetch(ORIGIN + '/api/render-doc', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + AGENT_TOK,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        title: '收盘分析报告',
        markdown: '## 持仓概览\n\n| 标的 | 建议 |\n| --- | --- |\n| 五粮液 | 持有 |\n\n## 代码参考\n\n```js\nconsole.log(1)\n```',
        meta: { sessionId: 'default', sessionName: '收盘持仓', workerLabel: 'MacBook-Pro', model: 'neon-high', workspace: 'workspace' },
      }),
    });
    assert.equal(createRes.status, 200);
    const created = (await createRes.json()) as { token: string; url: string; expiresAt: number };
    assert.match(created.token, /^[A-Za-z0-9_-]{32,64}$/);
    assert.equal(created.url, `${ORIGIN}/r/${created.token}`);
    assert.ok(created.expiresAt > Date.now());

    // Public GET /r/<token> serves interactive HTML with strict CSP, A-/A+, CSV export, TOC, and session timeline
    const pageRes = await mf.dispatchFetch(created.url);
    assert.equal(pageRes.status, 200);
    assert.match(pageRes.headers.get('Content-Type') ?? '', /text\/html/);
    assert.match(pageRes.headers.get('Content-Security-Policy') ?? '', /default-src 'none'/);
    assert.equal(pageRes.headers.get('X-Robots-Tag'), 'noindex, nofollow');
    const html = await pageRes.text();
    assert.match(html, /收盘分析报告/);
    assert.match(html, /五粮液/);
    assert.match(html, /复制代码/);
    assert.match(html, /导出 CSV/);
    assert.match(html, /id="fontInc"/);
    assert.match(html, /会话记录 \(1\)/);
    assert.match(html, /帮我对比五粮液和腾讯/);

    // Validate the emitted inline script parses cleanly with zero JS syntax errors!
    const scriptMatches = Array.from(html.matchAll(/<script\b(?![^>]*type="application\/json")[^>]*>([\s\S]*?)<\/script>/g));
    assert.equal(scriptMatches.length, 1, 'expected exactly one executable inline script');
    assert.doesNotThrow(() => new Function(scriptMatches[0]![1]!), 'inline reader script must be valid JavaScript');

    // Quick action panel buttons exist in reader HTML
    assert.match(html, /沉淀到 iNote/);
    assert.match(html, /生成 Excel 发微信/);
    assert.match(html, /id="followupInput"/);

    // Nonexistent token returns 404
    const missing = await mf.dispatchFetch(`${ORIGIN}/r/${'a'.repeat(43)}`);
    assert.equal(missing.status, 404);
  } finally {
    await mf.dispose();
  }
});

test('renderUnifiedDiffHtml colorizes diff lines, counts additions/deletions, and escapes HTML', () => {
  const diff = [
    'diff --git a/src/app.ts b/src/app.ts',
    '--- a/src/app.ts',
    '+++ b/src/app.ts',
    '@@ -1,3 +1,4 @@',
    ' const ok = true;',
    '-const oldVal = "<script>";',
    '+const newVal = "safe";',
    '+const extra = 1;',
  ].join('\n');
  const res = renderUnifiedDiffHtml(diff);
  assert.equal(res.additions, 2);
  assert.equal(res.deletions, 1);
  assert.match(res.html, /class="d-line d-file"/);
  assert.match(res.html, /class="d-line d-hunk"/);
  assert.match(res.html, /class="d-line d-add"/);
  assert.match(res.html, /class="d-line d-del"/);
  assert.ok(!res.html.includes('<script>'), 'diff HTML must escape raw tags');
});

function assertValidInlineScripts(html: string, label: string) {
  const scripts = Array.from(html.matchAll(/<script\b(?![^>]*type="application\/json")[^>]*>([\s\S]*?)<\/script>/g));
  assert.ok(scripts.length >= 1, `${label}: expected at least one inline script`);
  for (const m of scripts) {
    assert.doesNotThrow(() => new Function(m[1]!), `${label}: inline script must parse cleanly`);
  }
}

test('End-to-end: gateway unified Grok reader, reader quick actions, colored diff approval, and /console', { timeout: 25000 }, async () => {
  const sentTexts: string[] = [];
  let servedInbound = false;
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: await prodBundle,
      compatibilityDate: '2026-10-30',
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
        if (u.pathname.endsWith('/getconfig')) {
          return Response.json({ ret: 0, typing_ticket: 'ticket-1' });
        }
        if (u.pathname.endsWith('/sendtyping')) {
          return Response.json({ ret: 0 });
        }
        if (u.pathname.endsWith('/getupdates')) {
          if (!servedInbound) {
            servedInbound = true;
            return Response.json({
              ret: 0,
              get_updates_buf: 'cursor-1',
              msgs: [{
                message_id: 9001,
                from_user_id: 'owner-1',
                message_type: 1,
                context_token: 'ctx-tok-1',
                item_list: [{ type: 1, text_item: { text: '你好' } }],
              }],
            });
          }
          return Response.json({ ret: 0, get_updates_buf: 'cursor-1', msgs: [] });
        }
        if (u.pathname.endsWith('/sendmessage')) {
          const parsed = (await request.json()) as any;
          const text = parsed?.msg?.item_list?.[0]?.text_item?.text ?? '';
          sentTexts.push(text);
          return Response.json({ ret: 0 });
        }
        throw new Error('Unexpected outbound: ' + request.url);
      },
    }),
  );

  try {
    // 1. Bind mock WeChat owner and wait for initial inbound message ('9001') to populate context_token
    const authHeaders = { Authorization: 'Bearer ' + TOKEN, 'Content-Type': 'application/json' };
    const agentHeaders = { Authorization: 'Bearer ' + AGENT_TOK, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' };
    assert.equal((await mf.dispatchFetch(ORIGIN + '/api/login/start', { method: 'POST', headers: authHeaders })).status, 200);
    assert.equal((await mf.dispatchFetch(ORIGIN + '/api/login/status', { method: 'POST', headers: authHeaders })).status, 200);
    for (let i = 0; i < 20; i++) {
      const r = await mf.dispatchFetch(ORIGIN + '/mcp', {
        method: 'POST',
        headers: agentHeaders,
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'wechat_receive', arguments: { waitSeconds: 0 } } }),
      });
      const body = (await r.json()) as { result?: { content?: Array<{ text?: string }> } };
      if ((body.result?.content?.[0]?.text ?? '').includes('9001')) break;
      await new Promise((res) => setTimeout(res, 100));
    }

    // 2. Connect a ready local agy WS worker so default route prefers 'agy' and synthetic prompts dispatch to it
    const wsRes = await mf.dispatchFetch(
      `${ORIGIN}/ws/agent?workerId=mac-a-agy&runtime=agy&priority=100&label=MacBook-Pro&ready=1&defaultModel=gemini-4-neon-high&defaultWorkspace=workspace`,
      { headers: { Authorization: 'Bearer ' + AGENT_TOK, Upgrade: 'websocket' } },
    );
    assert.equal(wsRes.status, 101);
    const ws = wsRes.webSocket!;
    ws.accept();
    const wsReceived: Array<Record<string, unknown>> = [];
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data)) as Record<string, unknown>;
      wsReceived.push(msg);
      if (msg.type === 'dispatch' && typeof msg.deliveryId === 'string') {
        ws.send(JSON.stringify({ type: 'ack', deliveryId: msg.deliveryId }));
      }
    });

    // 3. Gateway-unified long reply auto-wrapping (e.g. cloud Grok Bot calling wechat_reply with >200 chars)
    const longMarkdown = [
      '## 腾讯控股深度分析',
      '',
      '当前估值处于历史偏低区间，现金流稳健，广告与游戏双轮驱动。',
      '',
      '| 指标 | 数值 | 评价 |',
      '| --- | ---: | --- |',
      '| PE(TTM) | 18.2 | 偏低 |',
      '| 自由现金流 | 2100亿 | 强劲 |',
      '',
      '建议：继续持有核心仓位，回撤至支撑位分批加仓。' + '补充说明：保持长期视角，关注视频号商业化增速与海外游戏流水表现。'.repeat(4),
    ].join('\n');

    const reply1 = await mf.dispatchFetch(ORIGIN + '/mcp', {
      method: 'POST',
      headers: agentHeaders,
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'wechat_reply', arguments: { messageId: '9001', text: longMarkdown } } }),
    });
    assert.equal(reply1.status, 200);
    const wrappedMsg = sentTexts.find((t) => t.includes('/r/'));
    assert.ok(wrappedMsg, 'long reply (>200 chars) must be auto-wrapped with /r/<token> link');
    assert.ok(wrappedMsg!.length < longMarkdown.length, 'WeChat summary must be much shorter than full markdown');

    // Duplicate retry of the exact same long reply must be suppressed
    const sentCountBeforeDup = sentTexts.length;
    const replyDup = await mf.dispatchFetch(ORIGIN + '/mcp', {
      method: 'POST',
      headers: agentHeaders,
      body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'wechat_reply', arguments: { messageId: '9001', text: longMarkdown } } }),
    });
    assert.equal(replyDup.status, 200);
    assert.equal(sentTexts.length, sentCountBeforeDup, 'duplicate long reply must be suppressed');

    // Context store must preserve the FULL original markdown (not just the truncated summary)
    const ctxRes = await mf.dispatchFetch(ORIGIN + '/mcp', {
      method: 'POST',
      headers: agentHeaders,
      body: JSON.stringify({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'ctx_get', arguments: { limit: 10 } } }),
    });
    const ctxText = await ctxRes.text();
    assert.match(ctxText, /视频号商业化增速/, 'full original reply must be persisted in context_entries');

    // 4. Reader quick action callback (POST /api/r/:token/action) dispatches to online agy worker
    const tokenMatch = /\/r\/([A-Za-z0-9_-]{32,64})/.exec(wrappedMsg!);
    assert.ok(tokenMatch);
    const readerToken = tokenMatch![1]!;

    // Foreign Origin rejected with 403
    const badOrigin = await mf.dispatchFetch(`${ORIGIN}/api/r/${readerToken}/action`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
      body: JSON.stringify({ action: 'save_inote' }),
    });
    assert.equal(badOrigin.status, 403);

    const actionRes = await mf.dispatchFetch(`${ORIGIN}/api/r/${readerToken}/action`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
      body: JSON.stringify({ action: 'save_inote' }),
    });
    assert.equal(actionRes.status, 200);
    const actionJson = (await actionRes.json()) as { ok: boolean; target: string };
    assert.equal(actionJson.ok, true);
    assert.equal(actionJson.target, 'agy');
    assert.ok(wsReceived.some((m) => m.type === 'dispatch' && JSON.stringify(m).includes('iNote')));

    // 5. Colored git diff approval flow (wechat_request_approval -> GET /a/:token -> POST /api/a/:token/decide)
    const apprCreateRes = await mf.dispatchFetch(ORIGIN + '/mcp', {
      method: 'POST',
      headers: agentHeaders,
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 5,
        method: 'tools/call',
        params: {
          name: 'wechat_request_approval',
          arguments: {
            title: '部署新版本 Worker',
            summary: '修改路由策略并更新默认路由',
            diff: 'diff --git a/src/account.ts b/src/account.ts\n-const x = 1;\n+const x = 2;',
            command: 'npx wrangler deploy',
            auto_resume: true,
          },
        },
      }),
    });
    assert.equal(apprCreateRes.status, 200);
    const apprPayload = (await apprCreateRes.json()) as { result: { content: Array<{ text: string }> } };
    const apprCreated = JSON.parse(apprPayload.result.content[0]!.text) as { token: string; url: string; status: string };
    assert.equal(apprCreated.status, 'pending');

    // GET /a/:token renders colored diff HTML with valid inline JS
    const apprPage = await mf.dispatchFetch(`${ORIGIN}/a/${apprCreated.token}`);
    assert.equal(apprPage.status, 200);
    const apprHtml = await apprPage.text();
    assert.match(apprHtml, /部署新版本 Worker/);
    assert.match(apprHtml, /class="d-line d-add"/);
    assert.match(apprHtml, /class="d-line d-del"/);
    assert.match(apprHtml, /npx wrangler deploy/);
    assertValidInlineScripts(apprHtml, 'approval page');

    // Approve via POST /api/a/:token/decide -> broadcasts approval_decision & dispatches auto-resume
    const decideRes = await mf.dispatchFetch(`${ORIGIN}/api/a/${apprCreated.token}/decide`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
      body: JSON.stringify({ decision: 'approve', note: 'LGTM' }),
    });
    assert.equal(decideRes.status, 200);
    const decideJson = (await decideRes.json()) as { ok: boolean; status: string };
    assert.equal(decideJson.status, 'approved');
    assert.ok(wsReceived.some((m) => m.type === 'approval_decision' && m.token === apprCreated.token && m.decision === 'approved'));
    assert.ok(wsReceived.some((m) => m.type === 'dispatch' && JSON.stringify(m).includes('审批已通过：部署新版本 Worker')));

    // Replay decision rejected with 400
    const replayRes = await mf.dispatchFetch(`${ORIGIN}/api/a/${apprCreated.token}/decide`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
      body: JSON.stringify({ decision: 'reject' }),
    });
    assert.equal(replayRes.status, 400);

    // 6. Mobile Web Console (/console + unlock + state + actions)
    const consoleAnon = await mf.dispatchFetch(`${ORIGIN}/console`);
    assert.equal(consoleAnon.status, 200);
    const consoleHtml = await consoleAnon.text();
    assertValidInlineScripts(consoleHtml, 'console page');
    assert.match(consoleHtml, /Agent 控制台/);

    // Unauthenticated state rejected
    const unauthState = await mf.dispatchFetch(`${ORIGIN}/api/console/state`);
    assert.equal(unauthState.status, 401);

    // Unlock via AGENT_TOKEN mints HttpOnly cookie
    const unlockRes = await mf.dispatchFetch(`${ORIGIN}/api/console/unlock`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
      body: JSON.stringify({ key: AGENT_TOK }),
    });
    assert.equal(unlockRes.status, 200);
    const setCookie = unlockRes.headers.get('Set-Cookie') ?? '';
    assert.match(setCookie, /wx_console=/);
    assert.match(setCookie, /HttpOnly/);
    assert.match(setCookie, /Secure/);
    const cookiePair = setCookie.split(';')[0]!;

    // Authenticated state shows defaultTargetName='agy' because ready Mac worker is online!
    const stateRes = await mf.dispatchFetch(`${ORIGIN}/api/console/state`, {
      headers: { Cookie: cookiePair },
    });
    assert.equal(stateRes.status, 200);
    const state = (await stateRes.json()) as { defaultTargetName: string; workers: unknown[]; routes: Array<{ id: string }>; sessions: Array<{ id: string; name: string }> };
    assert.equal(state.defaultTargetName, 'agy');
    assert.equal(state.workers.length, 1);
    assert.ok(state.routes.some((r) => r.id === 'agy'));

    // Console actions: set model, create new session (inheriting settings), dispatch
    const modelAct = await mf.dispatchFetch(`${ORIGIN}/api/console/action`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookiePair, Origin: ORIGIN },
      body: JSON.stringify({ action: 'model', model: 'claude-opus-5-5-high' }),
    });
    assert.equal(modelAct.status, 200);

    const newSessAct = await mf.dispatchFetch(`${ORIGIN}/api/console/action`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookiePair, Origin: ORIGIN },
      body: JSON.stringify({ action: 'new', name: '控制台新会话' }),
    });
    assert.equal(newSessAct.status, 200);
    const newSessJson = (await newSessAct.json()) as { state: { activeSession: { name: string; model: string } } };
    assert.equal(newSessJson.state.activeSession.name, '控制台新会话');
    assert.equal(newSessJson.state.activeSession.model, 'claude-opus-5-5-high');

    const dispatchAct = await mf.dispatchFetch(`${ORIGIN}/api/console/action`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookiePair, Origin: ORIGIN },
      body: JSON.stringify({ action: 'dispatch', text: '帮我检查今天的 git 状态' }),
    });
    assert.equal(dispatchAct.status, 200);
    assert.ok(wsReceived.some((m) => m.type === 'dispatch' && JSON.stringify(m).includes('帮我检查今天的 git 状态')));

    ws.close();
  } finally {
    await mf.dispose();
  }
});
