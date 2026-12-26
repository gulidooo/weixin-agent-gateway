// Minimal Sandboxed bidirectional WebSocket RPC handlers for local-daemon:
// - prompt_enhance: ephemeral prompt refinement via local harness (sandboxed for family)
// - tenant_turn: OS/CLI-isolated Family tenant chat turn (always inside ~/.weixin-agent-gateway/family-sandbox)

import { mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { downloadInboundAttachments, redactSecrets, resolveWorkspaceDir } from './executors.mjs';

function ensureFamilySandboxDir() {
  const dir = path.join(os.homedir(), '.weixin-agent-gateway', 'family-sandbox');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

function promptContainsBlockedPath(text, blockedPaths) {
  const norm = String(text || '').replace(/\\/g, '/').toLowerCase();
  const segments = norm.split(/[\/\s"'`「」【】()（）,，;；:：]+/).filter(Boolean);
  for (const rawRule of blockedPaths || []) {
    const rule = String(rawRule || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').toLowerCase();
    if (!rule) continue;
    if (rule.includes('/')) {
      if (norm.includes(rule)) return rule;
    } else if (segments.includes(rule) || norm.includes(`/${rule}/`) || norm.endsWith(`/${rule}`)) {
      return rule;
    }
  }
  return '';
}

export async function handleDaemonRpc(frame, ctx) {
  const { method, params = {} } = frame;
  const { config, harness, capabilities } = ctx;
  const workspaces = capabilities.workspaces || [];

  switch (method) {
    case 'prompt_enhance': {
      const metaPrompt = String(params.metaPrompt || '').trim();
      if (!metaPrompt) throw new Error('metaPrompt is required');
      const sandboxedTenant = params.sandboxedTenant === true;
      const blockedPaths = Array.isArray(params.blockedPaths)
        ? params.blockedPaths.filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim())
        : [];
      if (sandboxedTenant && blockedPaths.length > 0) {
        const hit = promptContainsBlockedPath(metaPrompt, blockedPaths);
        if (hit) throw new Error(`安全围栏已拦截对受保护路径「${hit}」的请求`);
      }
      const ws = sandboxedTenant
        ? { name: 'family-sandbox', path: ensureFamilySandboxDir() }
        : resolveWorkspaceDir(String(params.workspace || ''), workspaces, config.workdir);
      const startedAt = Date.now();
      const ephemeralEvent = {
        messageId: `rpc-pe-${Date.now()}`,
        sessionId: `ephemeral-pe-${Date.now()}`,
        sessionName: 'prompt-enhance',
        text: metaPrompt,
        _rawPrompt: metaPrompt,
        model: typeof params.model === 'string' && params.model.trim() ? params.model.trim() : '',
        effort: config.runtime === 'codex' ? 'low' : '',
        workspace: ws.name,
        hasAttachment: false,
        attachments: [],
      };
      const outcome = await harness.runTurn(
        ephemeralEvent,
        {},
        { ...config, execTimeoutMs: Math.min(config.execTimeoutMs || 150_000, 120_000) },
        undefined,
        {
          cwd: ws.path,
          workspaceName: ws.name,
          localAttachments: [],
          sandboxedTenant,
        },
      );
      if (!outcome.ok || !outcome.replyText) {
        throw new Error(outcome.error || '提示词增强未返回结果');
      }
      return {
        rawText: redactSecrets(outcome.replyText, [config.bridgeToken]),
        model: outcome.modelUsed || config.workerLabel,
        workerLabel: config.workerLabel,
        runtime: config.runtime,
        latencyMs: Date.now() - startedAt,
      };
    }

    case 'tenant_turn': {
      const prompt = String(params.prompt || '').trim();
      if (!prompt) throw new Error('prompt is required');
      const blockedPaths = Array.isArray(params.blockedPaths)
        ? params.blockedPaths.filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim())
        : ['inote/personal', 'personal', '.env', '.ssh'];
      // HARD OS-LEVEL ISOLATION: Family turns NEVER enter Owner's workspace or iNote!
      const sandboxDir = ensureFamilySandboxDir();
      const startedAt = Date.now();
      const rawAtts = Array.isArray(params.attachments) ? params.attachments : [];
      const eventForDl = {
        messageId: `tenant-${Date.now()}`,
        hasAttachment: rawAtts.length > 0,
        attachments: rawAtts,
      };
      let localAttachments = [];
      let inboxDir = '';
      if (rawAtts.length > 0) {
        try {
          const dl = await downloadInboundAttachments(config.gatewayUrl, config.bridgeToken, eventForDl);
          localAttachments = dl.files;
          inboxDir = dl.inboxDir;
        } catch {
          // Best-effort attachment download
        }
      }
      const attHint =
        localAttachments.length > 0
          ? `\n\n【用户随本条消息附带的本地临时文件（只读查看）】\n${localAttachments.map((f, i) => `${i + 1}. ${f.name} -> ${f.path}`).join('\n')}`
          : '';
      const rawPrompt = `${prompt}${attHint}`;
      const ephemeralEvent = {
        messageId: eventForDl.messageId,
        sessionId: `tenant-${String(params.sessionId || Date.now())}`,
        sessionName: String(params.sessionName || 'family-chat'),
        text: rawPrompt,
        _rawPrompt: rawPrompt,
        model: typeof params.model === 'string' && params.model.trim() ? params.model.trim() : '',
        effort: typeof params.effort === 'string' && params.effort.trim() ? params.effort.trim() : '',
        workspace: 'family-sandbox',
        hasAttachment: localAttachments.length > 0,
        attachments: rawAtts,
      };
      const outcome = await harness.runTurn(
        ephemeralEvent,
        {},
        { ...config, execTimeoutMs: Math.min(config.execTimeoutMs || 180_000, 150_000) },
        undefined,
        {
          cwd: sandboxDir,
          workspaceName: 'family-sandbox',
          localAttachments,
          inboxDir,
          sandboxedTenant: true,
        },
      );
      if (!outcome.ok || !outcome.replyText) {
        throw new Error(outcome.error || '节点执行未返回有效回复');
      }
      return {
        text: redactSecrets(outcome.replyText, [config.bridgeToken]),
        model: outcome.modelUsed || '',
        effort: outcome.effortUsed || '',
        workspace: 'family-sandbox',
        workerLabel: config.workerLabel,
        runtime: config.runtime,
        blockedPathsCount: blockedPaths.length,
        sandboxed: true,
        latencyMs: Date.now() - startedAt,
      };
    }

    default:
      throw new Error(`Unsupported RPC method: ${method}`);
  }
}
