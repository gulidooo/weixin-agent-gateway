#!/usr/bin/env node
// Weixin Agent Gateway — Local Mac Reverse-WebSocket Daemon (agy / orca)
// Connects outbound to wss://<gateway>/ws/agent with Bearer BRIDGE_TOKEN,
// maintains heartbeat & sleep/wake recovery, executes agy/orca turns serially per session,
// and ensures a guaranteed fallback WeChat reply via /mcp if the agent did not call wechat_reply.
//
// Zero external dependencies. Requires Node.js >= 22.
import os from 'node:os';
import path from 'node:path';
import {
  LocalStateStore,
  isMessageStillPending,
  runAgyTurn,
  runOrcaTurn,
  sendFallbackWeChatReply,
} from './executors.mjs';

function parseBool(raw, fallback = false) {
  if (raw === undefined || raw === '') return fallback;
  return /^(1|true|yes|on)$/i.test(String(raw).trim());
}

function sanitizeId(raw) {
  return String(raw ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 64);
}

function loadConfig() {
  const gatewayUrl = (process.env.GATEWAY_URL || '').trim().replace(/\/+$/, '');
  const bridgeToken = (process.env.BRIDGE_TOKEN || '').trim();
  if (!gatewayUrl || !/^https?:\/\//.test(gatewayUrl)) {
    throw new Error('GATEWAY_URL is required (e.g. https://weixin-agent-gateway.<subdomain>.workers.dev)');
  }
  if (!bridgeToken || bridgeToken.length < 16) {
    throw new Error('BRIDGE_TOKEN is required');
  }

  const host = os.hostname().replace(/\.local$/i, '');
  const runtime = (process.env.WORKER_RUNTIME || 'agy').trim().toLowerCase();
  const workerId = sanitizeId(process.env.WORKER_ID || `${host}-${runtime}`) || `mac-${runtime}`;
  const workerLabel = (process.env.WORKER_LABEL || host).trim() || workerId;
  const priority = Number.isFinite(Number(process.env.WORKER_PRIORITY))
    ? Math.trunc(Number(process.env.WORKER_PRIORITY))
    : 100;

  return {
    gatewayUrl,
    wsUrl: gatewayUrl.replace(/^http/, 'ws') + '/ws/agent',
    bridgeToken,
    workerId,
    workerLabel,
    runtime,
    priority,
    workdir: process.env.WORKDIR || process.cwd(),
    agyBin: process.env.AGY_BIN || 'agy',
    agyModel: (process.env.AGY_MODEL || '').trim(),
    agyMode: (process.env.AGY_MODE || 'auto').trim(),
    agySkipPermissions: parseBool(process.env.AGY_SKIP_PERMISSIONS, false),
    orcaBin: process.env.ORCA_BIN || 'orca',
    orcaAgent: (process.env.ORCA_AGENT || 'claude').trim(),
    orcaWorktree: (process.env.ORCA_WORKTREE || '').trim(),
    orcaModel: (process.env.ORCA_MODEL || '').trim(),
    timeoutMs: Math.max(30_000, Number(process.env.AGENT_TIMEOUT_MS || 240_000)),
    fallbackReply: parseBool(process.env.FALLBACK_REPLY_ENABLED, true),
    stateFile:
      process.env.STATE_FILE ||
      path.join(os.homedir(), '.config', 'weixin-agent-daemon', `state-${workerId}.json`),
  };
}

function log(level, msg, extra) {
  const ts = new Date().toISOString();
  const suffix = extra ? ' ' + JSON.stringify(extra) : '';
  console.log(`[${ts}] [${level}] ${msg}${suffix}`);
}

async function main() {
  const config = loadConfig();
  const state = new LocalStateStore(config.stateFile);
  const sessionQueues = new Map();
  let ws = null;
  let shuttingDown = false;
  let reconnectDelayMs = 1000;
  let heartbeatIntervalMs = 25_000;
  let lastPongAt = Date.now();
  let heartbeatTimer = null;
  let reconnectTimer = null;
  let lastWatchdogTick = Date.now();

  const sendFrame = (obj) => {
    if (ws && ws.readyState === WebSocket.OPEN) {
      try {
        ws.send(JSON.stringify(obj));
        return true;
      } catch {
        return false;
      }
    }
    return false;
  };

  const clearTimers = () => {
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
  };

  const scheduleReconnect = (reason) => {
    if (shuttingDown) return;
    clearTimers();
    if (reconnectTimer) return;
    const jitter = Math.floor(Math.random() * 500);
    const delay = reconnectDelayMs + jitter;
    log('WARN', `Reconnecting in ${delay}ms`, { reason });
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connect();
    }, delay);
    reconnectDelayMs = Math.min(30_000, reconnectDelayMs * 2);
  };

  const startHeartbeat = () => {
    clearTimers();
    lastPongAt = Date.now();
    heartbeatTimer = setInterval(() => {
      if (!ws || ws.readyState !== WebSocket.OPEN) return;
      const silentMs = Date.now() - lastPongAt;
      if (silentMs > heartbeatIntervalMs * 2.5) {
        log('WARN', 'Heartbeat pong timeout — forcing reconnect', { silentMs });
        try {
          ws.close(4001, 'pong_timeout');
        } catch {
          // ignore
        }
        return;
      }
      sendFrame({ type: 'ping', ts: Date.now() });
    }, heartbeatIntervalMs);
  };

  // Sleep/wake detector: if the Mac slept and jumped clock by >15s, immediately probe the socket.
  const watchdog = setInterval(() => {
    const now = Date.now();
    const gap = now - lastWatchdogTick;
    lastWatchdogTick = now;
    if (gap > 15_000) {
      log('INFO', 'Clock jump detected (possible Mac wake from sleep), probing connection', { gapMs: gap });
      if (ws && ws.readyState === WebSocket.OPEN) {
        const probeSentAt = now;
        sendFrame({ type: 'ping', ts: probeSentAt });
        setTimeout(() => {
          if (lastPongAt < probeSentAt && ws && ws.readyState === WebSocket.OPEN) {
            log('WARN', 'Post-wake probe failed, forcing reconnect');
            try {
              ws.close(4002, 'wake_probe_failed');
            } catch {
              // ignore
            }
          }
        }, 5000);
      } else {
        reconnectDelayMs = 1000;
        scheduleReconnect('wake_from_sleep');
      }
    }
  }, 5000);
  watchdog.unref();

  const handleDispatch = (frame) => {
    const deliveryId = frame.deliveryId;
    const event = frame.event;
    const messageId = event?.messageId;
    const sessionId = event?.sessionId || 'default';

    if (!deliveryId || !messageId) {
      log('WARN', 'Malformed dispatch frame ignored');
      return;
    }

    // Immediate ack so the Durable Object knows this Mac accepted the job.
    sendFrame({ type: 'ack', deliveryId, messageId });

    if (state.hasProcessed(messageId)) {
      log('INFO', 'Duplicate messageId skipped', { messageId, sessionId });
      sendFrame({ type: 'result', deliveryId, messageId, ok: true, repliedViaMcp: true });
      return;
    }

    // Serialize turns within the same sessionId while allowing independent sessions concurrently.
    const prev = sessionQueues.get(sessionId) ?? Promise.resolve();
    const next = prev
      .catch(() => {})
      .then(async () => {
        log('INFO', 'Executing dispatched message', {
          messageId,
          sessionId,
          runtime: config.runtime,
          textPreview: String(event.text || '').slice(0, 60),
        });

        const sessionState = state.getSession(sessionId);
        let outcome;
        if (config.runtime === 'orca') {
          outcome = await runOrcaTurn(event, sessionState, config);
          if (outcome.orcaSessionId) {
            state.updateSession(sessionId, { orcaSessionId: outcome.orcaSessionId });
          }
        } else {
          outcome = await runAgyTurn(event, sessionState, config);
          if (outcome.conversationId) {
            state.updateSession(sessionId, { agyConversationId: outcome.conversationId });
          }
        }

        let repliedViaMcp = false;
        if (config.fallbackReply) {
          try {
            const stillPending = await isMessageStillPending(
              config.gatewayUrl,
              config.bridgeToken,
              messageId,
            );
            repliedViaMcp = !stillPending;

            if (stillPending) {
              const fallbackText =
                outcome.ok && outcome.responseText
                  ? outcome.responseText
                  : `[本地节点 ${config.workerLabel} 执行失败] ${outcome.error || '未返回有效内容，请稍后重试或发送 /route grok 切换云端。'}`;
              const parts = await sendFallbackWeChatReply(
                config.gatewayUrl,
                config.bridgeToken,
                messageId,
                fallbackText,
              );
              log('INFO', 'Delivered fallback reply via gateway MCP', { messageId, parts, ok: outcome.ok });
            }
          } catch (err) {
            log('ERROR', 'Fallback reply check/send failed', {
              messageId,
              error: err instanceof Error ? err.message : String(err),
            });
          }
        }

        if (outcome.ok) {
          state.markProcessed(messageId);
        }

        sendFrame({
          type: 'result',
          deliveryId,
          messageId,
          ok: outcome.ok,
          repliedViaMcp,
          ...(outcome.error ? { error: outcome.error.slice(0, 300) } : {}),
        });
        log(outcome.ok ? 'INFO' : 'ERROR', 'Turn finished', {
          messageId,
          ok: outcome.ok,
          repliedViaMcp,
          error: outcome.error || undefined,
        });
      });

    sessionQueues.set(sessionId, next);
    next.finally(() => {
      if (sessionQueues.get(sessionId) === next) {
        sessionQueues.delete(sessionId);
      }
    });
  };

  const connect = () => {
    if (shuttingDown) return;
    log('INFO', 'Connecting to gateway WebSocket', {
      wsUrl: config.wsUrl,
      workerId: config.workerId,
      runtime: config.runtime,
      priority: config.priority,
      label: config.workerLabel,
    });

    const socket = new WebSocket(config.wsUrl, {
      headers: {
        Authorization: `Bearer ${config.bridgeToken}`,
        'X-Worker-Id': config.workerId,
        'X-Worker-Runtime': config.runtime,
        'X-Worker-Priority': String(config.priority),
        'X-Worker-Label': config.workerLabel,
      },
    });
    ws = socket;

    socket.addEventListener('open', () => {
      if (ws !== socket) return;
      reconnectDelayMs = 1000;
      lastPongAt = Date.now();
      log('INFO', 'WebSocket connected');
      startHeartbeat();
    });

    socket.addEventListener('message', (ev) => {
      if (ws !== socket) return;
      let frame;
      try {
        frame = JSON.parse(typeof ev.data === 'string' ? ev.data : String(ev.data));
      } catch {
        return;
      }
      if (!frame || typeof frame !== 'object') return;

      switch (frame.type) {
        case 'welcome':
          lastPongAt = Date.now();
          if (typeof frame.heartbeatIntervalMs === 'number' && frame.heartbeatIntervalMs >= 5000) {
            heartbeatIntervalMs = frame.heartbeatIntervalMs;
            startHeartbeat();
          }
          log('INFO', 'Registered with gateway', {
            workerId: frame.workerId,
            runtime: frame.runtime,
            priority: frame.priority,
            heartbeatIntervalMs,
          });
          break;
        case 'pong':
          lastPongAt = Date.now();
          break;
        case 'dispatch':
          lastPongAt = Date.now();
          handleDispatch(frame);
          break;
        default:
          break;
      }
    });

    socket.addEventListener('close', (ev) => {
      if (ws !== socket) return;
      ws = null;
      log('WARN', 'WebSocket closed', { code: ev.code, reason: ev.reason || '' });
      // Code 4000 means another instance with the same workerId replaced us; back off longer.
      if (ev.code === 4000) {
        reconnectDelayMs = Math.max(reconnectDelayMs, 10_000);
      }
      scheduleReconnect(`close_${ev.code}`);
    });

    socket.addEventListener('error', () => {
      if (ws !== socket) return;
      log('ERROR', 'WebSocket transport error');
    });
  };

  const shutdown = (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    log('INFO', `Received ${signal}, shutting down`);
    clearTimers();
    if (reconnectTimer) clearTimeout(reconnectTimer);
    try {
      ws?.close(1000, 'daemon_shutdown');
    } catch {
      // ignore
    }
    process.exit(0);
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));

  connect();
}

main().catch((err) => {
  console.error('[FATAL]', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
