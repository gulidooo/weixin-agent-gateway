import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { SessionStore, type SqlExecutor } from '../src/session-store';
import { executeGatewayCommand, parseGatewayCommand } from '../src/command-router';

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

test('parseGatewayCommand matches slash commands and Chinese aliases', () => {
  assert.deepEqual(parseGatewayCommand('/new', false), { type: 'new' });
  assert.deepEqual(parseGatewayCommand('/NEW 投资复盘', false), { type: 'new', name: '投资复盘' });
  assert.deepEqual(parseGatewayCommand('新对话', false), { type: 'new' });
  assert.deepEqual(parseGatewayCommand('新会话 研报', false), { type: 'new', name: '研报' });
  assert.deepEqual(parseGatewayCommand('开启新对话', false), { type: 'new' });

  assert.deepEqual(parseGatewayCommand('/list', false), { type: 'list' });
  assert.deepEqual(parseGatewayCommand('会话列表', false), { type: 'list' });
  assert.deepEqual(parseGatewayCommand('查看会话', false), { type: 'list' });

  assert.deepEqual(parseGatewayCommand('/use default', false), { type: 'use', target: 'default' });
  assert.deepEqual(parseGatewayCommand('/switch inv', false), { type: 'use', target: 'inv' });
  assert.deepEqual(parseGatewayCommand('切换 投资复盘', false), { type: 'use', target: '投资复盘' });

  assert.deepEqual(parseGatewayCommand('/route', false), { type: 'route' });
  assert.deepEqual(parseGatewayCommand('/route agy', false), { type: 'route', target: 'agy' });
  assert.deepEqual(parseGatewayCommand('/adapter orca', false), { type: 'route', target: 'orca' });
  assert.deepEqual(parseGatewayCommand('路由 grok', false), { type: 'route', target: 'grok' });

  assert.deepEqual(parseGatewayCommand('/help', false), { type: 'help' });
  assert.deepEqual(parseGatewayCommand('/commands', false), { type: 'help' });
  assert.deepEqual(parseGatewayCommand('帮助', false), { type: 'help' });
});

test('parseGatewayCommand passes through normal messages and any message with attachments', () => {
  assert.equal(parseGatewayCommand('帮我看看五粮液持仓', false), null);
  assert.equal(parseGatewayCommand('   ', false), null);
  assert.equal(parseGatewayCommand('/new', true), null);
  assert.equal(parseGatewayCommand('/help', true), null);
  assert.equal(parseGatewayCommand('新对话', true), null);
});

test('executeGatewayCommand executes full session lifecycle and /route binding', () => {
  const store = new SessionStore(createMemorySql());
  store.init();
  const baseCtx = {
    store,
    availableTargets: ['grok', 'agy', 'orca'],
    defaultTargetName: 'grok',
  };

  // /help
  const helpOut = executeGatewayCommand({ type: 'help' }, { ...baseCtx, now: 1000 });
  assert.match(helpOut, /\/new/);
  assert.match(helpOut, /\/route/);

  // /new 投资复盘
  const newOut = executeGatewayCommand({ type: 'new', name: '投资复盘' }, { ...baseCtx, now: 2000 });
  assert.match(newOut, /已开启新会话：投资复盘/);
  assert.match(newOut, /原会话「default」已归档/);

  // /route agy
  const routeOut = executeGatewayCommand({ type: 'route', target: 'agy' }, { ...baseCtx, now: 3000 });
  assert.match(routeOut, /绑定到路由：agy/);
  assert.equal(store.getActiveSession(3100).target, 'agy');

  // /route with unknown target
  const badRoute = executeGatewayCommand({ type: 'route', target: 'unknown' }, { ...baseCtx, now: 3200 });
  assert.match(badRoute, /未配置目标/);

  // /route (show status)
  const showRoute = executeGatewayCommand({ type: 'route' }, { ...baseCtx, now: 3300 });
  assert.match(showRoute, /路由：agy/);
  assert.match(showRoute, /grok、agy、orca/);

  // /list
  const listOut = executeGatewayCommand({ type: 'list' }, { ...baseCtx, now: 3400 });
  assert.match(listOut, /\[当前\] 投资复盘/);
  assert.match(listOut, /\[归档\] default/);

  // /use default
  const useOut = executeGatewayCommand({ type: 'use', target: 'default' }, { ...baseCtx, now: 4000 });
  assert.match(useOut, /已切换至会话：default/);
  assert.equal(store.getActiveSession(4100).id, 'default');

  // /route default resets binding
  store.setSessionTarget('default', 'orca', 4200);
  const resetOut = executeGatewayCommand({ type: 'route', target: 'default' }, { ...baseCtx, now: 4300 });
  assert.match(resetOut, /恢复为默认路由：grok/);
  assert.equal(store.getActiveSession(4400).target, '');
});
