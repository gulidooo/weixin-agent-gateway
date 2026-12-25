import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { renderMarkdownToHtml } from '../src/markdown-render';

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

    // Nonexistent token returns 404
    const missing = await mf.dispatchFetch(`${ORIGIN}/r/${'a'.repeat(43)}`);
    assert.equal(missing.status, 404);
  } finally {
    await mf.dispose();
  }
});
