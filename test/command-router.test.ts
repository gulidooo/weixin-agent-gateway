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
  assert.equal(parseGatewayCommand('help', false), null);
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

test('numbered quick-select: bare route/use commands, /list -> use 2, and /route -> route 1/4', () => {
  // Bare shortcuts only match <cmd> <number> (e.g. "use 2", "route 3"); bare words like "route"/"nodes"/"help"/"stop" pass through!
  assert.deepEqual(parseGatewayCommand('use 2', false), { type: 'use', target: '2' });
  assert.equal(parseGatewayCommand('route', false), null);
  assert.deepEqual(parseGatewayCommand('route 3', false), { type: 'route', target: '3' });
  assert.equal(parseGatewayCommand('nodes', false), null);
  assert.deepEqual(parseGatewayCommand('/nodes', false), { type: 'nodes' });
  assert.equal(parseGatewayCommand('use python to parse this file', false), null);
  assert.equal(parseGatewayCommand('route this request to nginx', false), null);

  const store = new SessionStore(createMemorySql());
  store.init();
  store.createNewSession('投资复盘', '', 2000);
  store.createNewSession('研发调试', '', 3000);

  const ctx = {
    store,
    availableTargets: ['grok', 'agy', 'orca', 'daniels-macbook-pro-14-agy', 'daniels-macbook-pro-14-m5-agy'],
    defaultTargetName: 'grok',
    onlineWorkers: [
      { workerId: 'daniels-macbook-pro-14-agy', runtime: 'agy', priority: 100, label: 'MacBook-Pro', lastSeenAgoMs: 1000 },
      { workerId: 'daniels-macbook-pro-14-m5-agy', runtime: 'agy', priority: 50, label: 'MacBook-Pro-M5', lastSeenAgoMs: 8000 },
    ],
    offlineFallbackTarget: 'grok',
  };

  // /list displays 1-based numbering: 1=研发调试(active), 2=投资复盘, 3=default
  const listOut = executeGatewayCommand({ type: 'list' }, { ...ctx, now: 4000 });
  assert.match(listOut, /1\. \[当前\] 研发调试/);
  assert.match(listOut, /2\. \[归档\] 投资复盘/);
  assert.match(listOut, /3\. \[归档\] default/);

  // use 2 -> switches directly to 投资复盘
  const use2 = executeGatewayCommand({ type: 'use', target: '2' }, { ...ctx, now: 4100 });
  assert.match(use2, /已切换至会话：投资复盘/);
  assert.equal(store.getActiveSession(4200).name, '投资复盘');

  // out-of-range index returns clear hint
  const use99 = executeGatewayCommand({ type: 'use', target: '99' }, { ...ctx, now: 4250 });
  assert.match(use99, /序号 99 超出范围/);

  // route / nodes display identical 1..5 numbered list
  const routeList = executeGatewayCommand({ type: 'route' }, { ...ctx, now: 4300 });
  assert.match(routeList, /1\. grok/);
  assert.match(routeList, /2\. agy/);
  assert.match(routeList, /5\. MacBook-Pro-M5 \(daniels-macbook-pro-14-m5-agy\)/);

  // route 5 -> binds directly to M5 Mac without typing the long workerId!
  const route5 = executeGatewayCommand({ type: 'route', target: '5' }, { ...ctx, now: 4400 });
  assert.match(route5, /绑定到路由：\[5\] daniels-macbook-pro-14-m5-agy/);
  assert.equal(store.getActiveSession(4500).target, 'daniels-macbook-pro-14-m5-agy');

  // route 1 -> switches back to grok
  const route1 = executeGatewayCommand({ type: 'route', target: '1' }, { ...ctx, now: 4600 });
  assert.match(route1, /绑定到路由：\[1\] grok/);
  assert.equal(store.getActiveSession(4700).target, 'grok');

  // out-of-range route index
  const route99 = executeGatewayCommand({ type: 'route', target: '99' }, { ...ctx, now: 4800 });
  assert.match(route99, /序号 99 超出范围/);

  // model selector: /model / model 7 / /model default (bare "model" passes through)
  assert.equal(parseGatewayCommand('model', false), null);
  assert.deepEqual(parseGatewayCommand('/model', false), { type: 'model' });
  assert.deepEqual(parseGatewayCommand('model 7', false), { type: 'model', model: '7' });
  assert.deepEqual(parseGatewayCommand('/model default', false), { type: 'model', model: 'default' });
  assert.deepEqual(parseGatewayCommand('模型 1', false), { type: 'model', model: '1' });
  assert.equal(parseGatewayCommand('model this system carefully', false), null);

  const modelList = executeGatewayCommand({ type: 'model' }, { ...ctx, now: 4900 });
  assert.match(modelList, /1\. Gemini Neon \(High\)/);
  assert.match(modelList, /7\. Claude Opus 5\.5 \(High\)/);

  const model7 = executeGatewayCommand({ type: 'model', model: '7' }, { ...ctx, now: 5000 });
  assert.match(model7, /\[7\] Claude Opus 5\.5 \(High\)/);
  assert.equal(store.getActiveSession(5100).model, 'claude-opus-5-5-high');

  const modelReset = executeGatewayCommand({ type: 'model', model: 'default' }, { ...ctx, now: 5200 });
  assert.match(modelReset, /恢复为默认模型/);
  assert.equal(store.getActiveSession(5300).model, '');

  // Grok compatibility: when on grok route, model warns user clearly
  store.setSessionTarget(store.getActiveSession(5350).id, 'grok', 5350);
  const grokModelView = executeGatewayCommand({ type: 'model' }, { ...ctx, now: 5400 });
  assert.match(grokModelView, /当前路由为 grok（云端），不支持切换模型/);
  const grokModelSet = executeGatewayCommand({ type: 'model', model: '1' }, { ...ctx, now: 5450 });
  assert.match(grokModelSet, /当前路由为 grok（不支持改模型）/);

  // /stop / /cancel command (bare "stop" passes through)
  assert.equal(parseGatewayCommand('stop', false), null);
  assert.deepEqual(parseGatewayCommand('/stop', false), { type: 'cancel' });
  assert.deepEqual(parseGatewayCommand('/cancel', false), { type: 'cancel' });
  assert.deepEqual(parseGatewayCommand('停止', false), { type: 'cancel' });
  const cancelled: string[] = [];
  const cancelOut = executeGatewayCommand(
    { type: 'cancel' },
    {
      ...ctx,
      onCancel: (sid) => {
        cancelled.push(sid);
        return ['daniels-macbook-pro-14-agy'];
      },
      now: 5500,
    },
  );
  assert.equal(cancelled.length, 1);
  assert.match(cancelOut, /已向本地节点.*发送中断信号/);

  // Two-mode workspace selector + model Top 8 vs model all (bare "ws" passes through)
  assert.equal(parseGatewayCommand('ws', false), null);
  assert.deepEqual(parseGatewayCommand('/ws', false), { type: 'workspace' });
  assert.deepEqual(parseGatewayCommand('ws 2', false), { type: 'workspace', workspace: '2' });
  assert.deepEqual(parseGatewayCommand('工作区 default', false), { type: 'workspace', workspace: 'default' });
  assert.equal(parseGatewayCommand('ws is running on port 8080', false), null);

  const wsCtx = {
    ...ctx,
    availableWorkspaces: [
      { name: 'workspace', label: '默认总工作区' },
      { name: 'weixin-agent-gateway', label: 'weixin-agent-gateway' },
    ],
    availableModels: [
      { id: 'gemini-4-neon-high', label: 'Gemini Neon (High)' },
      { id: 'gemini-4-neon-low', label: 'Gemini Neon (Low)' },
      { id: 'claude-opus-5-5-high', label: 'Claude Opus 5.5 (High)' },
      { id: 'extra-m1', label: 'Extra 1' },
      { id: 'extra-m2', label: 'Extra 2' },
      { id: 'extra-m3', label: 'Extra 3' },
      { id: 'extra-m4', label: 'Extra 4' },
      { id: 'extra-m5', label: 'Extra 5' },
      { id: 'extra-m6', label: 'Extra 6' },
      { id: 'extra-m7', label: 'Extra 7' },
    ],
  };

  // On grok route, ws warns clearly
  const grokWs = executeGatewayCommand({ type: 'workspace' }, { ...wsCtx, now: 5600 });
  assert.match(grokWs, /当前路由为 grok（云端），不支持切换本地工作区/);

  // Switch to Mac A -> ws 2 binds workspace cleanly
  store.setSessionTarget(store.getActiveSession(5650).id, 'daniels-macbook-pro-14-agy', 5650);
  const wsBind = executeGatewayCommand({ type: 'workspace', workspace: '2' }, { ...wsCtx, now: 5700 });
  assert.match(wsBind, /工作区切换为：\[2\] weixin-agent-gateway/);
  assert.equal(store.getActiveSession(5750).workspace, 'weixin-agent-gateway');

  // model shows Top 8 + hint for /model all; /model all shows all 10
  const modelTop = executeGatewayCommand({ type: 'model' }, { ...wsCtx, now: 5800 });
  assert.match(modelTop, /常用模型 Top 8/);
  assert.match(modelTop, /发送「\/model all」查看全部 10 个模型/);
  const modelAll = executeGatewayCommand({ type: 'model', model: 'all' }, { ...wsCtx, now: 5850 });
  assert.match(modelAll, /全部可用模型（共 10 个/);
  assert.match(modelAll, /10\. Extra 7/);
});

test('/rename command supports active and indexed sessions, and /list omits 默认(grok)', () => {
  assert.deepEqual(parseGatewayCommand('/rename 微信网关优化', false), { type: 'rename', name: '微信网关优化' });
  assert.deepEqual(parseGatewayCommand('/rename 2 历史会话归档', false), { type: 'rename', index: 2, name: '历史会话归档' });
  assert.deepEqual(parseGatewayCommand('/rename 2026 Q1 复盘', false), { type: 'rename', name: '2026 Q1 复盘' });
  assert.deepEqual(parseGatewayCommand('改名 股票研究', false), { type: 'rename', name: '股票研究' });
  assert.deepEqual(parseGatewayCommand('/rename', false), { type: 'rename', name: '' });
  assert.equal(parseGatewayCommand('rename this variable', false), null);

  const store = new SessionStore(createMemorySql());
  store.init();
  store.createNewSession(undefined, '', 2000); // auto session-19700101-0000

  const ctx = {
    store,
    availableTargets: ['grok', 'daniels-macbook-pro-14-agy'],
    defaultTargetName: 'grok',
  };

  // /list shows concrete 'grok' without '默认(grok)'
  const listBefore = executeGatewayCommand({ type: 'list' }, { ...ctx, now: 2100 });
  assert.doesNotMatch(listBefore, /默认\(grok\)/);
  assert.match(listBefore, /路由：grok/);

  // Empty /rename returns usage hint
  const usage = executeGatewayCommand({ type: 'rename', name: '' }, { ...ctx, now: 2200 });
  assert.match(usage, /请提供新名称/);

  // Rename active session
  const r1 = executeGatewayCommand({ type: 'rename', name: '微信网关架构' }, { ...ctx, now: 2300 });
  assert.match(r1, /重命名为「微信网关架构」/);
  assert.equal(store.getActiveSession(2400).name, '微信网关架构');

  // Rename session #2 ('default') by index without switching active session
  const r2 = executeGatewayCommand({ type: 'rename', index: 2, name: '主会话' }, { ...ctx, now: 2500 });
  assert.match(r2, /「default」重命名为「主会话」/);
  assert.equal(store.getActiveSession(2600).name, '微信网关架构');
  assert.equal(store.listSessions(10).find((s) => s.id === 'default')?.name, '主会话');

  // Out-of-range index
  const r99 = executeGatewayCommand({ type: 'rename', index: 99, name: '不存在' }, { ...ctx, now: 2700 });
  assert.match(r99, /序号 99 超出范围/);

  // /help documents /rename
  const helpOut = executeGatewayCommand({ type: 'help' }, { ...ctx, now: 2800 });
  assert.match(helpOut, /\/rename \[序号\] <新名>/);
});

test('/route runtime pool displays ready failover priority and rejects unconfigured targets', () => {
  const store = new SessionStore(createMemorySql());
  store.init();
  const ctx = {
    store,
    availableTargets: ['grok', 'agy', 'mac-a-agy', 'mac-b-agy'],
    defaultTargetName: 'grok',
    onlineWorkers: [
      { workerId: 'mac-a-agy', runtime: 'agy', priority: 100, label: 'Mac-A', lastSeenAgoMs: 1000, ready: false, readyReason: '未登录 agy' },
      { workerId: 'mac-b-agy', runtime: 'agy', priority: 50, label: 'Mac-B', lastSeenAgoMs: 2000, ready: true },
    ],
  };

  const routeList = executeGatewayCommand({ type: 'route' }, { ...ctx, now: 1000 });
  assert.match(routeList, /2\. agy（本地自动热备 · 2台在线\/1台就绪，优先 Mac-B）/);

  const badOrca = executeGatewayCommand({ type: 'route', target: 'orca' }, { ...ctx, now: 1100 });
  assert.match(badOrca, /未配置目标「orca」/);

  const bindAgy = executeGatewayCommand({ type: 'route', target: '2' }, { ...ctx, now: 1200 });
  assert.match(bindAgy, /绑定到路由：\[2\] agy/);
});

test('/ps command shows live task progress and idle state, while bare ps passes through', () => {
  assert.deepEqual(parseGatewayCommand('/ps', false), { type: 'progress' });
  assert.deepEqual(parseGatewayCommand('/progress', false), { type: 'progress' });
  assert.deepEqual(parseGatewayCommand('进度', false), { type: 'progress' });
  assert.equal(parseGatewayCommand('ps aux', false), null);
  assert.equal(parseGatewayCommand('ps', false), null);

  const store = new SessionStore(createMemorySql());
  store.init();
  const baseCtx = {
    store,
    availableTargets: ['grok', 'agy'],
    defaultTargetName: 'grok',
  };

  const idleOut = executeGatewayCommand({ type: 'progress' }, { ...baseCtx, activeTask: null, now: 5000 });
  assert.match(idleOut, /暂无正在运行的本地任务/);

  const activeOut = executeGatewayCommand(
    { type: 'progress' },
    {
      ...baseCtx,
      activeTask: {
        workerLabel: 'Daniels-MacBook-Pro-14',
        workspace: 'workspace',
        model: 'gemini-4-neon-high',
        currentStep: '联网搜索资料与行情',
        stepCount: 3,
        completedSteps: ['搜索跨端历史记忆', '读取本地文件'],
        startedAt: 1000,
      },
      now: 29_000,
    },
  );
  assert.match(activeOut, /处理中（已用时 28秒）/);
  assert.match(activeOut, /当前步骤：联网搜索资料与行情（第 3 步）/);
  assert.match(activeOut, /已完成：搜索跨端历史记忆 → 读取本地文件/);
  assert.match(activeOut, /发送 \/stop 可立即中断/);
});

test('/view command switches display mode (auto/reader/text) while bare view passes through', () => {
  assert.deepEqual(parseGatewayCommand('/view', false), { type: 'view' });
  assert.deepEqual(parseGatewayCommand('/view reader', false), { type: 'view', mode: 'reader' });
  assert.deepEqual(parseGatewayCommand('view 2', false), { type: 'view', mode: '2' });
  assert.deepEqual(parseGatewayCommand('视图 纯文本', false), { type: 'view', mode: '纯文本' });
  assert.equal(parseGatewayCommand('view this file please', false), null);
  assert.equal(parseGatewayCommand('view', false), null);

  const store = new SessionStore(createMemorySql());
  store.init();
  const baseCtx = {
    store,
    availableTargets: ['grok', 'agy'],
    defaultTargetName: 'grok',
  };

  const menu = executeGatewayCommand({ type: 'view' }, { ...baseCtx, now: 1000 });
  assert.match(menu, /显示模式：auto/);
  assert.match(menu, /1\. auto/);
  assert.match(menu, /2\. reader/);
  assert.match(menu, /3\. text/);

  const setReader = executeGatewayCommand({ type: 'view', mode: '2' }, { ...baseCtx, now: 1100 });
  assert.match(setReader, /切换为：reader/);
  assert.equal(store.getActiveSession(1200).viewMode, 'reader');

  const setText = executeGatewayCommand({ type: 'view', mode: 'text' }, { ...baseCtx, now: 1300 });
  assert.match(setText, /切换为：text/);
  assert.equal(store.getActiveSession(1400).viewMode, 'text');

  const setAuto = executeGatewayCommand({ type: 'view', mode: '1' }, { ...baseCtx, now: 1500 });
  assert.match(setAuto, /切换为：auto/);
  assert.equal(store.getActiveSession(1600).viewMode, '');
});

test('/new inherits route/model/workspace/viewMode from previous session, and /console parses & executes', () => {
  assert.deepEqual(parseGatewayCommand('/console', false), { type: 'console' });
  assert.deepEqual(parseGatewayCommand('/console revoke', false), { type: 'console', revoke: true });
  assert.deepEqual(parseGatewayCommand('控制台', false), { type: 'console' });
  assert.deepEqual(parseGatewayCommand('控制台 注销', false), { type: 'console', revoke: true });
  assert.equal(parseGatewayCommand('console.log(1)', false), null);

  const store = new SessionStore(createMemorySql());
  store.init();
  store.getActiveSession(999);
  store.setSessionTarget('default', 'agy', 1000);
  store.setSessionModel('default', 'claude-opus-5-5-high', 1001);
  store.setSessionWorkspace('default', 'iNote', 1002);
  store.setSessionViewMode('default', 'reader', 1003);

  const ctx = {
    store,
    availableTargets: ['grok', 'agy'],
    defaultTargetName: 'agy',
    onConsole: (revoke: boolean) => (revoke ? 'revoked-all' : 'https://bridge.example.test/console?k=abc'),
  };

  // /new inherits target, model, workspace, viewMode
  const createdOut = executeGatewayCommand({ type: 'new', name: '续聊项目' }, { ...ctx, now: 2000 });
  assert.match(createdOut, /已开启新会话：续聊项目/);
  assert.match(createdOut, /当前路由：agy/);
  const active = store.getActiveSession(2100);
  assert.equal(active.name, '续聊项目');
  assert.equal(active.target, 'agy');
  assert.equal(active.model, 'claude-opus-5-5-high');
  assert.equal(active.workspace, 'iNote');
  assert.equal(active.viewMode, 'reader');

  // /console & /console revoke
  assert.equal(executeGatewayCommand({ type: 'console', revoke: false }, { ...ctx, now: 2200 }), 'https://bridge.example.test/console?k=abc');
  assert.equal(executeGatewayCommand({ type: 'console', revoke: true }, { ...ctx, now: 2300 }), 'revoked-all');

  // /help mentions /console
  const helpOut = executeGatewayCommand({ type: 'help' }, { ...ctx, now: 2400 });
  assert.match(helpOut, /\/console/);
});

test('multi-runtime codex & pi: /route resets incompatible model across runtimes and /model supports provider/model IDs', () => {
  const store = new SessionStore(createMemorySql());
  store.init();
  store.getActiveSession(1000);
  store.setSessionTarget('default', 'agy', 1001);
  store.setSessionModel('default', 'gemini-4-neon-high', 1002);

  const workers = [
    { workerId: 'mac-a-agy', runtime: 'agy', priority: 100, label: 'Mac-A', lastSeenAgoMs: 1000, defaultModel: 'gemini-4-neon-high' },
    { workerId: 'mac-a-codex', runtime: 'codex', priority: 100, label: 'Mac-A (codex)', lastSeenAgoMs: 1000, defaultModel: 'gpt-6.3-astra' },
    { workerId: 'mac-a-pi', runtime: 'pi', priority: 100, label: 'Mac-A (pi)', lastSeenAgoMs: 1000, defaultModel: 'deepseek/deepseek-flash' },
  ];

  // Switching from agy -> codex clears incompatible agy model automatically
  executeGatewayCommand(
    { type: 'route', target: 'codex' },
    { store, availableTargets: ['grok', 'agy', 'codex', 'pi'], defaultTargetName: 'agy', onlineWorkers: workers, now: 1100 },
  );
  assert.equal(store.getActiveSession(1110).target, 'codex');
  assert.equal(store.getActiveSession(1110).model, '');

  // Switching to pi and picking a provider/model ID works cleanly
  executeGatewayCommand(
    { type: 'route', target: 'pi' },
    { store, availableTargets: ['grok', 'agy', 'codex', 'pi'], defaultTargetName: 'agy', onlineWorkers: workers, now: 1200 },
  );
  const piModelOut = executeGatewayCommand(
    { type: 'model', model: 'deepseek/deepseek-flash' },
    {
      store,
      availableTargets: ['grok', 'agy', 'codex', 'pi'],
      defaultTargetName: 'agy',
      onlineWorkers: workers,
      availableModels: [{ id: 'deepseek/deepseek-flash', label: 'deepseek-flash (deepseek)' }],
      now: 1300,
    },
  );
  assert.match(piModelOut, /deepseek\/deepseek-flash/);
  assert.equal(store.getActiveSession(1310).model, 'deepseek/deepseek-flash');

  // /effort command: works on codex/pi (supportsEffort: true), rejects cleanly on cloud/agy, and resets on runtime switch
  assert.deepEqual(parseGatewayCommand('/effort', false), { type: 'effort' });
  assert.deepEqual(parseGatewayCommand('/effort high', false), { type: 'effort', effort: 'high' });
  assert.deepEqual(parseGatewayCommand('effort 2', false), { type: 'effort', effort: '2' });
  assert.deepEqual(parseGatewayCommand('思考 xhigh', false), { type: 'effort', effort: 'xhigh' });

  const workersWithCaps = [
    { workerId: 'mac-a-agy', runtime: 'agy', priority: 100, label: 'Mac-A', lastSeenAgoMs: 1000, supportsModel: true, supportsEffort: false, supportsWorkspace: true, defaultModel: 'gemini-4-neon-high' },
    { workerId: 'mac-a-codex', runtime: 'codex', priority: 100, label: 'Mac-A (codex)', lastSeenAgoMs: 1000, supportsModel: true, supportsEffort: true, supportsWorkspace: true, defaultModel: 'gpt-6.3-astra', defaultEffort: 'medium' },
  ];
  const efforts = [
    { id: 'low', label: 'Low · 快速' },
    { id: 'medium', label: 'Medium · 均衡' },
    { id: 'high', label: 'High · 深度' },
  ];
  executeGatewayCommand(
    { type: 'route', target: 'codex' },
    { store, availableTargets: ['grok', 'agy', 'codex'], defaultTargetName: 'agy', onlineWorkers: workersWithCaps, now: 1400 },
  );
  const effortMenu = executeGatewayCommand(
    { type: 'effort' },
    { store, availableTargets: ['grok', 'agy', 'codex'], defaultTargetName: 'agy', onlineWorkers: workersWithCaps, availableEfforts: efforts, now: 1410 },
  );
  assert.match(effortMenu, /推理强度（codex）：medium/);
  assert.match(effortMenu, /3\. High · 深度/);

  const effortSet = executeGatewayCommand(
    { type: 'effort', effort: '3' },
    { store, availableTargets: ['grok', 'agy', 'codex'], defaultTargetName: 'agy', onlineWorkers: workersWithCaps, availableEfforts: efforts, now: 1420 },
  );
  assert.match(effortSet, /\[3\] High · 深度/);
  assert.equal(store.getActiveSession(1430).effort, 'high');

  // Switching back to agy automatically clears codex effort!
  executeGatewayCommand(
    { type: 'route', target: 'agy' },
    { store, availableTargets: ['grok', 'agy', 'codex'], defaultTargetName: 'agy', onlineWorkers: workersWithCaps, now: 1440 },
  );
  assert.equal(store.getActiveSession(1450).effort, '');
});
