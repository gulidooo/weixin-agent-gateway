import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { rmSync } from 'node:fs';
import {
  LocalStateStore,
  buildAgentPrompt,
  formatCrossDeviceContext,
  isMessageStillPending,
  maybeFetchCrossDeviceContext,
  parseAgyJsonOutput,
  parseAgyModelsOutput,
  probeAgyReadiness,
  runAgyTurn,
  sendFallbackWeChatReply,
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

test('splitWeChatText splits long text cleanly at paragraph boundaries', () => {
  assert.deepEqual(splitWeChatText('短消息', 100), ['短消息']);
  const p1 = 'A'.repeat(60);
  const p2 = 'B'.repeat(60);
  const chunks = splitWeChatText(`${p1}\n\n${p2}`, 80);
  assert.deepEqual(chunks, [p1, p2]);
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
  );
  assert.match(diverged.contextBlock, /Cross-Device Context Snapshot/);
  assert.match(formatCrossDeviceContext(ctxPayload, 'm-cur'), /建议 78-85 分批换腾讯/);
});
