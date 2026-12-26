// Sandboxed bidirectional WebSocket RPC handlers for local-daemon:
// - prompt_enhance: fast ephemeral prompt refinement via local harness (no WeChat side-effects)
// - ephemeral_run: ephemeral single-turn execution for Dual-Engine PK comparison
// - ws_browse: list files/dirs strictly inside an allowlisted workspace
// - ws_git: zero-LLM git status / diff --stat / recent log inside an allowlisted workspace
// - ws_read: read text/markdown/code preview or image base64 inside an allowlisted workspace
// - ws_send_wechat: read file/image bytes inside an allowlisted workspace for zero-LLM push to WeChat

import { lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { downloadInboundAttachments, redactSecrets, resolveWorkspaceDir, spawnCommand } from './executors.mjs';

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

const BLOCKED_SEGMENTS = new Set([
  '.git',
  '.ssh',
  '.gnupg',
  '.aws',
  '.kube',
  '.npm',
  '.env',
  'node_modules',
  '.DS_Store',
]);

const BLOCKED_FILE_RE =
  /(?:^\.env(?:\..+)?$|\.pem$|\.key$|\.p12$|\.pfx$|^id_rsa|^id_ed25519|^credentials\.json$|^secrets?\.(?:json|ya?ml|toml)$)/i;

const IMAGE_MIME_BY_EXT = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
};

const FILE_MIME_BY_EXT = {
  ...IMAGE_MIME_BY_EXT,
  '.md': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.ts': 'text/plain; charset=utf-8',
  '.tsx': 'text/plain; charset=utf-8',
  '.js': 'text/plain; charset=utf-8',
  '.mjs': 'text/plain; charset=utf-8',
  '.py': 'text/plain; charset=utf-8',
  '.sh': 'text/plain; charset=utf-8',
  '.yml': 'text/plain; charset=utf-8',
  '.yaml': 'text/plain; charset=utf-8',
  '.toml': 'text/plain; charset=utf-8',
  '.css': 'text/plain; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.pdf': 'application/pdf',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.zip': 'application/zip',
};

const MAX_READ_TEXT_BYTES = 48 * 1024;
const MAX_READ_IMAGE_BYTES = 1500 * 1024;
const MAX_SEND_WECHAT_BYTES = 1950 * 1024;

function resolveSandboxedPath(workspaceName, relPathRaw, workspaces, defaultWorkdir) {
  const ws = resolveWorkspaceDir(workspaceName || '', workspaces, defaultWorkdir);
  const rootReal = realpathSync(ws.path);
  const cleanRel = String(relPathRaw || '')
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .trim();

  if (cleanRel.includes('\0') || cleanRel.split('/').some((seg) => seg === '..')) {
    throw new Error('非法路径（禁止越出工作区目录）');
  }
  const candidate = cleanRel ? path.resolve(rootReal, cleanRel) : rootReal;
  let targetReal;
  try {
    targetReal = realpathSync(candidate);
  } catch {
    throw new Error('路径不存在');
  }
  const relFromRoot = path.relative(rootReal, targetReal);
  if (relFromRoot.startsWith('..') || path.isAbsolute(relFromRoot)) {
    throw new Error('路径超出允许的工作区白名单范围');
  }
  const segments = relFromRoot ? relFromRoot.split(path.sep).filter(Boolean) : [];
  for (const seg of segments) {
    if (BLOCKED_SEGMENTS.has(seg) || BLOCKED_FILE_RE.test(seg)) {
      throw new Error(`出于安全策略，禁止远程访问受保护路径：${seg}`);
    }
  }
  return {
    workspace: ws.name,
    rootReal,
    targetReal,
    relPath: segments.join('/'),
  };
}

function isBinaryBuffer(buf) {
  const sampleLen = Math.min(buf.length, 4096);
  for (let i = 0; i < sampleLen; i++) {
    if (buf[i] === 0) return true;
  }
  return false;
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
      // Always execute inside dedicated empty ~/.weixin-agent-gateway/family-sandbox with read-only / no-tools CLI flags.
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

    case 'ephemeral_run': {
      const prompt = String(params.prompt || '').trim();
      if (!prompt) throw new Error('prompt is required');
      const ws = resolveWorkspaceDir(String(params.workspace || ''), workspaces, config.workdir);
      const startedAt = Date.now();
      const wrappedPrompt = [
        '你正在「双引擎对比评审」模式中直接回答用户问题。',
        '请直接输出完整、清晰、结构化的最终回答（不要调用任何微信 MCP 发送工具，不要发送外链，只返回纯回答文本）。',
        '',
        '用户问题：',
        prompt,
      ].join('\n');
      const ephemeralEvent = {
        messageId: `rpc-pk-${Date.now()}`,
        sessionId: `ephemeral-pk-${Date.now()}`,
        sessionName: 'dual-pk',
        text: prompt,
        _rawPrompt: wrappedPrompt,
        model: typeof params.model === 'string' && params.model.trim() ? params.model.trim() : '',
        effort: typeof params.effort === 'string' && params.effort.trim() ? params.effort.trim() : '',
        workspace: ws.name,
        hasAttachment: false,
        attachments: [],
      };
      const outcome = await harness.runTurn(
        ephemeralEvent,
        {},
        { ...config, execTimeoutMs: Math.min(config.execTimeoutMs || 180_000, 150_000) },
        undefined,
        {
          cwd: ws.path,
          workspaceName: ws.name,
          localAttachments: [],
        },
      );
      if (!outcome.ok || !outcome.replyText) {
        throw new Error(outcome.error || '节点执行未返回有效文本');
      }
      return {
        text: redactSecrets(outcome.replyText, [config.bridgeToken]),
        model: outcome.modelUsed || '',
        effort: outcome.effortUsed || '',
        workspace: ws.name,
        workerLabel: config.workerLabel,
        runtime: config.runtime,
        latencyMs: Date.now() - startedAt,
      };
    }

    case 'ws_browse': {
      const resolved = resolveSandboxedPath(params.workspace, params.subpath, workspaces, config.workdir);
      const st = lstatSync(resolved.targetReal);
      if (!st.isDirectory()) throw new Error('目标不是目录');
      const rawEntries = readdirSync(resolved.targetReal, { withFileTypes: true });
      const items = [];
      for (const ent of rawEntries) {
        if (BLOCKED_SEGMENTS.has(ent.name) || BLOCKED_FILE_RE.test(ent.name)) continue;
        const full = path.join(resolved.targetReal, ent.name);
        let size = 0;
        let mtimeMs = 0;
        let isDir = ent.isDirectory();
        try {
          const s = lstatSync(full);
          if (s.isSymbolicLink()) continue;
          isDir = s.isDirectory();
          size = isDir ? 0 : s.size;
          mtimeMs = Math.round(s.mtimeMs);
        } catch {
          continue;
        }
        const ext = path.extname(ent.name).toLowerCase();
        items.push({
          name: ent.name,
          path: resolved.relPath ? `${resolved.relPath}/${ent.name}` : ent.name,
          isDir,
          size,
          mtimeMs,
          isImage: !isDir && Boolean(IMAGE_MIME_BY_EXT[ext]),
        });
      }
      items.sort((a, b) => {
        if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
        return b.mtimeMs - a.mtimeMs || a.name.localeCompare(b.name);
      });
      return {
        workspace: resolved.workspace,
        subpath: resolved.relPath,
        total: items.length,
        items: items.slice(0, 120),
      };
    }

    case 'ws_git': {
      const resolved = resolveSandboxedPath(params.workspace, '', workspaces, config.workdir);
      const runGit = async (args) => {
        const res = await spawnCommand('git', args, { cwd: resolved.rootReal, timeoutMs: 8000 });
        return res.exitCode === 0 ? res.stdout.trim() : '';
      };
      const isRepo = await runGit(['rev-parse', '--is-inside-work-tree']);
      if (isRepo !== 'true') {
        return {
          workspace: resolved.workspace,
          isGitRepo: false,
          branch: '',
          status: '',
          diffStat: '',
          log: '',
        };
      }
      const [branch, status, diffStat, log] = await Promise.all([
        runGit(['rev-parse', '--abbrev-ref', 'HEAD']),
        runGit(['status', '--short']),
        runGit(['diff', '--stat']),
        runGit(['log', '-n', '10', '--pretty=format:%h · %cr · %s']),
      ]);
      return {
        workspace: resolved.workspace,
        isGitRepo: true,
        branch: branch || 'HEAD',
        status: redactSecrets(status, [config.bridgeToken]).slice(0, 8000),
        diffStat: redactSecrets(diffStat, [config.bridgeToken]).slice(0, 6000),
        log: redactSecrets(log, [config.bridgeToken]).slice(0, 6000),
      };
    }

    case 'ws_read': {
      const resolved = resolveSandboxedPath(params.workspace, params.subpath, workspaces, config.workdir);
      const st = lstatSync(resolved.targetReal);
      if (st.isDirectory()) throw new Error('无法直接预览目录');
      const name = path.basename(resolved.targetReal);
      const ext = path.extname(name).toLowerCase();
      const imageMime = IMAGE_MIME_BY_EXT[ext];
      if (imageMime && ext !== '.svg') {
        if (st.size > MAX_READ_IMAGE_BYTES) {
          return {
            workspace: resolved.workspace,
            path: resolved.relPath,
            name,
            size: st.size,
            kind: 'binary',
            mimeType: imageMime,
            note: '图片超过 1.5 MB 预览上限，可直接点「📤 发回微信」查看原图。',
          };
        }
        const buf = readFileSync(resolved.targetReal);
        return {
          workspace: resolved.workspace,
          path: resolved.relPath,
          name,
          size: buf.byteLength,
          kind: 'image',
          mimeType: imageMime,
          dataUrl: `data:${imageMime};base64,${buf.toString('base64')}`,
        };
      }

      const buf = readFileSync(resolved.targetReal);
      if (isBinaryBuffer(buf)) {
        return {
          workspace: resolved.workspace,
          path: resolved.relPath,
          name,
          size: buf.byteLength,
          kind: 'binary',
          mimeType: FILE_MIME_BY_EXT[ext] || 'application/octet-stream',
          note: '二进制文件不支持文本预览，可直接点「📤 发回微信」下载查看。',
        };
      }
      const truncated = buf.byteLength > MAX_READ_TEXT_BYTES;
      const text = redactSecrets(buf.subarray(0, MAX_READ_TEXT_BYTES).toString('utf8'), [config.bridgeToken]);
      return {
        workspace: resolved.workspace,
        path: resolved.relPath,
        name,
        size: buf.byteLength,
        kind: 'text',
        mimeType: FILE_MIME_BY_EXT[ext] || 'text/plain; charset=utf-8',
        truncated,
        content: text,
      };
    }

    case 'ws_send_wechat': {
      const resolved = resolveSandboxedPath(params.workspace, params.subpath, workspaces, config.workdir);
      const st = lstatSync(resolved.targetReal);
      if (st.isDirectory()) throw new Error('不能发送目录');
      if (st.size <= 0 || st.size > MAX_SEND_WECHAT_BYTES) {
        throw new Error(`文件大小须在 1B ~ ${Math.round(MAX_SEND_WECHAT_BYTES / 1024 / 1024 * 10) / 10} MB 内`);
      }
      const name = path.basename(resolved.targetReal);
      const ext = path.extname(name).toLowerCase();
      const imageMime = IMAGE_MIME_BY_EXT[ext];
      const buf = readFileSync(resolved.targetReal);
      return {
        workspace: resolved.workspace,
        path: resolved.relPath,
        name,
        kind: imageMime && ext !== '.svg' ? 'image' : 'file',
        mimeType: FILE_MIME_BY_EXT[ext] || 'application/octet-stream',
        size: buf.byteLength,
        base64: buf.toString('base64'),
      };
    }

    default:
      throw new Error(`Unsupported RPC method: ${method}`);
  }
}
