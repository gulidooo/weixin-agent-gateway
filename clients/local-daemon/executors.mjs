// Pluggable local executors (agy CLI & orca CLI), MCP fallback client, and state persistence
// for the Weixin Agent Gateway reverse-WebSocket Mac daemon.
// Zero external dependencies — requires Node.js >= 22.
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const MAX_PROCESSED_IDS = 500;

export class LocalStateStore {
  constructor(filePath) {
    this.filePath = filePath;
    this.data = { sessions: {}, processedIds: [] };
    this.load();
  }

  load() {
    if (!this.filePath) return;
    try {
      const raw = readFileSync(this.filePath, 'utf8');
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        this.data = {
          sessions: parsed.sessions && typeof parsed.sessions === 'object' ? parsed.sessions : {},
          processedIds: Array.isArray(parsed.processedIds) ? parsed.processedIds.slice(-MAX_PROCESSED_IDS) : [],
        };
      }
    } catch {
      // First run or unreadable state file: start clean.
    }
  }

  save() {
    if (!this.filePath) return;
    mkdirSync(dirname(this.filePath), { recursive: true });
    writeFileSync(this.filePath, JSON.stringify(this.data, null, 2) + '\n', { mode: 0o600 });
  }

  hasProcessed(messageId) {
    return this.data.processedIds.includes(messageId);
  }

  markProcessed(messageId) {
    if (!messageId || this.hasProcessed(messageId)) return;
    this.data.processedIds.push(messageId);
    if (this.data.processedIds.length > MAX_PROCESSED_IDS) {
      this.data.processedIds = this.data.processedIds.slice(-MAX_PROCESSED_IDS);
    }
    this.save();
  }

  getSession(sessionId) {
    return this.data.sessions[sessionId] ?? {};
  }

  updateSession(sessionId, patch) {
    this.data.sessions[sessionId] = {
      ...(this.data.sessions[sessionId] ?? {}),
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    this.save();
  }
}

export function buildAgentPrompt(event, workerLabel) {
  const sessionId = event.sessionId || 'default';
  const sessionName = event.sessionName || 'default';
  const attachmentsSummary =
    event.hasAttachment && Array.isArray(event.attachments) && event.attachments.length > 0
      ? JSON.stringify(event.attachments)
      : 'none';

  return [
    `[Weixin Gateway Inbound Event | local node: ${workerLabel}]`,
    `messageId: ${event.messageId}`,
    `sessionId: ${sessionId} (${sessionName})`,
    `createdAt: ${event.createdAt || new Date().toISOString()}`,
    `attachments: ${attachmentsSummary}`,
    '',
    'Instructions:',
    '1. Reply directly in your final response text using concise, mobile-friendly plain text (avoid raw Markdown tables or heavy formatting). The local daemon automatically chunks and delivers your text response to WeChat — do NOT call MCP wechat_reply for text replies.',
    `2. If you need prior cross-device conversation history for this session, call MCP tool ctx_get(session_id="${sessionId}") or ctx_search.`,
    '3. If attachments are present, call MCP tool wechat_get_attachment(messageId, index) to inspect them.',
    '',
    'User message:',
    event.text || '',
  ].join('\n');
}

/**
 * Scans stdout lines bottom-up to extract the JSON summary emitted by `agy -p --output-format json`.
 */
export function parseAgyJsonOutput(stdout) {
  const lines = String(stdout ?? '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i];
    if (!line.startsWith('{') || !line.endsWith('}')) continue;
    try {
      const obj = JSON.parse(line);
      if (obj && typeof obj === 'object' && ('response' in obj || 'conversation_id' in obj || 'status' in obj)) {
        const st = obj.status ? String(obj.status).toUpperCase() : '';
        const ok = st ? st === 'SUCCESS' || st === 'OK' : !obj.error;
        return {
          ok,
          conversationId: typeof obj.conversation_id === 'string' ? obj.conversation_id : '',
          response: typeof obj.response === 'string' ? obj.response : '',
          error: typeof obj.error === 'string' ? obj.error : '',
          finishedReason: typeof obj.finished_reason === 'string' ? obj.finished_reason : '',
        };
      }
    } catch {
      // Keep scanning upward.
    }
  }

  // Fallback if agy printed plain text instead of JSON
  const rawText = lines.join('\n').trim();
  return {
    ok: Boolean(rawText),
    conversationId: '',
    response: rawText,
    error: rawText ? '' : 'empty_output',
    finishedReason: '',
  };
}

/**
 * Splits long text into mobile-friendly WeChat chunks (<= maxLen characters each).
 */
export function splitWeChatText(text, maxLen = 1200) {
  const cleaned = String(text ?? '').trim();
  if (!cleaned) return [];
  if (cleaned.length <= maxLen) return [cleaned];

  const chunks = [];
  let remaining = cleaned;
  while (remaining.length > maxLen) {
    let splitAt = remaining.lastIndexOf('\n\n', maxLen);
    if (splitAt < Math.floor(maxLen * 0.4)) {
      splitAt = remaining.lastIndexOf('\n', maxLen);
    }
    if (splitAt < Math.floor(maxLen * 0.4)) {
      splitAt = maxLen;
    }
    const piece = remaining.slice(0, splitAt).trim();
    if (piece) chunks.push(piece);
    remaining = remaining.slice(splitAt).trim();
  }
  if (remaining) chunks.push(remaining);
  return chunks;
}

export async function callGatewayMcpTool(gatewayUrl, token, name, args = {}, fetcher = fetch) {
  const endpoint = gatewayUrl.replace(/\/+$/, '') + '/mcp';
  const res = await fetcher(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: Date.now(),
      method: 'tools/call',
      params: { name, arguments: args },
    }),
  });
  if (!res.ok) {
    throw new Error(`MCP HTTP ${res.status}`);
  }
  const body = await res.json();
  if (body?.error) {
    throw new Error(`MCP error ${body.error.code}: ${body.error.message}`);
  }
  const textBlock = body?.result?.content?.find((c) => c.type === 'text')?.text;
  try {
    return textBlock ? JSON.parse(textBlock) : body?.result;
  } catch {
    return textBlock ?? body?.result;
  }
}

export async function isMessageStillPending(gatewayUrl, token, messageId, fetcher = fetch) {
  const res = await callGatewayMcpTool(gatewayUrl, token, 'wechat_receive', { waitSeconds: 0 }, fetcher);
  const messages = Array.isArray(res?.messages) ? res.messages : [];
  return messages.some((m) => m && m.messageId === messageId);
}

export async function sendFallbackWeChatReply(gatewayUrl, token, messageId, text, fetcher = fetch) {
  const chunks = splitWeChatText(text, 1200);
  for (const chunk of chunks) {
    await callGatewayMcpTool(gatewayUrl, token, 'wechat_reply', { messageId, text: chunk }, fetcher);
  }
  return chunks.length;
}

export function spawnCommand(bin, args, { cwd, timeoutMs, env } = {}) {
  return new Promise((resolve) => {
    const child = spawn(bin, args, {
      cwd,
      env: env ?? process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let timedOut = false;

    const timer =
      timeoutMs && timeoutMs > 0
        ? setTimeout(() => {
            timedOut = true;
            child.kill('SIGTERM');
            setTimeout(() => child.kill('SIGKILL'), 5000).unref();
          }, timeoutMs)
        : null;

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
    });
    child.on('error', (err) => {
      if (timer) clearTimeout(timer);
      resolve({ exitCode: -1, stdout, stderr: stderr + '\n' + err.message, timedOut });
    });
    child.on('close', (code) => {
      if (timer) clearTimeout(timer);
      resolve({ exitCode: code ?? -1, stdout, stderr, timedOut });
    });
  });
}

const AGY_SESSION_MCP_SETTINGS = JSON.stringify({
  permissions: {
    allow: [
      'mcp(weixin/ctx_get)',
      'mcp(weixin/ctx_search)',
      'mcp(weixin/wechat_get_attachment)',
      'mcp(weixin/wechat_reply_image)',
      'mcp(weixin/wechat_reply_file)',
    ],
  },
});

export async function runAgyTurn(event, sessionState, config, runner = spawnCommand) {
  const prompt = buildAgentPrompt(event, config.workerLabel);
  const effectiveModel = (event.model || config.agyModel || '').trim();
  const buildArgs = (conversationId) => {
    const args = ['-p', prompt, '--output-format', 'json', '--settings', AGY_SESSION_MCP_SETTINGS];
    if (config.agyMode) args.push('--mode', config.agyMode);
    if (effectiveModel) args.push('--model', effectiveModel);
    if (config.agySkipPermissions) args.push('--dangerously-skip-permissions');
    if (conversationId) args.push('--conversation', conversationId);
    return args;
  };

  let res = await runner(config.agyBin, buildArgs(sessionState.agyConversationId || ''), {
    cwd: config.workdir,
    timeoutMs: config.timeoutMs,
  });
  let parsed = parseAgyJsonOutput(res.stdout);

  // If resuming a previous conversation fails (or produced an empty response after an error), retry fresh once.
  if (sessionState.agyConversationId && (!parsed.ok || res.exitCode !== 0 || !parsed.response.trim()) && !res.timedOut) {
    res = await runner(config.agyBin, buildArgs(''), {
      cwd: config.workdir,
      timeoutMs: config.timeoutMs,
    });
    parsed = parseAgyJsonOutput(res.stdout);
  }

  return {
    ok: !res.timedOut && res.exitCode === 0 && parsed.ok,
    timedOut: res.timedOut,
    conversationId: parsed.conversationId || sessionState.agyConversationId || '',
    responseText: parsed.response,
    error: res.timedOut
      ? `agy execution timed out after ${Math.round(config.timeoutMs / 1000)}s`
      : parsed.error || (res.exitCode !== 0 ? res.stderr.trim() || `agy exited with code ${res.exitCode}` : ''),
  };
}

export async function runOrcaTurn(event, sessionState, config, runner = spawnCommand) {
  const prompt = buildAgentPrompt(event, config.workerLabel);
  let orcaSessionId = sessionState.orcaSessionId || '';

  if (orcaSessionId) {
    const sendRes = await runner(config.orcaBin, ['agent', 'send', '--session', orcaSessionId, '--text', prompt, '--json'], {
      cwd: config.workdir,
      timeoutMs: 30_000,
    });
    if (sendRes.exitCode !== 0) {
      // Session no longer exists; fall through to launch a fresh one.
      orcaSessionId = '';
    }
  }

  if (!orcaSessionId) {
    const launchArgs = [
      'agent',
      'launch',
      '--agent',
      config.orcaAgent,
      '--prompt',
      prompt,
      '--json',
    ];
    if (config.orcaWorktree) launchArgs.push('--worktree', config.orcaWorktree);
    if (config.orcaModel) launchArgs.push('--model', config.orcaModel);
    const launchRes = await runner(config.orcaBin, launchArgs, {
      cwd: config.workdir,
      timeoutMs: 45_000,
    });
    if (launchRes.exitCode !== 0) {
      return {
        ok: false,
        timedOut: launchRes.timedOut,
        orcaSessionId: '',
        responseText: '',
        error: launchRes.stderr.trim() || `orca agent launch exited with code ${launchRes.exitCode}`,
      };
    }
    try {
      const parsed = JSON.parse(launchRes.stdout);
      orcaSessionId =
        parsed?.result?.sessionId || parsed?.result?.session?.id || parsed?.sessionId || '';
    } catch {
      orcaSessionId = '';
    }
  }

  if (orcaSessionId) {
    await runner(
      config.orcaBin,
      ['agent', 'wait', '--session', orcaSessionId, '--timeout-ms', String(config.timeoutMs), '--json'],
      { cwd: config.workdir, timeoutMs: config.timeoutMs + 10_000 },
    );
    const readRes = await runner(config.orcaBin, ['agent', 'read', '--session', orcaSessionId, '--json'], {
      cwd: config.workdir,
      timeoutMs: 15_000,
    });
    let responseText = '';
    try {
      const parsed = JSON.parse(readRes.stdout);
      responseText =
        parsed?.result?.lastMessage || parsed?.result?.text || parsed?.result?.content || '';
    } catch {
      responseText = readRes.stdout.trim();
    }
    return {
      ok: readRes.exitCode === 0,
      timedOut: readRes.timedOut,
      orcaSessionId,
      responseText: String(responseText ?? '').trim(),
      error: readRes.exitCode === 0 ? '' : readRes.stderr.trim(),
    };
  }

  return {
    ok: false,
    timedOut: false,
    orcaSessionId: '',
    responseText: '',
    error: 'failed to resolve Orca agent sessionId',
  };
}
