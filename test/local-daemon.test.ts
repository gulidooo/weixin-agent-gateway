import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import {
  LocalStateStore,
  analyzeReplyPresentation,
  appendSourceFooter,
  buildAgentPrompt,
  buildWeChatSummary,
  describeAgyStep,
  discoverLocalWorkspaces,
  downloadInboundAttachments,
  extractAndStripMediaDirectives,
  extractAndStripTitle,
  formatCrossDeviceContext,
  formatForWeChat,
  getHarnessAdapter,
  isAutoSessionName,
  isMessageStillPending,
  maybeFetchCrossDeviceContext,
  parseAgyJsonOutput,
  parseAgyModelsOutput,
  parseCodexJsonOutput,
  parsePiJsonOutput,
  parsePiModelsOutput,
  probeAgyReadiness,
  probeCodexReadiness,
  probePiReadiness,
  redactSecrets,
  resolveWorkspaceDir,
  runAgyTurn,
  runCodexTurn,
  runPiTurn,
  sendFallbackWeChatReply,
  spawnCommand,
  splitWeChatText,
} from '../clients/local-daemon/executors.mjs';

test('parseAgyJsonOutput parses valid agy JSON (SUCCESS and OK) even with leading diagnostic lines', () => {
  const stdout = [
    'info: attaching to shared server',
    '{"conversation_id":"conv-123","status":"SUCCESS","response":"仓库当前干净，没有未提交修改。","duration_seconds":8.3,"num_turns":1}',
  ].join('\n');

  const parsed = parseAgyJsonOutput(stdout);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.conversationId, 'conv-123');
  assert.equal(parsed.response, '仓库当前干净，没有未提交修改。');
  assert.equal(parsed.error, '');

  const okParsed = parseAgyJsonOutput('{"conversation_id":"conv-ok","status":"OK","response":"ok"}');
  assert.equal(okParsed.ok, true);

  const errParsed = parseAgyJsonOutput(
    'error: bad model\n{"conversation_id":"","status":"ERROR","response":"","error":"invalid model"}',
  );
  assert.equal(errParsed.ok, false);
  assert.equal(errParsed.error, 'invalid model');
});

test('splitWeChatText splits long text cleanly at paragraph boundaries with (1/N) prefixes', () => {
  assert.deepEqual(splitWeChatText('短消息', 100), ['短消息']);
  const p1 = 'A'.repeat(160);
  const p2 = 'B'.repeat(160);
  const chunks = splitWeChatText(`${p1}\n\n${p2}`, 220);
  assert.deepEqual(chunks, [`(1/2)\n${p1}`, `(2/2)\n${p2}`]);
});

test('buildAgentPrompt includes sessionId, messageId, and MCP instructions', () => {
  const prompt = buildAgentPrompt(
    {
      messageId: 'msg-99',
      sessionId: 's-dev',
      sessionName: '研发',
      text: '帮我跑一下单测',
      hasAttachment: false,
      attachments: [],
      createdAt: '2026-12-25T05:00:00.000Z',
    },
    'MacBook-Pro',
  );
  assert.ok(prompt.startsWith('[Weixin · 研发] 帮我跑一下单测\n'));
  assert.match(prompt, /messageId: msg-99/);
  assert.match(prompt, /sessionId: s-dev \(研发\)/);
  assert.match(prompt, /ctx_get\(session_id="s-dev"\)/);
  assert.match(prompt, /do NOT call MCP wechat_reply/);
  assert.match(prompt, /帮我跑一下单测/);
});

test('runAgyTurn resumes conversation and retries fresh once if resume fails', async () => {
  const calls: string[][] = [];
  const fakeRunner = async (_bin: string, args: string[]) => {
    calls.push(args);
    if (args.includes('--conversation')) {
      return {
        exitCode: 1,
        stdout: '{"conversation_id":"","status":"ERROR","response":"","error":"conversation not found"}',
        stderr: '',
        timedOut: false,
      };
    }
    return {
      exitCode: 0,
      stdout: '{"conversation_id":"conv-new-456","status":"OK","response":"已重新开启会话并完成。","error":""}',
      stderr: '',
      timedOut: false,
    };
  };

  const out = await runAgyTurn(
    { messageId: 'm1', sessionId: 'default', sessionName: 'default', model: 'claude-opus-5-5-high', text: 'hi' },
    { agyConversationId: 'conv-stale-old' },
    {
      workerLabel: 'MacBook-Pro',
      agyBin: 'agy',
      agyMode: 'auto',
      agyModel: '',
      agySkipPermissions: false,
      workdir: process.cwd(),
      timeoutMs: 30_000,
    },
    fakeRunner,
  );

  assert.equal(calls.length, 2);
  assert.ok(calls[0]!.includes('--conversation'));
  assert.ok(calls[0]!.includes('--model'));
  assert.ok(calls[0]!.includes('claude-opus-5-5-high'));
  assert.ok(!calls[1]!.includes('--conversation'));
  assert.equal(out.ok, true);
  assert.equal(out.conversationId, 'conv-new-456');
  assert.equal(out.responseText, '已重新开启会话并完成。');
});

test('LocalStateStore persists session state and deduplicates processed messageIds', () => {
  const tmpFile = path.join(os.tmpdir(), `weixin-daemon-test-${Date.now()}-${Math.random().toString(16).slice(2)}.json`);
  try {
    const store1 = new LocalStateStore(tmpFile);
    store1.updateSession('s-1', { agyConversationId: 'conv-abc' });
    store1.markProcessed('m-1');
    assert.equal(store1.hasProcessed('m-1'), true);
    assert.equal(store1.hasProcessed('m-2'), false);

    const store2 = new LocalStateStore(tmpFile);
    assert.equal(store2.getSession('s-1').agyConversationId, 'conv-abc');
    assert.equal(store2.getSession('s-1::workspace', 's-1').agyConversationId, 'conv-abc');
    assert.equal(store2.hasProcessed('m-1'), true);
  } finally {
    rmSync(tmpFile, { force: true });
  }
});

test('isMessageStillPending and sendFallbackWeChatReply call /mcp JSON-RPC properly', async () => {
  const rpcCalls: any[] = [];
  const mockFetch = async (_url: string, init: any) => {
    const body = JSON.parse(init.body);
    rpcCalls.push({ headers: init.headers, body });
    if (body.params.name === 'wechat_receive') {
      return Response.json({
        jsonrpc: '2.0',
        id: body.id,
        result: {
          content: [{ type: 'text', text: JSON.stringify({ messages: [{ messageId: 'm-pending', text: 'hi' }] }) }],
        },
      });
    }
    return Response.json({
      jsonrpc: '2.0',
      id: body.id,
      result: { content: [{ type: 'text', text: JSON.stringify({ status: 'sent' }) }] },
    });
  };

  const pending = await isMessageStillPending('https://gw.example.test', 'tok-123', 'm-pending', mockFetch as any);
  assert.equal(pending, true);
  const notPending = await isMessageStillPending('https://gw.example.test', 'tok-123', 'm-done', mockFetch as any);
  assert.equal(notPending, false);

  const parts = await sendFallbackWeChatReply('https://gw.example.test', 'tok-123', 'm-pending', '兜底回复内容', mockFetch as any);
  assert.equal(parts, 1);
  const replyCall = rpcCalls.find((c) => c.body.params.name === 'wechat_reply');
  assert.equal(replyCall.headers.Authorization, 'Bearer tok-123');
  assert.equal(replyCall.body.params.arguments.messageId, 'm-pending');
  assert.equal(replyCall.body.params.arguments.text, '兜底回复内容');
});

test('parseAgyModelsOutput and probeAgyReadiness detect ready models (tab & multi-space) vs unsigned-in CLI', async () => {
  const sample =
    '\r⠋ Fetching available models...\rgemini-4-neon-high\tGemini Neon (High)\nclaude-opus-5-5-high          Claude Opus 5.5 (High)\n';
  const models = parseAgyModelsOutput(sample);
  assert.deepEqual(models, [
    { id: 'gemini-4-neon-high', label: 'Gemini Neon (High)' },
    { id: 'claude-opus-5-5-high', label: 'Claude Opus 5.5 (High)' },
  ]);

  const readyRes = await probeAgyReadiness({ agyBin: 'agy', workdir: '.' }, async () => ({
    exitCode: 0,
    stdout: sample,
    stderr: '',
    timedOut: false,
  }));
  assert.equal(readyRes.ready, true);
  assert.equal(readyRes.models.length, 2);

  const unauthRes = await probeAgyReadiness({ agyBin: 'agy', workdir: '.' }, async () => ({
    exitCode: 1,
    stdout: 'Fetching available models...\nError: Please sign in to view available models.\n',
    stderr: '',
    timedOut: false,
  }));
  assert.equal(unauthRes.ready, false);
  assert.equal(unauthRes.reason, '未登录 agy');
});

test('cross-device context auto-injection triggers on first local turn or external turns and skips redundant sync', async () => {
  const ctxPayload = {
    session: { id: 'default', summary: '五粮液持仓 2000 股', messageCount: 10 },
    entries: [
      { role: 'user', content: '昨天问过五粮液', message_id: 'm-old-1' },
      { role: 'assistant', content: '建议 78-85 分批换腾讯', message_id: null },
      { role: 'user', content: '今天怎么样', message_id: 'm-cur' },
    ],
  };
  const mockFetch = async () =>
    Response.json({
      jsonrpc: '2.0',
      id: 1,
      result: { content: [{ type: 'text', text: JSON.stringify(ctxPayload) }] },
    });

  // 1. First turn on this Mac (no local agyConversationId) -> injects summary + prior turns (excluding current m-cur)
  const first = await maybeFetchCrossDeviceContext('https://gw.test', 'tok', 'default', 'm-cur', {}, mockFetch as any);
  assert.match(first.contextBlock, /五粮液持仓 2000 股/);
  assert.match(first.contextBlock, /昨天问过五粮液/);
  assert.doesNotMatch(first.contextBlock, /今天怎么样/);

  // 2. Same Mac already up to date -> skips injection to save tokens
  const upToDate = await maybeFetchCrossDeviceContext(
    'https://gw.test',
    'tok',
    'default',
    'm-cur',
    { agyConversationId: 'conv-1', lastGatewayMessageCount: 9 },
    mockFetch as any,
  );
  assert.equal(upToDate.contextBlock, '');

  // 3. Grok Bot or another Mac ran extra turns -> re-injects snapshot!
  const diverged = await maybeFetchCrossDeviceContext(
    'https://gw.test',
    'tok',
    'default',
    'm-cur',
    { agyConversationId: 'conv-1', lastGatewayMessageCount: 5 },
    mockFetch as any,
    10,
  );
  assert.match(diverged.contextBlock, /Cross-Device Context Snapshot/);
  assert.match(formatCrossDeviceContext(ctxPayload, 'm-cur'), /建议 78-85 分批换腾讯/);

  // 4. 0ms fast-path: skips HTTP fetch completely when eventSessionMessageCount <= localCount + 1
  let fastPathFetchCount = 0;
  const fastRes = await maybeFetchCrossDeviceContext(
    'https://gw.test',
    'tok',
    'default',
    'm-cur',
    { agyConversationId: 'conv-1', lastGatewayMessageCount: 9 },
    (async () => {
      fastPathFetchCount++;
      return mockFetch();
    }) as any,
    10,
  );
  assert.equal(fastPathFetchCount, 0);
  assert.equal(fastRes.fetched, false);
  assert.equal(fastRes.contextBlock, '');
});

test('redactSecrets blocks full token, partial slices, and common API key patterns', () => {
  const token = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  const input = [
    `Full: ${token}`,
    `Head: ${token.slice(0, 16)}`,
    `Header: Bearer someSuperSecretBearerToken123456`,
    `GH: gho_abcdefghijklmnopqrstuvwxyz123456`,
  ].join('\n');
  const safe = redactSecrets(input, [token]);
  assert.ok(!safe.includes(token));
  assert.ok(!safe.includes(token.slice(0, 16)));
  assert.ok(!safe.includes('someSuperSecretBearerToken123456'));
  assert.ok(!safe.includes('gho_abcdefghijklmnopqrstuvwxyz123456'));
  assert.match(safe, /\[REDACTED_SECRET\]/);
});

test('formatForWeChat cleans Markdown noise and appendSourceFooter adds compact node/model/workspace tag', () => {
  const md = '### 结论\n\n这是**加粗重点**和`代码片段`，详见 [文档](https://example.com)。\n\n---\n\n```ts\nconst x = 1;\n```';
  const clean = formatForWeChat(md);
  assert.match(clean, /【结论】/);
  assert.match(clean, /这是加粗重点和代码片段/);
  assert.match(clean, /文档 \(https:\/\/example\.com\)/);
  assert.ok(!clean.includes('**'));
  assert.ok(!clean.includes('```'));

  const withFooter = appendSourceFooter(clean, {
    workerLabel: 'Daniels-MacBook-Pro-14',
    model: 'gemini-4-neon-high',
    workspace: 'weixin-agent-gateway',
    enabled: true,
  });
  assert.match(withFooter, /— Daniels-MacBook-Pro-14 · neon-high · weixin-agent-gateway$/);
});

test('discoverLocalWorkspaces & resolveWorkspaceDir enforce strict whitelist, exclude baidu, and detect AGENTS.md projects', () => {
  const tmpRoot = mkdtempSync(path.join(os.tmpdir(), 'wx-ws-discover-'));
  try {
    const videoDir = path.join(tmpRoot, 'ai-video-studio');
    const baiduDir = path.join(tmpRoot, 'baidu');
    const gitDir = path.join(tmpRoot, 'my-tool');
    mkdirSync(videoDir, { recursive: true });
    mkdirSync(baiduDir, { recursive: true });
    mkdirSync(path.join(gitDir, '.git'), { recursive: true });
    writeFileSync(path.join(videoDir, 'AGENTS.md'), '# video studio\n');
    writeFileSync(path.join(baiduDir, 'AGENTS.md'), '# company\n');

    const catalog = discoverLocalWorkspaces(tmpRoot, '', { includeAntigravity: false });
    const names = catalog.map((c) => c.name);
    assert.ok(names.includes('ai-video-studio'), 'AGENTS.md project without .git must be discovered');
    assert.ok(names.includes('my-tool'), '.git repo must be discovered');
    assert.ok(!names.includes('baidu'), 'baidu must be excluded by default');

    const found = resolveWorkspaceDir('ai-video-studio', catalog, tmpRoot);
    assert.equal(found.found, true);
    assert.equal(found.path, path.resolve(videoDir));

    const traversal = resolveWorkspaceDir('../../etc', catalog, tmpRoot);
    assert.equal(traversal.found, false);
    assert.equal(traversal.path, path.resolve(tmpRoot));
  } finally {
    rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('isAutoSessionName, extractAndStripTitle, and buildAgentPrompt auto-naming behavior', () => {
  assert.equal(isAutoSessionName('session-20261224-1306'), true);
  assert.equal(isAutoSessionName('default'), false);
  assert.equal(isAutoSessionName('投资复盘'), false);

  // Prompt includes [[TITLE: ...]] instruction ONLY for auto-named placeholder sessions
  const autoPrompt = buildAgentPrompt(
    { messageId: 'm1', sessionId: 's-1', sessionName: 'session-20261225-1500', text: '帮我分析特斯拉财报' },
    'MacBook-Pro',
  );
  assert.match(autoPrompt, /\[\[TITLE:/);

  const namedPrompt = buildAgentPrompt(
    { messageId: 'm2', sessionId: 's-2', sessionName: '特斯拉财报分析', text: '再看看毛利率' },
    'MacBook-Pro',
  );
  assert.doesNotMatch(namedPrompt, /\[\[TITLE:/);

  const defaultPrompt = buildAgentPrompt(
    { messageId: 'm3', sessionId: 'default', sessionName: 'default', text: '你好' },
    'MacBook-Pro',
  );
  assert.doesNotMatch(defaultPrompt, /\[\[TITLE:/);

  // Clean extraction & stripping of trailing/full-width/quoted [[TITLE: ...]] tags
  const res1 = extractAndStripTitle('这是正文回答。\n\n[[TITLE: 特斯拉财报分析]]');
  assert.equal(res1.text, '这是正文回答。');
  assert.equal(res1.title, '特斯拉财报分析');

  const res2 = extractAndStripTitle('结论如下。 [[TITLE：「微信网关重构」！]]');
  assert.equal(res2.text, '结论如下。');
  assert.equal(res2.title, '微信网关重构');

  // Placeholder/invalid titles are stripped from text and not returned as valid titles
  const res3 = extractAndStripTitle('你好呀！\n[[TITLE: 无]]');
  assert.equal(res3.text, '你好呀！');
  assert.equal(res3.title, '');

  const res4 = extractAndStripTitle('没有标签的普通回复。');
  assert.equal(res4.text, '没有标签的普通回复。');
  assert.equal(res4.title, '');
});

test('describeAgyStep, stream-json parseAgyJsonOutput, and runAgyTurn onStatus callbacks', async () => {
  assert.equal(describeAgyStep({ step_type: 'user_input', state: 'DONE' }), null);
  assert.equal(describeAgyStep({ step_type: 'tool', state: 'ACTIVE', tool_name: 'search_web' })?.label, '联网搜索资料与行情');
  assert.equal(
    describeAgyStep({
      step_type: 'tool',
      state: 'ACTIVE',
      tool_name: 'call_mcp_tool',
      tool_info: { parameters: { ToolName: 'ctx_search' } },
    })?.label,
    '搜索跨端历史记忆',
  );
  assert.equal(describeAgyStep({ step_type: 'agent_response', state: 'ACTIVE' })?.label, '整理并生成回复');

  const streamLines = [
    JSON.stringify({ event: 'init', conversation_id: 'conv-stream-1', init: { model: 'gemini-4-neon-high' } }),
    JSON.stringify({ event: 'step_update', step_update: { step_index: 0, state: 'DONE', step_type: 'user_input' } }),
    JSON.stringify({ event: 'step_update', step_update: { step_index: 1, state: 'ACTIVE', step_type: 'tool', tool_name: 'view_file' } }),
    JSON.stringify({ event: 'step_update', step_update: { step_index: 1, state: 'DONE', step_type: 'tool', tool_name: 'view_file' } }),
    JSON.stringify({ event: 'step_update', step_update: { step_index: 2, state: 'ACTIVE', step_type: 'agent_response', text_delta: '已完成分析。' } }),
    JSON.stringify({ event: 'result', result: { conversation_id: 'conv-stream-1', status: 'SUCCESS', response: '已完成分析。' } }),
  ];

  const parsed = parseAgyJsonOutput(streamLines.join('\n'));
  assert.equal(parsed.ok, true);
  assert.equal(parsed.conversationId, 'conv-stream-1');
  assert.equal(parsed.response, '已完成分析。');

  const statuses: Array<{ currentStep: string; stepCount: number; completedSteps: string[] }> = [];
  const out = await runAgyTurn(
    { messageId: 'm-stream', sessionId: 's-1', sessionName: '投资复盘', text: '分析交割单' },
    {},
    {
      workerLabel: 'MacBook-Pro',
      agyBin: 'agy',
      agyMode: 'auto',
      agyModel: 'gemini-4-neon-high',
      agySkipPermissions: false,
      workdir: process.cwd(),
      timeoutMs: 30_000,
    },
    async (_bin, _args, runOpts) => {
      for (const line of streamLines) runOpts?.onLine?.(line);
      return { exitCode: 0, stdout: streamLines.join('\n'), stderr: '', timedOut: false };
    },
    { onStatus: (s) => statuses.push(s) },
  );
  assert.equal(out.ok, true);
  assert.equal(out.responseText, '已完成分析。');
  assert.ok(statuses.some((s) => s.currentStep === '读取本地文件'));
  assert.ok(statuses.some((s) => s.currentStep === '整理并生成回复' && s.completedSteps.includes('读取本地文件')));
});

test('spawnCommand idle watchdog resets on active output and terminates silent hangs', async () => {
  // 1. Active stream emitting output every 120ms survives well past idleTimeoutMs=350ms
  const active = await spawnCommand(
    process.execPath,
    ['-e', 'let i=0; console.log("tick-0"); const t=setInterval(()=>{ console.log("tick-"+(++i)); if(i===4){clearInterval(t);} }, 120);'],
    { idleTimeoutMs: 350, timeoutMs: 3000 },
  );
  assert.equal(active.timedOut, false);
  assert.equal(active.exitCode, 0);
  assert.match(active.stdout, /tick-4/);

  // 2. Silent hang exceeding idleTimeoutMs=150ms is terminated cleanly with timeoutReason="idle"
  const hung = await spawnCommand(
    process.execPath,
    ['-e', 'setTimeout(()=>{}, 5000);'],
    { idleTimeoutMs: 150, timeoutMs: 3000 },
  );
  assert.equal(hung.timedOut, true);
  assert.equal(hung.timeoutReason, 'idle');
});

test('presentation routing: table-to-mobile-cards, 200-char threshold -> interactive reader, and 5-line summary', () => {
  const tableMd = '### 持仓\n\n| 标的 | 现价 | 建议 |\n| --- | --- | --- |\n| 五粮液 | 128.5 | 观望 |\n| 腾讯 | 412 | 持有 |';
  const mobile = formatForWeChat(tableMd);
  assert.match(mobile, /【持仓】/);
  assert.match(mobile, /▸ 五粮液\n  现价：128\.5 ｜ 建议：观望/);
  assert.match(mobile, /▸ 腾讯\n  现价：412 ｜ 建议：持有/);

  // Auto threshold: <=200 plain text -> clean text only; >200 or table/code -> interactive HTML reader + summary
  const shortPres = analyzeReplyPresentation('今天市场震荡，建议继续观望。', 'auto', 200);
  assert.equal(shortPres.shouldUseReader, false);

  const longPres = analyzeReplyPresentation('这是一段超过两百字的详细分析。'.repeat(20), 'auto', 200);
  assert.equal(longPres.shouldUseReader, true);

  const tablePres = analyzeReplyPresentation(tableMd, 'auto', 200);
  assert.equal(tablePres.shouldUseReader, true);

  const forcedText = analyzeReplyPresentation(tableMd, 'text', 200);
  assert.equal(forcedText.shouldUseReader, false);

  const forcedReader = analyzeReplyPresentation('好的，收到。', 'reader', 200);
  assert.equal(forcedReader.shouldUseReader, true);

  const summary = buildWeChatSummary('## 结论\n\n第一点建议。\n\n第二点补充。\n\n第三点细节。', 260, 5);
  assert.match(summary, /【结论】/);
  assert.match(summary, /第一点建议/);

  // Orphaned trailing section headings must be stripped so summaries never end on an empty heading
  const withOrphanHeading = [
    '腾讯控股今日收盘 359 港元，略高于持仓成本。',
    '一、一句话定性',
    '中长期空头未改，底部缩量筑底后首次放量试探箱体上沿。',
    '日线短周期已经转强，上方 365 到 400 港元压力密集。',
    '二、均线系统（趋势位置）',
    '现价已站上 MA5、MA10、MA20。',
  ].join('\n');
  const cleanSummary = buildWeChatSummary(withOrphanHeading, 260, 5);
  assert.doesNotMatch(cleanSummary, /二、均线系统/);
});

test('parseAgyJsonOutput falls back to last step_update text when final result.response is empty', () => {
  const stdout = [
    '{"event":"init","conversation_id":"conv-step-1"}',
    '{"event":"step_update","step_update":{"planner_response":{"modified_response":"已为你完成腾讯控股技术面分析。"}} }',
    '{"event":"result","result":{"conversation_id":"conv-step-1","status":"SUCCESS","response":""}}',
  ].join('\n');
  const parsed = parseAgyJsonOutput(stdout);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.conversationId, 'conv-step-1');
  assert.equal(parsed.response, '已为你完成腾讯控股技术面分析。');
});

test('codex executor: parses JSONL, probes login status, runs fresh/resume turns with live steps', async () => {
  const probeOk = await probeCodexReadiness({ codexBin: 'codex', workdir: '/tmp' }, async () => ({
    exitCode: 0,
    stdout: 'Logged in using ChatGPT\n',
    stderr: '',
    timedOut: false,
  }));
  assert.equal(probeOk.ready, true);

  const probeFail = await probeCodexReadiness({ codexBin: 'codex', workdir: '/tmp' }, async () => ({
    exitCode: 1,
    stdout: '',
    stderr: 'Not logged in',
    timedOut: false,
  }));
  assert.equal(probeFail.ready, false);

  const jsonl = [
    'WARNING: banner line',
    '{"type":"thread.started","thread_id":"thr-123"}',
    '{"type":"item.completed","item":{"id":"item_0","type":"error","message":"config warn","severity":"warning"}}',
    '{"type":"turn.started"}',
    '{"type":"item.completed","item":{"id":"item_1","type":"agent_message","text":"分析完成：当前仓位健康。","phase":"final_answer"}}',
    '{"type":"turn.completed","usage":{"output_tokens":12}}',
  ].join('\n');
  const parsed = parseCodexJsonOutput(jsonl);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.conversationId, 'thr-123');
  assert.equal(parsed.response, '分析完成：当前仓位健康。');

  const calls: string[][] = [];
  const statuses: string[] = [];
  const res = await runCodexTurn(
    { messageId: 'm-c1', sessionId: 's1', sessionName: '代码审查', text: '检查一下 git diff', model: 'gpt-6.3-astra', effort: 'high' },
    { codexThreadId: 'thr-prev' },
    { codexBin: 'codex', codexSandbox: 'workspace-write', workdir: '/tmp', workerLabel: 'Mac-A', timeoutMs: 30_000 },
    async (_bin, args, opts) => {
      calls.push(args);
      opts?.onLine?.('{"type":"item.started","item":{"type":"command_execution","command":"git diff"}}');
      opts?.onLine?.('{"type":"item.completed","item":{"type":"command_execution"}}');
      return { exitCode: 0, stdout: jsonl, stderr: '', timedOut: false, cancelled: false };
    },
    { onStatus: (s: any) => statuses.push(s.currentStep) },
  );
  assert.equal(res.ok, true);
  assert.equal(res.conversationId, 'thr-123');
  assert.equal(res.effortUsed, 'high');
  assert.equal(calls[0]![0], 'exec');
  assert.equal(calls[0]![1], 'resume');
  assert.ok(calls[0]!.includes('thr-prev'));
  assert.ok(calls[0]!.includes('gpt-6.3-astra'));
  assert.ok(calls[0]!.includes('model_reasoning_effort="high"'));
  assert.ok(statuses.includes('执行终端命令'));
});

test('pi executor: parses --list-models table, JSONL output, and runs persistent session turns', async () => {
  const modelsTable = [
    'provider  model                 context  max-out  thinking  images',
    'deepseek  deepseek-flash        1M       384K     yes       yes',
    'google    gemini-4-neon         1.0M     32.8K    yes       yes',
  ].join('\n');
  const models = parsePiModelsOutput(modelsTable, 'google/gemini-4-neon');
  assert.equal(models.length, 2);
  assert.equal(models[0]!.id, 'google/gemini-4-neon');
  assert.equal(models[1]!.id, 'deepseek/deepseek-flash');

  const probe = await probePiReadiness({ piBin: 'pi', workdir: '/tmp', piModel: 'deepseek/deepseek-flash' }, async () => ({
    exitCode: 0,
    stdout: modelsTable,
    stderr: '',
    timedOut: false,
  }));
  assert.equal(probe.ready, true);
  assert.equal(probe.models.length, 2);

  const piJsonl = [
    '{"type":"session","version":3,"id":"pi-sess-99","cwd":"/tmp"}',
    '{"type":"turn_start"}',
    '{"type":"message_end","message":{"role":"assistant","content":[{"type":"text","text":"Pi 已检查完仓库，一切正常。"}]}}',
    '{"type":"agent_settled","aborted":false}',
  ].join('\n');
  const parsed = parsePiJsonOutput(piJsonl);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.conversationId, 'pi-sess-99');
  assert.equal(parsed.response, 'Pi 已检查完仓库，一切正常。');

  const calls: string[][] = [];
  const res = await runPiTurn(
    { messageId: 'm-p1', sessionId: 's-pi', sessionName: 'Pi 调试', text: '看看目录结构', model: 'deepseek/deepseek-flash', effort: 'xhigh' },
    {},
    { piBin: 'pi', workdir: '/tmp', workerLabel: 'Mac-A (pi)', timeoutMs: 30_000 },
    async (_bin, args) => {
      calls.push(args);
      return { exitCode: 0, stdout: piJsonl, stderr: '', timedOut: false, cancelled: false };
    },
  );
  assert.equal(res.ok, true);
  assert.equal(res.conversationId, 'pi-sess-99');
  assert.equal(res.effortUsed, 'xhigh');
  assert.ok(calls[0]!.includes('--mode') && calls[0]!.includes('json'));
  assert.ok(calls[0]!.includes('--model') && calls[0]!.includes('deepseek/deepseek-flash'));
  assert.ok(calls[0]!.includes('--thinking') && calls[0]!.includes('xhigh'));
  assert.ok(calls[0]!.includes('--session-id'));

  // HarnessAdapter registry declares per-harness capabilities cleanly (IoC)
  assert.equal(getHarnessAdapter('agy').capabilities.supportsEffort, false);
  assert.equal(getHarnessAdapter('codex').capabilities.supportsEffort, true);
  assert.equal(getHarnessAdapter('pi').capabilities.supportsEffort, true);
  assert.equal(getHarnessAdapter('codex').sessionField, 'codexThreadId');
  assert.equal(getHarnessAdapter('pi').sessionField, 'piSessionId');
  assert.match(appendSourceFooter('ok', { workerLabel: 'Mac (codex)', model: 'gpt-6.3-astra', effort: 'high', workspace: 'workspace' }), /gpt-6\.3-astra \(high\)/);
});

test('multimodal inbox/outbox: downloads attachments, passes native CLI args to codex/pi, and sandboxes [[SEND_IMAGE]]/[[SEND_FILE]]', async () => {
  const tmpRoot = mkdtempSync(path.join(os.tmpdir(), 'wx-mm-test-'));
  try {
    const inboxRoot = path.join(tmpRoot, 'inbox');
    const wsDir = path.join(tmpRoot, 'workspace');
    mkdirSync(wsDir, { recursive: true });
    const fakeJpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);

    const fetchedUrls: string[] = [];
    const dl = await downloadInboundAttachments(
      'https://gw.example.test',
      'tok-secret-123456',
      {
        messageId: 'm-text-2',
        hasAttachment: true,
        attachments: [{ messageId: 'm-img-1', index: 0, kind: 'image' }],
      },
      {
        inboxRoot,
        fetcher: (async (url: string | URL) => {
          fetchedUrls.push(String(url));
          return new Response(fakeJpg, { status: 200, headers: { 'Content-Type': 'image/jpeg' } });
        }) as typeof fetch,
      },
    );
    assert.equal(fetchedUrls.length, 1);
    assert.ok(fetchedUrls[0]!.includes('messageId=m-img-1&index=0'), 'uses merged attachment source messageId');
    assert.equal(dl.files.length, 1);
    assert.equal(dl.files[0]!.isImage, true);
    assert.ok(dl.files[0]!.path.endsWith('.jpg'));
    assert.deepEqual(readFileSync(dl.files[0]!.path), fakeJpg);

    // Codex receives --add-dir <inboxDir> + -i <imgPath> on fresh turn and -i <imgPath> on resume turn
    const codexCalls: string[][] = [];
    const codexOk = '{"type":"thread.started","thread_id":"t-mm"}\n{"type":"item.completed","item":{"type":"agent_message","text":"ok","phase":"final_answer"}}\n{"type":"turn.completed"}\n';
    await runCodexTurn(
      { messageId: 'm-text-2', sessionId: 's-mm', sessionName: '去水印', text: '帮我去出水印', hasAttachment: true, attachments: [{ messageId: 'm-img-1', index: 0, kind: 'image' }] },
      {},
      { codexBin: 'codex', codexSandbox: 'workspace-write', workdir: wsDir, workerLabel: 'Mac (codex)', timeoutMs: 30_000 },
      async (_bin, args) => {
        codexCalls.push(args);
        return { exitCode: 0, stdout: codexOk, stderr: '', timedOut: false, cancelled: false };
      },
      { localAttachments: dl.files, inboxDir: dl.inboxDir },
    );
    assert.ok(codexCalls[0]!.includes('--add-dir') && codexCalls[0]!.includes(dl.inboxDir));
    assert.ok(codexCalls[0]!.includes('-i') && codexCalls[0]!.includes(dl.files[0]!.path));
    assert.ok(codexCalls[0]![codexCalls[0]!.length - 1]!.includes(dl.files[0]!.path), 'prompt lists local attachment path');

    // Pi receives @<imgPath> right after -- before the prompt
    const piCalls: string[][] = [];
    const piOk = '{"type":"session","id":"p-mm"}\n{"type":"message_end","message":{"role":"assistant","content":[{"type":"text","text":"ok"}]}}\n{"type":"agent_settled"}\n';
    await runPiTurn(
      { messageId: 'm-text-2', sessionId: 's-mm', sessionName: '去水印', text: '帮我去出水印', hasAttachment: true, attachments: [{ messageId: 'm-img-1', index: 0, kind: 'image' }] },
      {},
      { piBin: 'pi', workdir: wsDir, workerLabel: 'Mac (pi)', timeoutMs: 30_000 },
      async (_bin, args) => {
        piCalls.push(args);
        return { exitCode: 0, stdout: piOk, stderr: '', timedOut: false, cancelled: false };
      },
      { localAttachments: dl.files, inboxDir: dl.inboxDir },
    );
    const ddIdx = piCalls[0]!.indexOf('--');
    assert.ok(ddIdx >= 0);
    assert.equal(piCalls[0]![ddIdx + 1], `@${dl.files[0]!.path}`);

    // Outbound [[SEND_IMAGE]] / [[SEND_FILE]] extraction + strict path sandboxing
    const outImg = path.join(wsDir, 'clean.png');
    const outCsv = path.join(wsDir, 'report.csv');
    const secretDir = path.join(wsDir, '.ssh');
    mkdirSync(secretDir, { recursive: true });
    const secretKey = path.join(secretDir, 'id_ed25519');
    const outsideFile = path.join(tmpRoot, 'outside.png');
    writeFileSync(outImg, fakeJpg);
    writeFileSync(outCsv, 'a,b\n1,2\n');
    writeFileSync(secretKey, 'PRIVATE KEY');
    writeFileSync(outsideFile, fakeJpg);

    const extracted = extractAndStripMediaDirectives(
      [
        '已去除水印并导出报告。',
        `[[SEND_IMAGE: ${outImg}]]`,
        `[[SEND_FILE: ${outCsv}]]`,
        `[[SEND_FILE: ${secretKey}]]`,
        `[[SEND_IMAGE: ${outsideFile}]]`,
      ].join('\n'),
      [wsDir, dl.inboxDir],
    );
    assert.equal(extracted.text, '已去除水印并导出报告。');
    assert.equal(extracted.images.length, 1);
    assert.ok(extracted.images[0]!.path.endsWith('clean.png'));
    assert.equal(extracted.files.length, 1);
    assert.ok(extracted.files[0]!.path.endsWith('report.csv'));
    assert.equal(extracted.rejected.length, 2);

    // Explicitly allowed generated_images directory under a dotdir (e.g. ~/.codex/generated_images) is permitted,
    // while sibling credential files in that dotdir remain blocked.
    const fakeCodexGenDir = path.join(tmpRoot, '.codex', 'generated_images');
    mkdirSync(fakeCodexGenDir, { recursive: true });
    const genImg = path.join(fakeCodexGenDir, 'out.png');
    const codexCred = path.join(tmpRoot, '.codex', 'auth.json');
    writeFileSync(genImg, fakeJpg);
    writeFileSync(codexCred, '{"secret":true}');
    const genRes = extractAndStripMediaDirectives(
      `完成\n[[SEND_IMAGE: ${genImg}]]\n[[SEND_FILE: ${codexCred}]]`,
      [wsDir, fakeCodexGenDir],
    );
    assert.equal(genRes.images.length, 1);
    assert.equal(genRes.files.length, 0);
    assert.equal(genRes.rejected.length, 1);
  } finally {
    rmSync(tmpRoot, { recursive: true, force: true });
  }
});
