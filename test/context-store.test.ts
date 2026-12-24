import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { build } from 'esbuild';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { ContextStore } from '../src/context-store';
import { SessionStore, type SqlExecutor } from '../src/session-store';

function createMemorySql(): { db: DatabaseSync; sql: SqlExecutor } {
  const db = new DatabaseSync(':memory:');
  const sql: SqlExecutor = {
    exec<T extends Record<string, SqlStorageValue> = Record<string, SqlStorageValue>>(
      query: string,
      ...bindings: unknown[]
    ) {
      const stmt = db.prepare(query);
      if (/^\s*SELECT\b/i.test(query) || /\bRETURNING\b/i.test(query)) {
        return { toArray: () => stmt.all(...(bindings as any[])) as unknown as T[] };
      }
      stmt.run(...(bindings as any[]));
      return { toArray: () => [] as T[] };
    },
  };
  return { db, sql };
}

test('ContextStore: append, deduplication, Chinese FTS5/substring search (2-char & 3+ char), cross-session archived search, and compact', () => {
  const { sql } = createMemorySql();
  const sessions = new SessionStore(sql);
  const ctx = new ContextStore(sql);
  ctx.init();

  // Seed default session with Chinese investment discussion
  const a1 = ctx.append({ role: 'user', content: '帮我看看东方财富对账单里的五粮液持仓', messageId: 'm1', now: 1000 });
  assert.equal(a1.deduplicated, false);
  const dup = ctx.append({ role: 'user', content: '帮我看看东方财富对账单里的五粮液持仓', messageId: 'm1', now: 1001 });
  assert.equal(dup.deduplicated, true);
  assert.equal(dup.id, a1.id);

  ctx.append({ role: 'assistant', content: '你持有五粮液 2000 股，可分批换仓腾讯控股 200 股。', now: 1100 });
  ctx.append({ role: 'user', content: '腾讯持仓成本大概是多少？', messageId: 'm2', now: 1200 });
  ctx.append({ role: 'assistant', content: '腾讯控股成本约 301.13 元人民币/股，对账单已核对。', now: 1300 });

  // Archive default session and open a new session
  const { current: newSess } = sessions.createNewSession('日常闲聊', '', 2000);
  ctx.append({ role: 'user', content: '今天上海天气怎么样', messageId: 'm3', now: 2100 });

  // Cross-session Chinese search: 3+ char CJK ('五粮液', '对账单', '腾讯持仓')
  const rWly = ctx.search({ query: '五粮液' });
  assert.equal(rWly.matches.length, 2);
  assert.equal(rWly.matches[0]!.session_id, 'default');
  assert.equal(rWly.matches[0]!.session_name, 'default');

  const rDzd = ctx.search({ query: '对账单' });
  assert.equal(rDzd.matches.length, 2);

  const rTxcc = ctx.search({ query: '腾讯持仓' });
  assert.equal(rTxcc.matches.length, 1);

  // Short 2-char CJK query ('腾讯') must also match reliably
  const rTx = ctx.search({ query: '腾讯' });
  assert.equal(rTx.matches.length, 3);

  // Session-scoped search
  const scoped = ctx.search({ query: '五粮液', sessionId: newSess.id });
  assert.equal(scoped.matches.length, 0);

  // Compact default session keeping only 2 most recent entries
  const comp = ctx.compact({
    sessionId: 'default',
    summary: '东方财富持有五粮液 2000 股与腾讯控股 200 股（成本 301.13 元）。',
    keepRecent: 2,
    now: 3000,
  });
  assert.equal(comp.compacted_now, 2);
  assert.equal(comp.remaining_uncompacted, 2);

  // ctx_get returns summary + 2 non-compacted entries
  const got = ctx.get({ sessionId: 'default' });
  assert.match(got.session.summary, /五粮液 2000 股/);
  assert.equal(got.entries.length, 2);
  assert.equal(got.totalEntries, 4);
  assert.equal(got.compactedCount, 2);

  // Compacted entries remain searchable via ctx_search!
  const stillFound = ctx.search({ query: '五粮液' });
  assert.equal(stillFound.matches.length, 2);
  assert.ok(stillFound.matches.every((m) => m.compacted === true));
});

test('ContextStore: migration-safe ALTER TABLE on pre-existing sessions table without summary column', () => {
  const { db, sql } = createMemorySql();
  // Simulate legacy sessions table missing summary column
  db.exec(
    "CREATE TABLE sessions (id TEXT PRIMARY KEY, name TEXT NOT NULL, status TEXT NOT NULL, target TEXT NOT NULL DEFAULT '', message_count INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, archived_at INTEGER)",
  );
  db.exec(
    "INSERT INTO sessions VALUES ('default', 'default', 'active', '', 5, 1000, 1000, NULL)",
  );

  const ctx = new ContextStore(sql);
  ctx.init();

  const got = ctx.get({ sessionId: 'default' });
  assert.equal(got.session.id, 'default');
  assert.equal(got.session.messageCount, 5);
  assert.equal(got.session.summary, '');
});

test('Durable Object SQLite integration: auto-capture inbound/reply/push + real DO FTS5 Chinese search & compact', { timeout: 20000 }, async () => {
  const bundle = await build({
    entryPoints: ['test/fixtures/worker.ts'],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'browser',
    external: ['cloudflare:workers', 'node:crypto', 'node:buffer'],
  }).then((r) => r.outputFiles[0]!.text);

  let pending: unknown[] = [];
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: bundle,
      compatibilityDate: '2026-10-30',
      compatibilityFlags: ['nodejs_compat'],
      durableObjects: { ACCOUNTS: { className: 'TestAccount', useSQLite: true } },
      outboundService: async (request) => {
        const path = new URL(request.url).pathname;
        if (path.endsWith('/getupdates')) {
          const msgs = pending;
          pending = [];
          return Response.json({ msgs, get_updates_buf: 'next' });
        }
        if (path.endsWith('/sendmessage')) {
          return Response.json({ ret: 0, message_id: 'sent-ok' });
        }
        throw new Error('Unexpected outbound: ' + path);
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
  const mk = (id: string, text: string) => ({
    message_id: id,
    from_user_id: 'owner',
    message_type: 1,
    context_token: 'ctx-' + id,
    item_list: [{ type: 1, text_item: { text } }],
  });

  try {
    await call('/seed');

    // 1. Owner sends Chinese message -> auto-captured as user
    pending = [mk('m-1', '帮我查一下五粮液和腾讯持仓')];
    await call('/poll');

    // 2. Assistant replies via wechat_reply -> auto-captured as assistant
    assert.equal((await call('/reply', { id: 'm-1', text: '五粮液持仓 2000 股，腾讯 200 股。' })).data.status, 'sent');

    // 3. Proactive push -> auto-captured as assistant
    assert.equal((await call('/push', { id: 'push-1', text: '收盘提醒：对账单已更新。' })).data.status, 'sent');

    // Verify ctx_get on active default session
    const got1 = (await call('/ctx-get', {})).data;
    assert.equal(got1.session.id, 'default');
    assert.equal(got1.entries.length, 3);
    assert.equal(got1.entries[0].role, 'user');
    assert.equal(got1.entries[1].role, 'assistant');
    assert.equal(got1.entries[2].role, 'assistant');

    // 4. Switch to a brand new session via Zero-LLM command /new
    pending = [mk('cmd-1', '/new 研报阅读')];
    await call('/poll');

    // 5. Append explicitly via ctx_append on new session
    const app = (await call('/ctx-append', { role: 'user', content: '精读这篇 Agent 架构论文' })).data;
    assert.equal(app.deduplicated, false);

    // 6. Cross-session Chinese search in real DO SQLite finds archived default session entries!
    const sWly = (await call('/ctx-search', { query: '五粮液' })).data;
    assert.equal(sWly.matches.length, 2);
    assert.equal(sWly.matches[0].session_id, 'default');

    const sTx = (await call('/ctx-search', { query: '腾讯' })).data;
    assert.equal(sTx.matches.length, 2);

    const sDzd = (await call('/ctx-search', { query: '对账单' })).data;
    assert.equal(sDzd.matches.length, 1);

    // 7. Compact archived default session and verify summary persists while search still matches
    const comp = (await call('/ctx-compact', { session_id: 'default', summary: '五粮液 2000 股、腾讯 200 股', keep_recent: 1 })).data;
    assert.equal(comp.compacted_now, 2);
    assert.equal(comp.remaining_uncompacted, 1);

    const afterComp = (await call('/ctx-get', { session_id: 'default' })).data;
    assert.equal(afterComp.session.summary, '五粮液 2000 股、腾讯 200 股');
    assert.equal(afterComp.entries.length, 1);

    const searchAfterComp = (await call('/ctx-search', { query: '五粮液' })).data;
    assert.equal(searchAfterComp.matches.length, 2);
  } finally {
    await mf.dispose();
  }
});
