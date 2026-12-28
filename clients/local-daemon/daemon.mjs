#!/usr/bin/env node
// Weixin Agent Gateway — Local Mac Reverse-WebSocket Daemon (agy / orca)
// Connects outbound immediately to wss://<gateway>/ws/agent, probes readiness/models/workspaces in parallel,
// isolates local workspaces safely, injects cross-device context with 0ms fast-path skip,
// cleans Markdown + redacts secrets before replying, and supports 30s progress hints & `stop` cancellation.
//
// Zero external dependencies. Requires Node.js >= 22.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  LocalStateStore,
  analyzeReplyPresentation,
  appendSourceFooter,
  buildWeChatSummary,
  callGatewayMcpTool,
  createGatewayReaderDoc,
  discoverLocalWorkspaces,
  downloadInboundAttachments,
  extractAndStripMediaDirectives,
  extractAndStripTitle,
  getHarnessAdapter,
  isAutoSessionName,
  isMessageStillPending,
  maybeFetchCrossDeviceContext,
  redactSecrets,
  resolveWorkspaceDir,
  sendFallbackWeChatReply,
  sendWeChatFile,
  sendWeChatImage,
  shortModelTag,
} from './executors.mjs';
import { handleDaemonRpc } from './rpc-handlers.mjs';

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
    workspacesSpec: (process.env.WORKSPACES || '').trim(),
    workspaceExclude: process.env.WORKSPACE_EXCLUDE,
    workspaceRefreshMs: Math.max(30_000, Number(process.env.WORKSPACE_REFRESH_MS || 300_000)),
    agyBin: process.env.AGY_BIN || 'agy',
    agyModel: (process.env.AGY_MODEL || '').trim(),
    agyMode: (process.env.AGY_MODE || 'auto').trim(),
    agySandbox: parseBool(process.env.AGY_SANDBOX, false),
    agySkipPermissions: parseBool(process.env.AGY_SKIP_PERMISSIONS, false),
    codexBin: process.env.CODEX_BIN || 'codex',
    codexModel: (process.env.CODEX_MODEL || '').trim(),
    codexEffort: (process.env.CODEX_EFFORT || '').trim().toLowerCase(),
    codexSandbox: (process.env.CODEX_SANDBOX || 'workspace-write').trim(),
    piBin: process.env.PI_BIN || 'pi',
    piModel: (process.env.PI_MODEL || '').trim(),
    piEffort: (process.env.PI_EFFORT || '').trim().toLowerCase(),
    orcaBin: process.env.ORCA_BIN || 'orca',
    orcaAgent: (process.env.ORCA_AGENT || 'claude').trim(),
    orcaWorktree: (process.env.ORCA_WORKTREE || '').trim(),
    orcaModel: (process.env.ORCA_MODEL || '').trim(),
    idleTimeoutMs: Math.max(30_000, Number(process.env.AGENT_IDLE_TIMEOUT_MS || 300_000)),
    maxDurationMs: Math.max(60_000, Number(process.env.AGENT_MAX_DURATION_MS || 3_600_000)),
    timeoutMs: Math.max(60_000, Number(process.env.AGENT_MAX_DURATION_MS || process.env.AGENT_TIMEOUT_MS || 3_600_000)),
    progressHintMs: Math.max(0, Number(process.env.PROGRESS_HINT_MS || 300_000)),
    typingKeepAliveMs: Math.max(3_000, Number(process.env.TYPING_KEEPALIVE_MS || 5_000)),
    readinessRefreshMs: Math.max(60_000, Number(process.env.READINESS_REFRESH_MS || 86_400_000)),
    fallbackReply: parseBool(process.env.FALLBACK_REPLY_ENABLED, true),
    showNodeFooter: parseBool(process.env.SHOW_NODE_FOOTER, true),
    defaultViewMode: (process.env.DEFAULT_VIEW_MODE || 'auto').trim().toLowerCase(),
    readerThresholdChars: Math.max(50, Number(process.env.READER_THRESHOLD_CHARS || process.env.CARD_THRESHOLD_CHARS || 200)),
    debugLogText: parseBool(process.env.DEBUG_LOG_TEXT, false),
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
  const activeControllers = new Map(); // sessionId -> AbortController
  let ws = null;
  let shuttingDown = false;
  let reconnectDelayMs = 1000;
  let heartbeatIntervalMs = 25_000;
  let lastPongAt = Date.now();
  let heartbeatTimer = null;
  let reconnectTimer = null;
  let lastWatchdogTick = Date.now();

  const harness = getHarnessAdapter(config.runtime);
  const scanWorkspaces = () =>
    discoverLocalWorkspaces(config.workdir, config.workspacesSpec, {
      excludeSpec: config.workspaceExclude,
    });
  let workspaceCatalog = scanWorkspaces();
  let capabilities = {
    ready: !harness.probesReadiness,
    reason: harness.probesReadiness ? '启动探活中...' : '',
    supportsModel: harness.capabilities.supportsModel,
    supportsEffort: harness.capabilities.supportsEffort,
    supportsWorkspace: harness.capabilities.supportsWorkspace,
    defaultModel: '',
    defaultEffort: '',
    models: [],
    efforts: [],
    workspaces: workspaceCatalog.map((w) => ({ name: w.name, label: w.label })),
  };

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

  const configuredDefaultModel = () =>
    harness.configuredModel(config) || capabilities.defaultModel || capabilities.models[0]?.id || '';

  const configuredDefaultEffort = () =>
    harness.configuredEffort(config) || capabilities.defaultEffort || capabilities.efforts[0]?.id || '';

  const publishCapabilities = () => {
    sendFrame({
      type: 'capabilities',
      ready: capabilities.ready,
      reason: capabilities.reason,
      supportsModel: capabilities.supportsModel,
      supportsEffort: capabilities.supportsEffort,
      supportsWorkspace: capabilities.supportsWorkspace,
      defaultModel: configuredDefaultModel(),
      defaultEffort: configuredDefaultEffort(),
      defaultWorkspace: workspaceCatalog[0]?.name || path.basename(path.resolve(config.workdir)) || 'workspace',
      models: capabilities.models,
      efforts: capabilities.efforts,
      workspaces: capabilities.workspaces,
    });
  };

  const refreshReadiness = async () => {
    workspaceCatalog = scanWorkspaces();
    const wsSummaries = workspaceCatalog.map((w) => ({ name: w.name, label: w.label }));

    if (!harness.probesReadiness) {
      capabilities = { ...capabilities, ready: true, reason: '', workspaces: wsSummaries };
      publishCapabilities();
      return;
    }

    try {
      const next = await harness.probe(config);
      capabilities = {
        ...capabilities,
        ready: next.ready,
        reason: next.reason,
        defaultModel: next.defaultModel || '',
        defaultEffort: next.defaultEffort || '',
        models: next.models || [],
        efforts: next.efforts || [],
        workspaces: wsSummaries,
      };
      if (config.runtime === 'codex') {
        if (next.defaultModel) config.codexDefaultModel = next.defaultModel;
        if (next.defaultEffort) config.codexDefaultEffort = next.defaultEffort;
      } else if (config.runtime === 'pi') {
        if (next.defaultModel) config.piDefaultModel = next.defaultModel;
        if (next.defaultEffort) config.piDefaultEffort = next.defaultEffort;
      }
      log(next.ready ? 'INFO' : 'WARN', 'Readiness probe completed', {
        runtime: config.runtime,
        ready: next.ready,
        reason: next.reason || undefined,
        modelCount: capabilities.models.length,
        effortCount: capabilities.efforts.length,
        workspaceCount: wsSummaries.length,
      });
      publishCapabilities();
    } catch (err) {
      log('WARN', 'Readiness probe failed', { runtime: config.runtime, error: err instanceof Error ? err.message : String(err) });
    }
  };

  // Run readiness probe asynchronously in parallel with instant WS connect!
  void refreshReadiness();
  const readinessTimer = setInterval(() => {
    void refreshReadiness();
  }, config.readinessRefreshMs);
  readinessTimer.unref();

  // Lightweight periodic local workspace sync (picks up newly opened Antigravity projects automatically)
  const workspaceTimer = setInterval(() => {
    const nextCatalog = scanWorkspaces();
    const nextSummaries = nextCatalog.map((w) => ({ name: w.name, label: w.label }));
    const prevKey = JSON.stringify(capabilities.workspaces || []);
    const nextKey = JSON.stringify(nextSummaries);
    workspaceCatalog = nextCatalog;
    if (prevKey !== nextKey) {
      capabilities = { ...capabilities, workspaces: nextSummaries };
      log('INFO', 'Local workspace catalog changed, publishing update', { count: nextSummaries.length });
      publishCapabilities();
    }
  }, config.workspaceRefreshMs);
  workspaceTimer.unref();

  let lastDarkWakeCheckAt = 0;
  let lastDarkWakeResult = false;
  const isMacDarkWake = () => {
    if (process.platform !== 'darwin') return false;
    const now = Date.now();
    if (now - lastDarkWakeCheckAt < 3000) return lastDarkWakeResult;
    lastDarkWakeCheckAt = now;
    try {
      const out = execFileSync('/usr/bin/pmset', ['-g', 'powerstate', 'IOPMrootDomain'], {
        timeout: 600,
        encoding: 'utf8',
      });
      const match = /IOPMrootDomain\s+(\d+)/.exec(out);
      if (match) {
        const currentState = Number(match[1]);
        // State 4 = full wake (ON, including clamshell with external monitor); <4 = DarkWake / Sleep.
        lastDarkWakeResult = Number.isFinite(currentState) && currentState < 4;
        return lastDarkWakeResult;
      }
    } catch {
      // Fail open if pmset is unavailable.
    }
    lastDarkWakeResult = false;
    return false;
  };

  const sleepAbortedControllers = new WeakSet();
  let connectTimer = null;

  const clearTimers = () => {
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
    if (connectTimer) {
      clearTimeout(connectTimer);
      connectTimer = null;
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

  /**
   * Immediately detaches a dead/half-open WebSocket and schedules reconnect without waiting
   * for a TCP close handshake that may never fire after macOS sleep.
   */
  const forceReconnect = (reason, code = 4001) => {
    const old = ws;
    ws = null;
    clearTimers();
    if (old) {
      try {
        old.close(code, reason);
      } catch {
        // ignore
      }
    }
    reconnectDelayMs = 1000;
    scheduleReconnect(reason);
  };

  const startHeartbeat = () => {
    clearTimers();
    lastPongAt = Date.now();
    heartbeatTimer = setInterval(() => {
      if (!ws || ws.readyState !== WebSocket.OPEN) return;
      const silentMs = Date.now() - lastPongAt;
      if (silentMs > heartbeatIntervalMs * 2.5) {
        log('WARN', 'Heartbeat pong timeout — forcing reconnect', { silentMs });
        forceReconnect('pong_timeout', 4001);
        return;
      }
      sendFrame({ type: 'ping', ts: Date.now() });
    }, heartbeatIntervalMs);
  };

  // Sleep/wake detector: if the Mac slept and jumped clock by >15s, immediately probe the socket,
  // and if it slept for >45s mid-task, abort frozen turns so the gateway fails over cleanly.
  const watchdog = setInterval(() => {
    const now = Date.now();
    const gap = now - lastWatchdogTick;
    lastWatchdogTick = now;
    if (gap > 15_000) {
      log('INFO', 'Clock jump detected (possible Mac wake from sleep), probing connection', { gapMs: gap });
      if (gap > 45_000 && activeControllers.size > 0) {
        log('WARN', 'Mac slept during active turn(s) — aborting frozen execution', {
          gapMs: gap,
          activeSessions: activeControllers.size,
        });
        for (const controller of activeControllers.values()) {
          sleepAbortedControllers.add(controller);
          controller.abort();
        }
      }
      if (ws && ws.readyState === WebSocket.OPEN) {
        const probeSentAt = now;
        const probedSocket = ws;
        sendFrame({ type: 'ping', ts: probeSentAt });
        setTimeout(() => {
          if (ws === probedSocket && lastPongAt < probeSentAt) {
            log('WARN', 'Post-wake probe failed, forcing reconnect');
            forceReconnect('wake_probe_failed', 4002);
          }
        }, 4000);
      } else {
        forceReconnect('wake_from_sleep', 4002);
      }
    }
  }, 5000);
  watchdog.unref();

  const handleCancel = (frame) => {
    const sessionId = typeof frame.sessionId === 'string' && frame.sessionId ? frame.sessionId : 'default';
    const controller = activeControllers.get(sessionId);
    if (controller) {
      log('WARN', 'Cancelling active turn on user request', { sessionId });
      controller.abort();
    } else {
      log('INFO', 'Cancel received but no active turn running for session', { sessionId });
    }
  };

  const handleDispatch = (frame) => {
    const deliveryId = frame.deliveryId;
    const event = frame.event;
    const messageId = event?.messageId;
    const sessionId = event?.sessionId || 'default';

    if (!deliveryId || !messageId) {
      log('WARN', 'Malformed dispatch frame ignored');
      return;
    }

    if (isMacDarkWake()) {
      log('WARN', 'Rejecting dispatch because Mac is in lid-closed DarkWake/sleep', { messageId });
      sendFrame({ type: 'nack', deliveryId, messageId, reason: 'mac_sleeping_darkwake' });
      return;
    }

    if (!capabilities.ready) {
      log('WARN', 'Rejecting dispatch because local runtime is not ready', {
        messageId,
        reason: capabilities.reason,
      });
      sendFrame({ type: 'nack', deliveryId, messageId, reason: capabilities.reason || 'not_ready' });
      return;
    }

    // Strict workspace affinity check: never silently fall back to root workdir if an explicit workspace is missing on this Mac.
    const requestedWs = typeof event?.workspace === 'string' ? event.workspace.trim() : '';
    if (requestedWs) {
      let checkWs = resolveWorkspaceDir(requestedWs, workspaceCatalog, config.workdir);
      if (!checkWs.found) {
        // Re-scan once in case the directory was just created or opened in Antigravity
        workspaceCatalog = scanWorkspaces();
        checkWs = resolveWorkspaceDir(requestedWs, workspaceCatalog, config.workdir);
      }
      if (!checkWs.found) {
        log('WARN', 'Rejecting dispatch because requested workspace does not exist on this Mac', {
          messageId,
          workspace: requestedWs,
        });
        sendFrame({ type: 'nack', deliveryId, messageId, reason: `workspace_not_found:${requestedWs}` });
        return;
      }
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
        const resolvedWs = resolveWorkspaceDir(event.workspace, workspaceCatalog, config.workdir);
        const stateKey = `${sessionId}::${resolvedWs.name}`;
        const rawText = String(event.text || '');

        log('INFO', 'Executing dispatched message', {
          messageId,
          sessionId,
          runtime: config.runtime,
          model: event.model || config.agyModel || 'default',
          workspace: resolvedWs.name,
          textLen: rawText.length,
          ...(config.debugLogText ? { textPreview: rawText.slice(0, 60) } : {}),
        });

        const isDefaultWorkspace = resolvedWs.name === (workspaceCatalog[0]?.name || path.basename(path.resolve(config.workdir)));
        const localSession = state.getSession(stateKey, isDefaultWorkspace ? sessionId : '');
        const cloudConvId =
          event.workerSessions && typeof event.workerSessions === 'object'
            ? event.workerSessions[`${config.workerId}::${resolvedWs.name}`]
            : '';
        const sessionState =
          !localSession[harness.sessionField] && cloudConvId
            ? { ...localSession, [harness.sessionField]: cloudConvId }
            : localSession;
        const { contextBlock, gatewayCount, fetched } = await maybeFetchCrossDeviceContext(
          config.gatewayUrl,
          config.bridgeToken,
          sessionId,
          messageId,
          sessionState,
          fetch,
          event.sessionMessageCount,
        );
        if (contextBlock) {
          log('INFO', 'Injected cross-device context snapshot', {
            messageId,
            sessionId,
            chars: contextBlock.length,
            fetched,
          });
        }

        const controller = new AbortController();
        activeControllers.set(sessionId, controller);

        const startedAt = Date.now();
        const effectiveModel = event.model || configuredDefaultModel() || 'default';
        let liveStatus = {
          currentStep: '正在分析问题',
          stepCount: 0,
          completedSteps: [],
        };
        const liveLogs = [{ ts: startedAt, text: `任务已接入 ${config.workerLabel}（工作区：${resolvedWs.name} · 模型：${effectiveModel}）` }];
        const appendLiveLog = (text) => {
          const clean = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 220);
          if (!clean) return;
          const prev = liveLogs[liveLogs.length - 1];
          if (prev && prev.text === clean) return;
          liveLogs.push({ ts: Date.now(), text: clean });
          if (liveLogs.length > 30) liveLogs.splice(0, liveLogs.length - 30);
        };

        const pushLiveStatus = () => {
          if (controller.signal.aborted) return;
          sendFrame({
            type: 'status',
            deliveryId,
            sessionId,
            messageId,
            workspace: resolvedWs.name,
            model: effectiveModel,
            currentStep: liveStatus.currentStep,
            stepCount: liveStatus.stepCount,
            completedSteps: liveStatus.completedSteps,
            liveLogs: liveLogs.slice(-30),
            startedAt,
            typing: true,
          });
        };

        pushLiveStatus();
        const typingTimer = setInterval(pushLiveStatus, config.typingKeepAliveMs);
        typingTimer.unref();

        const progressTimer =
          config.progressHintMs > 0
            ? setInterval(() => {
                if (!controller.signal.aborted) {
                  const elapsedMin = Math.max(1, Math.round((Date.now() - startedAt) / 60_000));
                  sendFrame({
                    type: 'progress',
                    deliveryId,
                    messageId,
                    text: `仍在本地节点（${config.workerLabel} · ${resolvedWs.name}）处理中（已用时 ${elapsedMin} 分钟），当前步骤：${liveStatus.currentStep}。发送 /ps 可查看详细进度，发送 /stop 可立即中断。`,
                  });
                }
              }, config.progressHintMs)
            : null;
        if (progressTimer) progressTimer.unref();

        // Pre-download incoming WeChat attachments (images/files) so EVERY harness (codex -i, pi @file, agy) sees them natively.
        let localAttachments = [];
        let inboxDir = '';
        if (event.hasAttachment && Array.isArray(event.attachments) && event.attachments.length > 0) {
          try {
            const dl = await downloadInboundAttachments(config.gatewayUrl, config.bridgeToken, event);
            localAttachments = dl.files;
            inboxDir = dl.inboxDir;
            if (localAttachments.length > 0) {
              log('INFO', 'Pre-downloaded inbound attachments for harness', {
                messageId,
                count: localAttachments.length,
                images: localAttachments.filter((a) => a.isImage).length,
              });
            }
          } catch (err) {
            log('WARN', 'Inbound attachment pre-download failed', {
              messageId,
              error: err instanceof Error ? err.message : String(err),
            });
          }
        }

        let outcome;
        try {
          outcome = await harness.runTurn(event, sessionState, config, undefined, {
            crossDeviceContext: contextBlock,
            signal: controller.signal,
            cwd: resolvedWs.path,
            workspaceName: resolvedWs.name,
            localAttachments,
            inboxDir,
            onStatus: (snapshot) => {
              liveStatus = snapshot;
              if (snapshot?.currentStep) appendLiveLog(snapshot.currentStep);
              pushLiveStatus();
            },
          });
          if (outcome.conversationId) {
            state.updateSession(stateKey, {
              [harness.sessionField]: outcome.conversationId,
              lastGatewayMessageCount: gatewayCount + 1,
            });
          }
        } finally {
          clearInterval(typingTimer);
          if (progressTimer) clearInterval(progressTimer);
          if (activeControllers.get(sessionId) === controller) {
            activeControllers.delete(sessionId);
          }
        }

        if (outcome.cancelled) {
          const slept = sleepAbortedControllers.has(controller);
          log(slept ? 'WARN' : 'INFO', slept ? 'Turn aborted due to Mac sleep' : 'Turn was cancelled by user', {
            messageId,
            sessionId,
          });
          sendFrame({
            type: 'result',
            deliveryId,
            sessionId,
            messageId,
            ok: false,
            repliedViaMcp: false,
            error: slept ? 'mac_slept' : 'cancelled',
          });
          return;
        }

        let repliedViaMcp = false;
        let deliveredParts = 0;
        const { text: strippedTitleText, title: extractedTitle } = extractAndStripTitle(outcome.responseText || '');
        const allowedMediaRoots = [
          resolvedWs.path,
          inboxDir,
          os.tmpdir(),
          '/tmp',
          path.join(os.homedir(), '.codex', 'generated_images'),
        ].filter(Boolean);
        const {
          text: strippedResponse,
          images: outboundImages,
          files: outboundFiles,
          rejected: rejectedMedia,
        } = extractAndStripMediaDirectives(strippedTitleText, allowedMediaRoots);
        if (rejectedMedia.length > 0) {
          log('WARN', 'Rejected outbound media directive(s)', { messageId, rejected: rejectedMedia });
        }
        if (config.fallbackReply) {
          try {
            // Deliver any universal [[SEND_IMAGE: ...]] / [[SEND_FILE: ...]] outputs natively to WeChat first
            let mediaDelivered = 0;
            for (const img of outboundImages) {
              if (img.size > 4 * 1024 * 1024) continue;
              try {
                liveStatus = { ...liveStatus, currentStep: '正在回传图片到微信' };
                pushLiveStatus();
                const b64 = readFileSync(img.path).toString('base64');
                await sendWeChatImage(config.gatewayUrl, config.bridgeToken, messageId, b64);
                mediaDelivered++;
                log('INFO', 'Delivered outbound image via [[SEND_IMAGE]] directive', { messageId, file: path.basename(img.path), size: img.size });
              } catch (err) {
                log('WARN', 'Failed to deliver outbound image directive', { messageId, error: err instanceof Error ? err.message : String(err) });
              }
            }
            for (const file of outboundFiles) {
              if (file.size > 2 * 1024 * 1024) continue;
              try {
                liveStatus = { ...liveStatus, currentStep: '正在回传文件到微信' };
                pushLiveStatus();
                const b64 = readFileSync(file.path).toString('base64');
                await sendWeChatFile(config.gatewayUrl, config.bridgeToken, messageId, path.basename(file.path), b64);
                mediaDelivered++;
                log('INFO', 'Delivered outbound file via [[SEND_FILE]] directive', { messageId, file: path.basename(file.path), size: file.size });
              } catch (err) {
                log('WARN', 'Failed to deliver outbound file directive', { messageId, error: err instanceof Error ? err.message : String(err) });
              }
            }

            const safeMarkdown = redactSecrets(strippedResponse, [config.bridgeToken]);
            const effectiveViewMode = event.viewMode || config.defaultViewMode || 'auto';
            const pres = analyzeReplyPresentation(safeMarkdown, effectiveViewMode, config.readerThresholdChars);
            const modelUsed = outcome.modelUsed || event.model || configuredDefaultModel() || 'default';
            const workspaceUsed = outcome.workspaceUsed || resolvedWs.name;
            const docTitle =
              extractedTitle ||
              (isAutoSessionName(event.sessionName) ? 'AI 分析报告' : event.sessionName) ||
              'AI 分析报告';

            if (outcome.ok && pres.plainText) {
              let readerUrl = '';
              if (pres.shouldUseReader) {
                try {
                  const created = await createGatewayReaderDoc(config.gatewayUrl, config.bridgeToken, {
                    title: docTitle,
                    markdown: safeMarkdown,
                    meta: {
                      sessionId,
                      sessionName: extractedTitle || event.sessionName || 'default',
                      workerLabel: config.workerLabel,
                      model: shortModelTag(modelUsed),
                      workspace: workspaceUsed,
                    },
                  });
                  readerUrl = created?.url || '';
                } catch (err) {
                  log('WARN', 'Reader doc creation failed, falling back to formatted text', {
                    messageId,
                    error: err instanceof Error ? err.message : String(err),
                  });
                }
              }

              const textPayload = readerUrl
                ? [
                    buildWeChatSummary(safeMarkdown, 260, 5),
                    `📖 完整排版（表格排序/导出CSV/复制代码）：${readerUrl}`,
                  ]
                    .filter(Boolean)
                    .join('\n\n')
                : pres.plainText;

              const withFooter = appendSourceFooter(textPayload, {
                workerLabel: config.workerLabel,
                model: modelUsed,
                effort: outcome.effortUsed || '',
                workspace: workspaceUsed,
                enabled: config.showNodeFooter,
              });
              const parts = await sendFallbackWeChatReply(
                config.gatewayUrl,
                config.bridgeToken,
                messageId,
                withFooter,
                fetch,
                [config.bridgeToken],
              );
              deliveredParts = parts;
              log('INFO', 'Delivered reply via gateway MCP', {
                messageId,
                parts,
                mode: readerUrl ? 'reader_summary' : 'clean_text',
                ok: true,
              });
            } else if (outcome.ok && mediaDelivered > 0) {
              repliedViaMcp = true;
              deliveredParts = mediaDelivered;
            } else {
              const stillPending = await isMessageStillPending(
                config.gatewayUrl,
                config.bridgeToken,
                messageId,
              );
              repliedViaMcp = !stillPending;
              if (stillPending) {
                const fallbackText = `[本地节点 ${config.workerLabel} 执行失败] ${outcome.error || '未返回有效内容，请稍后重试或发送 /route 1 切换云端。'}`;
                const parts = await sendFallbackWeChatReply(
                  config.gatewayUrl,
                  config.bridgeToken,
                  messageId,
                  fallbackText,
                  fetch,
                  [config.bridgeToken],
                );
                deliveredParts = parts;
                log('INFO', 'Delivered error fallback reply via gateway MCP', { messageId, parts, ok: false });
              }
            }
          } catch (err) {
            log('ERROR', 'Reply delivery failed', {
              messageId,
              error: err instanceof Error ? err.message : String(err),
            });
          }
        }

        if (deliveredParts > 1) {
          state.updateSession(stateKey, {
            lastGatewayMessageCount: gatewayCount + deliveredParts,
          });
        }

        if (outcome.ok && extractedTitle && isAutoSessionName(event.sessionName)) {
          try {
            await callGatewayMcpTool(config.gatewayUrl, config.bridgeToken, 'ctx_rename', {
              session_id: sessionId,
              name: extractedTitle,
            });
            log('INFO', 'Auto-renamed session from model title', {
              messageId,
              sessionId,
              titleLen: extractedTitle.length,
            });
          } catch (err) {
            log('WARN', 'Auto-rename session failed', {
              messageId,
              sessionId,
              error: err instanceof Error ? err.message : String(err),
            });
          }
        }

        if (outcome.ok) {
          state.markProcessed(messageId);
        }

        const externalConvId = outcome.conversationId || outcome.orcaSessionId || '';
        const sanitizedError = outcome.error
          ? redactSecrets(String(outcome.error), [config.bridgeToken])
              .replace(/\s+/g, ' ')
              .trim()
              .slice(0, 180)
          : '';
        sendFrame({
          type: 'result',
          deliveryId,
          sessionId,
          messageId,
          ok: outcome.ok,
          repliedViaMcp,
          workspace: resolvedWs.name,
          ...(externalConvId ? { conversationId: externalConvId } : {}),
          ...(sanitizedError ? { error: sanitizedError } : {}),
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
      ready: capabilities.ready,
    });

    const socket = new WebSocket(config.wsUrl, {
      headers: {
        Authorization: `Bearer ${config.bridgeToken}`,
        'X-Worker-Id': config.workerId,
        'X-Worker-Runtime': config.runtime,
        'X-Worker-Priority': String(config.priority),
        'X-Worker-Label': config.workerLabel,
        'X-Worker-Ready': String(capabilities.ready),
      },
    });
    ws = socket;
    if (connectTimer) clearTimeout(connectTimer);
    connectTimer = setTimeout(() => {
      if (ws === socket && socket.readyState === WebSocket.CONNECTING) {
        log('WARN', 'WebSocket connect handshake timed out — forcing reconnect');
        forceReconnect('connect_timeout', 4003);
      }
    }, 12_000);

    socket.addEventListener('open', () => {
      if (ws !== socket) return;
      if (connectTimer) {
        clearTimeout(connectTimer);
        connectTimer = null;
      }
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
          publishCapabilities();
          log('INFO', 'Registered with gateway', {
            workerId: frame.workerId,
            runtime: frame.runtime,
            priority: frame.priority,
            ready: capabilities.ready,
            modelCount: capabilities.models.length,
            workspaceCount: capabilities.workspaces.length,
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
        case 'cancel':
          lastPongAt = Date.now();
          handleCancel(frame);
          break;
        case 'rpc':
          lastPongAt = Date.now();
          (async () => {
            const rpcStarted = Date.now();
            log('INFO', 'RPC received', { rpcId: frame.rpcId, method: frame.method });
            try {
              const data = await handleDaemonRpc(frame, { config, harness, capabilities });
              sendFrame({ type: 'rpc_result', rpcId: frame.rpcId, ok: true, data });
              log('INFO', 'RPC completed', { rpcId: frame.rpcId, method: frame.method, ms: Date.now() - rpcStarted });
            } catch (err) {
              const errMsg = redactSecrets(err instanceof Error ? err.message : String(err), [config.bridgeToken]).slice(0, 260);
              sendFrame({
                type: 'rpc_result',
                rpcId: frame.rpcId,
                ok: false,
                error: errMsg,
              });
              log('WARN', 'RPC failed', { rpcId: frame.rpcId, method: frame.method, ms: Date.now() - rpcStarted, error: errMsg });
            }
          })();
          break;
        default:
          break;
      }
    });

    socket.addEventListener('close', (ev) => {
      if (ws !== socket) return;
      ws = null;
      log('WARN', 'WebSocket closed', { code: ev.code, reason: ev.reason || '' });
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
    clearInterval(readinessTimer);
    if (reconnectTimer) clearTimeout(reconnectTimer);
    for (const c of activeControllers.values()) c.abort();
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
