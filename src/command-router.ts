// Zero-LLM Command Router: intercepts gateway control commands directly inside
// Cloudflare Worker / Durable Object before instant-ack, debounce, or webhook dispatch.
import type { SessionRecord, SessionStore } from './session-store';

export type ParsedGatewayCommand =
  | { type: 'new'; name?: string }
  | { type: 'list' }
  | { type: 'use'; target: string }
  | { type: 'rename'; index?: number; name: string }
  | { type: 'route'; target?: string }
  | { type: 'model'; model?: string }
  | { type: 'effort'; effort?: string }
  | { type: 'workspace'; workspace?: string }
  | { type: 'view'; mode?: string }
  | { type: 'console'; revoke?: boolean }
  | { type: 'approve_pair'; code: string; family?: boolean; label?: string }
  | { type: 'reject_pair'; code: string }
  | { type: 'clear_staged' }
  | { type: 'progress' }
  | { type: 'cancel' }
  | { type: 'nodes' }
  | { type: 'help' };

export interface ModelOption {
  id: string;
  label: string;
}

export interface EffortOption {
  id: string;
  label: string;
}

export interface WorkspaceOption {
  name: string;
  label: string;
}

/**
 * Capability-driven Harness Profile (Dependency Inversion between gateway/UI and specific agent harnesses).
 * Both Cloud Agents (e.g. Grok) and Local Harnesses (agy / codex / pi / orca / future CLIs) are normalized
 * into this single contract so commands and /console adapt purely from declared capabilities.
 */
export interface HarnessProfile {
  kind: 'cloud' | 'local';
  runtime: string;
  effectiveTarget: string;
  supportsModel: boolean;
  supportsEffort: boolean;
  supportsWorkspace: boolean;
  defaultModel?: string;
  defaultEffort?: string;
  defaultWorkspace?: string;
}

export const CURATED_AGY_MODELS: readonly ModelOption[] = [
  { id: 'gemini-4-neon-high', label: 'Gemini Neon (High)' },
  { id: 'gemini-4-neon-xhigh', label: 'Gemini Neon (XHigh)' },
  { id: 'gemini-4-neon-medium', label: 'Gemini Neon (Medium)' },
  { id: 'gemini-4-carbon-high', label: 'Gemini Carbon (High)' },
  { id: 'gemini-4-hydrogen-high', label: 'Gemini Hydrogen (High)' },
  { id: 'gemini-pro-orchestrator-neon', label: 'Orchestrator (Neon)' },
  { id: 'claude-opus-5-5-high', label: 'Claude Opus 5.5 (High)' },
  { id: 'claude-sonnet-5-5-high', label: 'Claude Sonnet 5.5 (High)' },
];

export interface CommandWorkerInfo {
  workerId: string;
  runtime: string;
  priority: number;
  label: string;
  lastSeenAgoMs: number;
  ready?: boolean;
  readyReason?: string;
  supportsModel?: boolean;
  supportsEffort?: boolean;
  supportsWorkspace?: boolean;
  defaultModel?: string;
  defaultEffort?: string;
  defaultWorkspace?: string;
}

export interface ActiveTaskInfo {
  workerLabel: string;
  workspace?: string;
  model?: string;
  currentStep: string;
  stepCount: number;
  completedSteps: string[];
  startedAt: number;
}

export interface CommandContext {
  store: SessionStore;
  availableTargets: readonly string[];
  /** Optional extra route aliases accepted when typed by name (e.g. 'agy') without cluttering the numbered list. */
  routeAliases?: readonly string[];
  defaultTargetName: string | null;
  onlineWorkers?: readonly CommandWorkerInfo[];
  offlineFallbackTarget?: string | null;
  availableModels?: readonly ModelOption[];
  availableEfforts?: readonly EffortOption[];
  availableWorkspaces?: readonly WorkspaceOption[];
  activeTask?: ActiveTaskInfo | null;
  onCancel?: (sessionId: string) => string[];
  onConsole?: (revoke: boolean) => string;
  onApprovePairing?: (params: { code: string; family: boolean; label?: string }) => string;
  onRejectPairing?: (code: string) => string;
  onClearStaged?: () => number;
  now?: number;
}

/**
 * Parses pure text commands. Messages carrying attachments always pass through to the agent.
 */
export function parseGatewayCommand(text: string, hasAttachments: boolean): ParsedGatewayCommand | null {
  if (hasAttachments) return null;
  const trimmed = text.trim();
  if (!trimmed) return null;

  // /new [name] | 新对话 [name] | 新会话 [name] | 开启新对话 [name]
  const newMatch = /^(?:\/new|新对话|新会话|开启新对话)(?:\s+([\s\S]+))?$/i.exec(trimmed);
  if (newMatch) {
    const name = newMatch[1]?.trim();
    return name ? { type: 'new', name } : { type: 'new' };
  }

  // /list | 会话列表 | 查看会话
  if (/^(?:\/list|会话列表|查看会话)$/i.test(trimmed)) {
    return { type: 'list' };
  }

  // /use <target> | /switch <target> | 切换 <target> | numeric quick shortcut: "use 2"
  const useMatch = /^(?:\/use|\/switch|切换)(?:\s+([\s\S]+))?$/i.exec(trimmed);
  if (useMatch) {
    return { type: 'use', target: (useMatch[1] ?? '').trim() };
  }
  const bareUseNum = /^use\s+([1-9]\d*)$/i.exec(trimmed);
  if (bareUseNum) {
    return { type: 'use', target: bareUseNum[1]! };
  }

  // /rename [index] <name> | 改名 [index] <name> | 重命名 [index] <name>
  const renameMatch = /^(?:\/rename|改名|重命名)(?:\s+([\s\S]+))?$/i.exec(trimmed);
  if (renameMatch) {
    const rest = (renameMatch[1] ?? '').trim();
    if (!rest) return { type: 'rename', name: '' };
    const indexed = /^([1-9]\d*)\s+([\s\S]+)$/.exec(rest);
    if (indexed) {
      const idx = parsePositiveIndex(indexed[1]!);
      if (idx !== null) {
        return { type: 'rename', index: idx, name: indexed[2]!.trim() };
      }
    }
    return { type: 'rename', name: rest };
  }

  // /route [target] | /adapter [target] | 路由 [target] | numeric quick shortcut: "route 1"
  const routeMatch = /^(?:\/route|\/adapter|路由)(?:\s+([\s\S]+))?$/i.exec(trimmed);
  if (routeMatch) {
    const target = routeMatch[1]?.trim();
    return target ? { type: 'route', target } : { type: 'route' };
  }
  const bareRouteNum = /^route\s+([1-9]\d*)$/i.exec(trimmed);
  if (bareRouteNum) {
    return { type: 'route', target: bareRouteNum[1]! };
  }

  // /model [target] | 模型 [target] | numeric quick shortcut: "model 1"
  const modelMatch = /^(?:\/model|模型)(?:\s+([\s\S]+))?$/i.exec(trimmed);
  if (modelMatch) {
    const model = modelMatch[1]?.trim();
    return model ? { type: 'model', model } : { type: 'model' };
  }
  const bareModelNum = /^model\s+([1-9]\d*)$/i.exec(trimmed);
  if (bareModelNum) {
    return { type: 'model', model: bareModelNum[1]! };
  }

  // /effort [level|index|default] | /thinking [level] | 推理 [level] | 思考 [level] | numeric quick shortcut: "effort 2"
  const effortMatch = /^(?:\/effort|\/thinking|推理|思考|强度)(?:\s+([\s\S]+))?$/i.exec(trimmed);
  if (effortMatch) {
    const effort = effortMatch[1]?.trim();
    return effort ? { type: 'effort', effort } : { type: 'effort' };
  }
  const bareEffortNum = /^effort\s+([1-9]\d*)$/i.exec(trimmed);
  if (bareEffortNum) {
    return { type: 'effort', effort: bareEffortNum[1]! };
  }

  // /ws [target] | /workspace [target] | 工作区 [target] | numeric quick shortcut: "ws 2"
  const wsMatch = /^(?:\/ws|\/workspace|工作区)(?:\s+([\s\S]+))?$/i.exec(trimmed);
  if (wsMatch) {
    const workspace = wsMatch[1]?.trim();
    return workspace ? { type: 'workspace', workspace } : { type: 'workspace' };
  }
  const bareWsNum = /^ws\s+([1-9]\d*)$/i.exec(trimmed);
  if (bareWsNum) {
    return { type: 'workspace', workspace: bareWsNum[1]! };
  }

  // /view [auto|card|text|1|2|3] | 视图 [mode] | 显示模式 [mode] | numeric quick shortcut: "view 2"
  const viewMatch = /^(?:\/view|视图|显示模式)(?:\s+([\s\S]+))?$/i.exec(trimmed);
  if (viewMatch) {
    const mode = viewMatch[1]?.trim();
    return mode ? { type: 'view', mode } : { type: 'view' };
  }
  const bareViewNum = /^view\s+([1-9]\d*)$/i.exec(trimmed);
  if (bareViewNum) {
    return { type: 'view', mode: bareViewNum[1]! };
  }

  // /console [revoke] | /panel | /ui | 控制台 | 面板
  const consoleMatch = /^(?:\/console|\/panel|\/ui|控制台|面板)(?:\s+([\s\S]+))?$/i.exec(trimmed);
  if (consoleMatch) {
    const arg = (consoleMatch[1] ?? '').trim().toLowerCase();
    const revoke = arg === 'revoke' || arg === 'reset' || arg === '注销' || arg === '作废';
    return { type: 'console', ...(revoke ? { revoke: true } : {}) };
  }

  // Pattern A Device Pairing Approval:
  // 批准 482915 | 批准 482-915 | /approve 482915
  // 批准家人 482915 [备注] | /approve family 482915 [备注]
  const approveFamilyMatch = /^(?:批准家人|\/approve\s+family)\s+(\d{3}[-\s]?\d{3})(?:\s+([\s\S]+))?$/i.exec(trimmed);
  if (approveFamilyMatch) {
    const code = approveFamilyMatch[1]!.replace(/[\s-]+/g, '');
    const label = approveFamilyMatch[2]?.trim();
    return { type: 'approve_pair', code, family: true, ...(label ? { label } : {}) };
  }
  const approveOwnerMatch = /^(?:批准|\/approve)\s+(\d{3}[-\s]?\d{3})$/i.exec(trimmed);
  if (approveOwnerMatch) {
    const code = approveOwnerMatch[1]!.replace(/[\s-]+/g, '');
    return { type: 'approve_pair', code, family: false };
  }
  const rejectPairMatch = /^(?:拒绝|\/reject)\s+(\d{3}[-\s]?\d{3})$/i.exec(trimmed);
  if (rejectPairMatch) {
    const code = rejectPairMatch[1]!.replace(/[\s-]+/g, '');
    return { type: 'reject_pair', code };
  }

  // /clear | /清空 | 清空暂存 — clears staged media basket
  if (/^(?:\/clear|\/清空|清空暂存|清除暂存)$/i.test(trimmed)) {
    return { type: 'clear_staged' };
  }

  // /ps | /progress | /task | 进度 | 查看进度
  if (/^(?:\/ps|\/progress|\/task|进度|查看进度)$/i.test(trimmed)) {
    return { type: 'progress' };
  }

  // /stop | /cancel | 停止 | 取消
  if (/^(?:\/stop|\/cancel|停止|取消)$/i.test(trimmed)) {
    return { type: 'cancel' };
  }

  // /nodes | /workers | /status | 节点 | 在线节点 | 在线状态
  if (/^(?:\/nodes|\/workers|\/status|节点|在线节点|在线状态)$/i.test(trimmed)) {
    return { type: 'nodes' };
  }

  // /help | /commands | 帮助
  if (/^(?:\/help|\/commands|帮助)$/i.test(trimmed)) {
    return { type: 'help' };
  }

  return null;
}

function formatStatusLabel(status: SessionRecord['status']): string {
  if (status === 'active') return '当前';
  if (status === 'paused') return '暂停';
  return '归档';
}

function formatTargetLabel(target: string, defaultTargetName: string | null): string {
  if (target) return target;
  return defaultTargetName || '未配置';
}

function formatAgeLabel(ms: number): string {
  const sec = Math.max(0, Math.round(ms / 1000));
  if (sec < 5) return '刚刚活跃';
  if (sec < 60) return `${sec}秒前活跃`;
  return `${Math.round(sec / 60)}分钟前活跃`;
}

function parsePositiveIndex(raw: string): number | null {
  if (!/^[1-9]\d*$/.test(raw)) return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n >= 1 && n <= 100 ? n : null;
}

function formatIndexedRouteLines(
  availableTargets: readonly string[],
  onlineWorkers: readonly CommandWorkerInfo[] | undefined,
): string[] {
  if (!availableTargets.length) return ['可选路由与节点：无'];
  const workers = onlineWorkers ?? [];
  const workerById = new Map(workers.map((w) => [w.workerId.toLowerCase(), w]));
  const lines = ['编号列表（发「/route 序号」秒切）：'];
  availableTargets.forEach((target, i) => {
    const idx = i + 1;
    const lower = target.toLowerCase();
    const exactWorker = workerById.get(lower);
    if (exactWorker) {
      const title =
        exactWorker.label && exactWorker.label !== exactWorker.workerId
          ? `${exactWorker.label} (${exactWorker.workerId})`
          : exactWorker.workerId;
      const readinessTag =
        exactWorker.ready === false
          ? ` | ⚠️ 未就绪(${exactWorker.readyReason || '不可用'})`
          : '';
      lines.push(
        `${idx}. ${title} | ${exactWorker.runtime} | 优先级 ${exactWorker.priority} | ${formatAgeLabel(exactWorker.lastSeenAgoMs)}${readinessTag}`,
      );
      return;
    }
    const matchingRuntimeWorkers = workers.filter((w) => w.runtime.toLowerCase() === lower);
    if (matchingRuntimeWorkers.length > 0) {
      const readyWorkers = matchingRuntimeWorkers.filter((w) => w.ready !== false);
      const top = readyWorkers[0] ?? matchingRuntimeWorkers[0]!;
      const topName = top.label || top.workerId;
      if (readyWorkers.length === 0) {
        lines.push(
          `${idx}. ${target}（本地自动热备 · ⚠️ ${matchingRuntimeWorkers.length}台在线均未就绪）`,
        );
      } else if (readyWorkers.length === matchingRuntimeWorkers.length) {
        lines.push(
          `${idx}. ${target}（本地自动热备 · ${readyWorkers.length}台就绪，优先 ${topName}）`,
        );
      } else {
        lines.push(
          `${idx}. ${target}（本地自动热备 · ${matchingRuntimeWorkers.length}台在线/${readyWorkers.length}台就绪，优先 ${topName}）`,
        );
      }
      return;
    }
    if (lower === 'grok') {
      lines.push(`${idx}. ${target}（云端）`);
      return;
    }
    lines.push(`${idx}. ${target}`);
  });
  return lines;
}

function formatOnlineWorkersLines(workers: readonly CommandWorkerInfo[] | undefined): string[] {
  if (!workers || workers.length === 0) return ['在线本地节点：无'];
  const readyCount = workers.filter((w) => w.ready !== false).length;
  const header =
    readyCount === workers.length
      ? `在线本地节点（${workers.length} 台）：`
      : `在线本地节点（${workers.length} 台，可接单 ${readyCount} 台）：`;
  const lines = [header];
  for (const w of workers) {
    const title = w.label && w.label !== w.workerId ? `${w.label} (${w.workerId})` : w.workerId;
    const readiness = w.ready === false ? ` | ⚠️ 未就绪(${w.readyReason || '不可用'})` : '';
    lines.push(`- ${title} | ${w.runtime} | 优先级 ${w.priority} | ${formatAgeLabel(w.lastSeenAgoMs)}${readiness}`);
  }
  return lines;
}

export function resolveHarnessProfile(
  target: string,
  defaultTargetName: string | null,
  onlineWorkers: readonly CommandWorkerInfo[] | undefined,
): HarnessProfile {
  const effectiveTarget = (target || defaultTargetName || '').trim();
  const lower = effectiveTarget.toLowerCase();
  const workers = onlineWorkers ?? [];

  if (!lower || lower === 'grok') {
    return {
      kind: 'cloud',
      runtime: lower || 'grok',
      effectiveTarget: effectiveTarget || 'grok',
      supportsModel: false,
      supportsEffort: false,
      supportsWorkspace: false,
    };
  }

  const exactWorker = workers.find((w) => w.workerId.toLowerCase() === lower);
  const runtimeWorker =
    exactWorker ??
    workers.find((w) => w.runtime.toLowerCase() === lower && w.ready !== false) ??
    workers.find((w) => w.runtime.toLowerCase() === lower);

  if (runtimeWorker) {
    return {
      kind: 'local',
      runtime: runtimeWorker.runtime.toLowerCase(),
      effectiveTarget,
      supportsModel: runtimeWorker.supportsModel !== false,
      supportsEffort: runtimeWorker.supportsEffort === true,
      supportsWorkspace: runtimeWorker.supportsWorkspace !== false,
      defaultModel: runtimeWorker.defaultModel,
      defaultEffort: runtimeWorker.defaultEffort,
      defaultWorkspace: runtimeWorker.defaultWorkspace,
    };
  }

  // Fallback when target is an offline local harness ID/name
  const suffixMatch = /-(agy|codex|pi|orca)$/.exec(lower);
  const inferredRuntime =
    lower === 'agy' || lower === 'codex' || lower === 'pi' || lower === 'orca'
      ? lower
      : suffixMatch?.[1] ?? '';
  if (inferredRuntime) {
    return {
      kind: 'local',
      runtime: inferredRuntime,
      effectiveTarget,
      supportsModel: true,
      supportsEffort: inferredRuntime === 'codex' || inferredRuntime === 'pi',
      supportsWorkspace: true,
    };
  }

  return {
    kind: 'cloud',
    runtime: lower,
    effectiveTarget,
    supportsModel: false,
    supportsEffort: false,
    supportsWorkspace: false,
  };
}

function resolveRuntimeProfile(
  target: string,
  defaultTargetName: string | null,
  onlineWorkers: readonly CommandWorkerInfo[] | undefined,
) {
  const h = resolveHarnessProfile(target, defaultTargetName, onlineWorkers);
  return {
    ...h,
    mode: h.kind === 'local' ? ('local_agent' as const) : ('cloud_bot' as const),
  };
}

/**
 * Orders models so the Top 8 curated主力 models always occupy indices 1..8 (when available),
 * followed by all remaining dynamically reported models (9..N), keeping numbering 100% consistent
 * between `model` and `model all`.
 */
export function resolveEffectiveModelAndWorkspace(
  active: SessionRecord,
  onlineWorkers: readonly CommandWorkerInfo[] | undefined,
  availableModels: readonly ModelOption[] | undefined,
  availableWorkspaces: readonly WorkspaceOption[] | undefined,
): { modelLabel: string; workspaceLabel: string } {
  const workers = onlineWorkers ?? [];
  const lowerTarget = active.target.trim().toLowerCase();
  const preferredWorker =
    (lowerTarget ? workers.find((w) => w.workerId.toLowerCase() === lowerTarget) : undefined) ??
    (lowerTarget ? workers.find((w) => w.runtime.toLowerCase() === lowerTarget && w.ready !== false) : undefined) ??
    (lowerTarget ? workers.find((w) => w.runtime.toLowerCase() === lowerTarget) : undefined) ??
    workers.find((w) => w.ready !== false) ??
    workers[0];

  const fallbackModel =
    preferredWorker?.defaultModel ||
    availableModels?.[0]?.id ||
    CURATED_AGY_MODELS[0]!.id;
  const fallbackWorkspace =
    preferredWorker?.defaultWorkspace ||
    availableWorkspaces?.[0]?.name ||
    'workspace';

  return {
    modelLabel: active.model || fallbackModel,
    workspaceLabel: active.workspace || fallbackWorkspace,
  };
}

export function buildOrderedModels(
  reported: readonly ModelOption[] | undefined,
  runtime = 'agy',
): {
  topModels: ModelOption[];
  allModels: ModelOption[];
} {
  if (!reported || reported.length === 0) {
    if (runtime.toLowerCase() !== 'agy') {
      return { topModels: [], allModels: [] };
    }
    const list = [...CURATED_AGY_MODELS];
    return { topModels: list, allModels: list };
  }
  if (runtime.toLowerCase() !== 'agy') {
    const all = [...reported];
    return { topModels: all.slice(0, 8), allModels: all };
  }
  const byId = new Map(reported.map((m) => [m.id.toLowerCase(), m]));
  const top: ModelOption[] = [];
  const used = new Set<string>();
  for (const curated of CURATED_AGY_MODELS) {
    const hit = byId.get(curated.id.toLowerCase());
    if (hit) {
      top.push(hit);
      used.add(hit.id.toLowerCase());
    }
  }
  const rest: ModelOption[] = [];
  for (const m of reported) {
    if (!used.has(m.id.toLowerCase())) {
      rest.push(m);
    }
  }
  // If custom/preview models were reported that don't overlap with CURATED_AGY_MODELS, fill top up to 8.
  while (top.length < 8 && rest.length > 0) {
    top.push(rest.shift()!);
  }
  return { topModels: top, allModels: [...top, ...rest] };
}

/**
 * Executes a parsed gateway command against the DO SQLite SessionStore and
 * returns a mobile-friendly plain-text reply (no raw Markdown).
 */
export function executeGatewayCommand(cmd: ParsedGatewayCommand, ctx: CommandContext): string {
  const now = ctx.now ?? Date.now();
  const { store, availableTargets, defaultTargetName } = ctx;

  switch (cmd.type) {
    case 'new': {
      const prevActive = store.getActiveSession(now);
      const { previous, current } = store.createNewSession(cmd.name, prevActive.target, now, {
        model: prevActive.model,
        effort: prevActive.effort,
        workspace: prevActive.workspace,
        viewMode: prevActive.viewMode,
      });
      const lines = [
        `已开启新会话：${current.name}`,
        `会话 ID：${current.id}`,
        `当前路由：${formatTargetLabel(current.target, defaultTargetName)}`,
      ];
      if (previous) {
        lines.push(`原会话「${previous.name}」已归档（共 ${previous.messageCount} 条消息）。`);
      }
      return lines.join('\n');
    }

    case 'list': {
      const sessions = store.listSessions(10);
      const lines = ['最近会话列表：'];
      sessions.forEach((s, idx) => {
        const wsPart = s.workspace ? ` | 工作区：${s.workspace}` : '';
        lines.push(
          `${idx + 1}. [${formatStatusLabel(s.status)}] ${s.name} | 路由：${formatTargetLabel(s.target, defaultTargetName)}${wsPart} | 消息：${s.messageCount} 条`,
        );
      });
      lines.push('');
      lines.push('发送「/use 序号」（如 /use 2）快速切换会话。');
      return lines.join('\n');
    }

    case 'use': {
      if (!cmd.target) {
        return '请指定会话序号、名称或 ID，例如：/use 2 或 /use default。发送 /list 查看编号。';
      }
      let query = cmd.target;
      const idx = parsePositiveIndex(cmd.target);
      if (idx !== null) {
        const sessions = store.listSessions(50);
        const picked = sessions[idx - 1];
        if (!picked) {
          return `序号 ${idx} 超出范围（当前共 ${sessions.length} 个会话）。发送 /list 查看编号。`;
        }
        query = picked.id;
      }
      const res = store.switchSession(query, now);
      if (res.ok) {
        if (res.previous && res.previous.id === res.current.id) {
          return `当前已在会话「${res.current.name}」（${res.current.id}）中。`;
        }
        return [
          `已切换至会话：${res.current.name}（${res.current.id}）`,
          `当前路由：${formatTargetLabel(res.current.target, defaultTargetName)}`,
          res.previous ? `原会话「${res.previous.name}」已暂停。` : '',
        ]
          .filter(Boolean)
          .join('\n');
      }
      if (res.reason === 'ambiguous' && res.matches?.length) {
        const candidates = res.matches.map((m) => `- ${m.name} (${m.id})`).join('\n');
        return `匹配到多个会话，请输入更精确的名称或 ID：\n${candidates}`;
      }
      return `未找到会话「${cmd.target}」。发送 /list 查看可用会话。`;
    }

    case 'rename': {
      const cleanName = cmd.name
        .replace(/[\u0000-\u001f\u007f]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 64);
      if (!cleanName) {
        return '请提供新名称，例如：/rename 投资复盘 或 /rename 2 网关优化（序号见 /list）。';
      }
      let targetSession: SessionRecord;
      if (cmd.index !== undefined) {
        const sessions = store.listSessions(50);
        const picked = sessions[cmd.index - 1];
        if (!picked) {
          return `序号 ${cmd.index} 超出范围（当前共 ${sessions.length} 个会话）。发送 /list 查看编号。`;
        }
        targetSession = picked;
      } else {
        targetSession = store.getActiveSession(now);
      }
      const oldName = targetSession.name;
      const updated = store.renameSession(targetSession.id, cleanName, now);
      if (!updated) {
        return '重命名失败，请检查会话是否存在或名称是否有效。';
      }
      return `已将会话「${oldName}」重命名为「${updated.name}」。`;
    }

    case 'route': {
      const active = store.getActiveSession(now);
      const targetList = availableTargets.length ? availableTargets.join('、') : '无';
      if (!cmd.target) {
        const profile = resolveRuntimeProfile(active.target, defaultTargetName, ctx.onlineWorkers);
        const eff = resolveEffectiveModelAndWorkspace(active, ctx.onlineWorkers, ctx.availableModels, ctx.availableWorkspaces);
        const modeMeta =
          profile.mode === 'local_agent'
            ? ` | 模型：${eff.modelLabel} | 工作区：${eff.workspaceLabel}`
            : '（云端模式）';
        const lines = [
          `当前会话「${active.name}」路由：${formatTargetLabel(active.target, defaultTargetName)}${modeMeta}`,
          `已配置目标：${targetList}`,
          ...formatIndexedRouteLines(availableTargets, ctx.onlineWorkers),
          '发送「/route 序号」（如 /route 1）秒切，发送「/route default」恢复默认。',
        ];
        return lines.join('\n');
      }

      const normalized = cmd.target.trim().toLowerCase();
      if (normalized === 'default' || normalized === 'reset' || normalized === '默认') {
        store.setSessionTarget(active.id, '', now);
        return `已将会话「${active.name}」恢复为默认路由：${defaultTargetName ?? '未配置'}。`;
      }

      let matched: string | undefined;
      let matchedIndex: number | null = null;
      const idx = parsePositiveIndex(cmd.target.trim());
      if (idx !== null) {
        matched = availableTargets[idx - 1];
        if (!matched) {
          return `序号 ${idx} 超出范围（当前共 ${availableTargets.length} 个可选目标）。发送 /route 或 /nodes 查看编号。`;
        }
        matchedIndex = idx;
      } else {
        matched =
          availableTargets.find((t) => t.toLowerCase() === normalized) ??
          ctx.routeAliases?.find((t) => t.toLowerCase() === normalized);
      }

      if (!matched) {
        return `未配置目标「${cmd.target}」。当前可用目标：${targetList}。`;
      }

      const prevProfile = resolveHarnessProfile(active.target, defaultTargetName, ctx.onlineWorkers);
      const nextProfile = resolveHarnessProfile(matched, defaultTargetName, ctx.onlineWorkers);
      store.setSessionTarget(active.id, matched, now);
      if (prevProfile.runtime !== nextProfile.runtime) {
        if (active.model) store.setSessionModel(active.id, '', now);
        if (active.effort) store.setSessionEffort(active.id, '', now);
      }
      const label = matchedIndex !== null ? `[${matchedIndex}] ${matched}` : matched;
      return `已将会话「${active.name}」绑定到路由：${label}。后续消息将直接转发至该目标。`;
    }

    case 'effort': {
      const active = store.getActiveSession(now);
      const profile = resolveHarnessProfile(active.target, defaultTargetName, ctx.onlineWorkers);
      const efforts = ctx.availableEfforts ?? [];
      const rawArg = (cmd.effort ?? '').trim();
      const lowerArg = rawArg.toLowerCase();

      if (!rawArg) {
        const currentEffort = active.effort || profile.defaultEffort || efforts[0]?.id || '默认';
        if (!profile.supportsEffort) {
          return profile.kind === 'cloud'
            ? `当前路由为云端 ${profile.effectiveTarget}，不支持独立调节推理强度（effort）。`
            : `当前路由 ${profile.runtime} 的推理强度由模型自身决定（不支持独立 /effort）；切到支持 effort 的引擎（如 codex / pi）后可用。`;
        }
        if (efforts.length === 0) {
          return `当前会话「${active.name}」推理强度：${currentEffort}（节点暂未上报可选档位）。`;
        }
        return [
          `当前会话「${active.name}」推理强度（${profile.runtime}）：${currentEffort}`,
          `可选档位（发「/effort 序号」秒切）：`,
          ...efforts.map((e, i) => `${i + 1}. ${e.label} (${e.id})`),
          '发送「/effort default」恢复引擎默认强度。',
        ].join('\n');
      }

      if (lowerArg === 'default' || lowerArg === 'reset' || lowerArg === '默认') {
        store.setSessionEffort(active.id, '', now);
        return `已将会话「${active.name}」推理强度恢复为默认。`;
      }

      const idx = parsePositiveIndex(rawArg);
      let chosenId = lowerArg;
      let chosenLabel = rawArg;
      if (idx !== null) {
        const picked = efforts[idx - 1];
        if (!picked) {
          return `序号 ${idx} 超出范围（当前共 ${efforts.length} 个可选强度）。发送 /effort 查看编号。`;
        }
        chosenId = picked.id;
        chosenLabel = `[${idx}] ${picked.label} (${picked.id})`;
      } else {
        const matched = efforts.find((e) => e.id.toLowerCase() === lowerArg || e.label.toLowerCase() === lowerArg);
        if (matched) {
          chosenId = matched.id;
          chosenLabel = `${matched.label} (${matched.id})`;
        } else if (!/^[a-z0-9._-]{1,32}$/.test(lowerArg)) {
          return `推理强度格式无效：「${rawArg}」。发送 /effort 查看可用档位。`;
        }
      }

      store.setSessionEffort(active.id, chosenId, now);
      if (!profile.supportsEffort) {
        return `已记录推理强度：${chosenLabel}（提示：当前路由 ${profile.effectiveTarget} 不使用独立 effort，切到 codex / pi 后生效）。`;
      }
      return `已将会话「${active.name}」推理强度切换为：${chosenLabel}。下一条消息即生效。`;
    }

    case 'model': {
      const active = store.getActiveSession(now);
      const profile = resolveRuntimeProfile(active.target, defaultTargetName, ctx.onlineWorkers);
      const effLower = profile.effectiveTarget.toLowerCase();
      const matchedWorker = (ctx.onlineWorkers ?? []).find(
        (w) => w.workerId.toLowerCase() === effLower || w.runtime.toLowerCase() === effLower,
      );
      const activeRuntime =
        matchedWorker?.runtime ||
        (effLower === 'codex' || effLower.endsWith('-codex')
          ? 'codex'
          : effLower === 'pi' || effLower.endsWith('-pi')
            ? 'pi'
            : effLower === 'orca' || effLower.endsWith('-orca')
              ? 'orca'
              : 'agy');
      const { topModels, allModels } = buildOrderedModels(ctx.availableModels, activeRuntime);
      const rawArg = (cmd.model ?? '').trim();
      const lowerArg = rawArg.toLowerCase();

      if (!rawArg || lowerArg === 'all' || lowerArg === '全部') {
        const showAll = lowerArg === 'all' || lowerArg === '全部';
        const display = showAll ? allModels : topModels;
        const eff = resolveEffectiveModelAndWorkspace(active, ctx.onlineWorkers, allModels, ctx.availableWorkspaces);
        const lines = [
          `当前会话「${active.name}」模型：${eff.modelLabel}`,
          ...(!profile.supportsModel
            ? [`提示：当前路由为 ${profile.effectiveTarget}（云端），不支持切换模型；切到本地节点（agy/codex/pi）后生效。`]
            : []),
          showAll
            ? `全部可用模型（共 ${allModels.length} 个，发「/model 序号」秒切）：`
            : `常用模型 Top ${display.length}（发「/model 序号」秒切，仅本地 ${activeRuntime} 生效）：`,
          ...display.map((m, i) => `${i + 1}. ${m.label} (${m.id})`),
          ...(!showAll && allModels.length > display.length
            ? [`发送「/model all」查看全部 ${allModels.length} 个模型，或「/model default」恢复节点默认。`]
            : ['发送「/model default」恢复节点默认，或直接输入完整模型 ID。']),
        ];
        return lines.join('\n');
      }

      if (lowerArg === 'default' || lowerArg === 'reset' || lowerArg === '默认') {
        store.setSessionModel(active.id, '', now);
        return `已将会话「${active.name}」恢复为默认模型。`;
      }

      const idx = parsePositiveIndex(rawArg);
      let chosenId = rawArg;
      let chosenLabel = rawArg;
      if (idx !== null) {
        const picked = allModels[idx - 1];
        if (!picked) {
          return `序号 ${idx} 超出范围（当前共 ${allModels.length} 个可选模型）。发送 /model 查看编号。`;
        }
        chosenId = picked.id;
        chosenLabel = `[${idx}] ${picked.label} (${picked.id})`;
      } else {
        const matched = allModels.find(
          (m) => m.id.toLowerCase() === lowerArg || m.label.toLowerCase() === lowerArg,
        );
        if (matched) {
          chosenId = matched.id;
          chosenLabel = `${matched.label} (${matched.id})`;
        } else if (!/^[a-zA-Z0-9._/(): -]{2,80}$/.test(rawArg)) {
          return `模型名称格式无效：「${rawArg}」。发送 /model 查看编号列表。`;
        }
      }

      store.setSessionModel(active.id, chosenId, now);
      if (!profile.supportsModel) {
        return `已为会话「${active.name}」记录模型：${chosenLabel}。\n提示：当前路由为 ${profile.effectiveTarget}（不支持改模型），发送「/route 2」切到本地节点后生效。`;
      }
      return `已将会话「${active.name}」模型切换为：${chosenLabel}。下一条发给 ${activeRuntime} 的消息即生效。`;
    }

    case 'workspace': {
      const active = store.getActiveSession(now);
      const workspaces = ctx.availableWorkspaces ?? [];
      const profile = resolveRuntimeProfile(active.target, defaultTargetName, ctx.onlineWorkers);
      const rawArg = (cmd.workspace ?? '').trim();
      const lowerArg = rawArg.toLowerCase();

      if (!rawArg) {
        const eff = resolveEffectiveModelAndWorkspace(active, ctx.onlineWorkers, ctx.availableModels, workspaces);
        const lines = [
          `当前会话「${active.name}」工作区：${eff.workspaceLabel}`,
          ...(!profile.supportsWorkspace
            ? [`提示：当前路由为 ${profile.effectiveTarget}（云端），不支持切换本地工作区；切到本地 agy 节点后生效。`]
            : []),
        ];
        if (workspaces.length === 0) {
          lines.push('当前没有在线本地节点上报工作区列表。');
        } else {
          lines.push('可选工作区（发「/ws 序号」秒切）：');
          workspaces.forEach((w, i) => {
            const label = w.label && w.label !== w.name ? `${w.name}（${w.label}）` : w.name;
            lines.push(`${i + 1}. ${label}`);
          });
          lines.push('发送「/ws default」恢复默认工作区。');
        }
        return lines.join('\n');
      }

      if (lowerArg === 'default' || lowerArg === 'reset' || lowerArg === '默认') {
        store.setSessionWorkspace(active.id, '', now);
        return `已将会话「${active.name}」恢复为默认工作区。`;
      }

      let picked: WorkspaceOption | undefined;
      let pickedIdx: number | null = null;
      const idx = parsePositiveIndex(rawArg);
      if (idx !== null) {
        picked = workspaces[idx - 1];
        if (!picked) {
          return `序号 ${idx} 超出范围（当前共 ${workspaces.length} 个可选工作区）。发送 /ws 查看编号。`;
        }
        pickedIdx = idx;
      } else {
        picked = workspaces.find((w) => w.name.toLowerCase() === lowerArg || w.label.toLowerCase() === lowerArg);
      }

      if (!picked) {
        return `未找到工作区「${rawArg}」。发送 /ws 查看当前节点允许的工作区白名单。`;
      }

      store.setSessionWorkspace(active.id, picked.name, now);
      const display = pickedIdx !== null ? `[${pickedIdx}] ${picked.name}` : picked.name;
      if (!profile.supportsWorkspace) {
        return `已为会话「${active.name}」记录工作区：${display}。\n提示：当前路由为 ${profile.effectiveTarget}（不支持本地工作区），发送「/route 2」切到本地 agy 节点后生效。`;
      }
      return `已将会话「${active.name}」工作区切换为：${display}。下一条发给 agy 的消息将在该目录执行。`;
    }

    case 'view': {
      const active = store.getActiveSession(now);
      const currentMode = active.viewMode || 'auto';
      const rawArg = (cmd.mode ?? '').trim().toLowerCase();
      const modeDesc: Record<'auto' | 'reader' | 'text', string> = {
        auto: 'auto（默认：≤200字清爽文本，>200字或含表格/代码发「结论摘要 + 交互式 HTML 阅览页」）',
        reader: 'reader（始终附带交互式 HTML 阅览页 + 结论摘要）',
        text: 'text（纯卡片化文本，不附阅览链接）',
      };
      if (!rawArg) {
        return [
          `当前会话「${active.name}」显示模式：${currentMode}`,
          '可选模式（发「/view 序号」秒切，仅本地 agy 生效）：',
          `1. ${modeDesc.auto}`,
          `2. ${modeDesc.reader}`,
          `3. ${modeDesc.text}`,
        ].join('\n');
      }
      const map: Record<string, 'auto' | 'reader' | 'text'> = {
        '1': 'auto',
        auto: 'auto',
        default: 'auto',
        智能: 'auto',
        默认: 'auto',
        '2': 'reader',
        reader: 'reader',
        html: 'reader',
        web: 'reader',
        card: 'reader',
        阅览: 'reader',
        网页: 'reader',
        '3': 'text',
        text: 'text',
        纯文本: 'text',
        文本: 'text',
      };
      const picked = map[rawArg];
      if (!picked) {
        return `无效的显示模式「${cmd.mode}」。请发送 /view 1（auto）、/view 2（reader）或 /view 3（text）。`;
      }
      store.setSessionViewMode(active.id, picked === 'auto' ? '' : picked, now);
      return `已将会话「${active.name}」显示模式切换为：${modeDesc[picked]}。下一条回复即生效。`;
    }

    case 'console': {
      if (!ctx.onConsole) {
        return '控制台功能未启用。';
      }
      return ctx.onConsole(Boolean(cmd.revoke));
    }

    case 'approve_pair': {
      if (!ctx.onApprovePairing) {
        return '设备配对审批未启用。';
      }
      return ctx.onApprovePairing({
        code: cmd.code,
        family: Boolean(cmd.family),
        label: cmd.label,
      });
    }

    case 'reject_pair': {
      if (!ctx.onRejectPairing) {
        return '设备配对审批未启用。';
      }
      return ctx.onRejectPairing(cmd.code);
    }

    case 'clear_staged': {
      const cleared = ctx.onClearStaged ? ctx.onClearStaged() : 0;
      return cleared > 0
        ? `已清空暂存篮中的 ${cleared} 条图片/文件消息。`
        : '当前暂存篮为空，没有待处理的暂存附件。';
    }

    case 'progress': {
      const active = store.getActiveSession(now);
      const task = ctx.activeTask;
      const eff = resolveEffectiveModelAndWorkspace(active, ctx.onlineWorkers, ctx.availableModels, ctx.availableWorkspaces);
      const workers = ctx.onlineWorkers ?? [];
      const lowerTarget = active.target.trim().toLowerCase();
      const targetWorker =
        (lowerTarget ? workers.find((w) => w.workerId.toLowerCase() === lowerTarget) : undefined) ??
        workers.find((w) => w.ready !== false) ??
        workers[0];
      const exactKey = targetWorker ? `${targetWorker.workerId}::${eff.workspaceLabel}` : '';
      const linkedConvId =
        (exactKey && active.workerSessions[exactKey]) ||
        Object.values(active.workerSessions)[0] ||
        '';

      if (!task) {
        const lines = [`当前会话「${active.name}」暂无正在运行的本地任务。`];
        if (linkedConvId) {
          lines.push(`电脑接管：agy -r ${linkedConvId}`);
        }
        return lines.join('\n');
      }
      const elapsedSec = Math.max(0, Math.round((now - task.startedAt) / 1000));
      const elapsedText =
        elapsedSec >= 60
          ? `${Math.floor(elapsedSec / 60)}分${elapsedSec % 60}秒`
          : `${elapsedSec}秒`;
      const metaParts = [
        task.workerLabel,
        task.workspace ? `工作区 ${task.workspace}` : '',
        task.model ? `模型 ${task.model}` : '',
      ].filter(Boolean);
      const stepSuffix = task.stepCount > 0 ? `（第 ${task.stepCount} 步）` : '';
      const lines = [
        `会话「${active.name}」处理中（已用时 ${elapsedText}）`,
        `节点：${metaParts.join(' · ')}`,
        `当前步骤：${task.currentStep}${stepSuffix}`,
      ];
      if (task.completedSteps.length > 0) {
        lines.push(`已完成：${task.completedSteps.slice(-4).join(' → ')}`);
      }
      if (linkedConvId) {
        lines.push(`电脑接管：agy -r ${linkedConvId}`);
      }
      lines.push('发送 /stop 可立即中断。');
      return lines.join('\n');
    }

    case 'cancel': {
      const active = store.getActiveSession(now);
      const notified = ctx.onCancel ? ctx.onCancel(active.id) : [];
      if (notified.length === 0) {
        return '当前没有在线的本地节点可中断。';
      }
      return `已向本地节点（${notified.join('、')}）发送中断信号，正在停止会话「${active.name}」中正在执行的任务。`;
    }

    case 'nodes': {
      const active = store.getActiveSession(now);
      const profile = resolveRuntimeProfile(active.target, defaultTargetName, ctx.onlineWorkers);
      const workers = ctx.onlineWorkers ?? [];
      const readyCount = workers.filter((w) => w.ready !== false).length;
      const nodeSummary =
        workers.length === 0
          ? '在线本地节点：无'
          : readyCount === workers.length
            ? `在线本地节点（${workers.length} 台）`
            : `在线本地节点（${workers.length} 台，可接单 ${readyCount} 台）`;
      const fallbackDesc =
        ctx.offlineFallbackTarget === undefined
          ? null
          : ctx.offlineFallbackTarget
            ? `全离线自动降级：${ctx.offlineFallbackTarget}`
            : '全离线策略：暂存队列等待节点上线';
      const eff = resolveEffectiveModelAndWorkspace(active, ctx.onlineWorkers, ctx.availableModels, ctx.availableWorkspaces);
      const modeMeta =
        profile.mode === 'local_agent'
          ? ` | 模型：${eff.modelLabel} | 工作区：${eff.workspaceLabel}`
          : '（云端）';
      const lines = [
        `当前会话「${active.name}」路由：${formatTargetLabel(active.target, defaultTargetName)}${modeMeta}`,
        nodeSummary,
        ...formatIndexedRouteLines(availableTargets, ctx.onlineWorkers),
      ];
      if (fallbackDesc) lines.push(fallbackDesc);
      lines.push('发「/route 序号」切节点，「/model」选模型，「/ws」选工作区。');
      return lines.join('\n');
    }

    case 'help': {
      const active = store.getActiveSession(now);
      const profile = resolveRuntimeProfile(active.target, defaultTargetName, ctx.onlineWorkers);
      const eff = resolveEffectiveModelAndWorkspace(active, ctx.onlineWorkers, ctx.availableModels, ctx.availableWorkspaces);
      const workers = ctx.onlineWorkers ?? [];
      const readyCount = workers.filter((w) => w.ready !== false).length;
      const routeDisplay = active.target || defaultTargetName || '未配置';
      const statusLine =
        profile.mode === 'local_agent'
          ? `当前：会话「${active.name}」| 路由 ${routeDisplay} | 模型 ${eff.modelLabel} | 工作区 ${eff.workspaceLabel} | 在线节点 ${readyCount}/${workers.length} 台`
          : `当前：会话「${active.name}」| 路由 ${routeDisplay}（云端）| 在线节点 ${readyCount}/${workers.length} 台`;

      return [
        'Weixin Agent Gateway 使用说明',
        '（所有 /指令 均由网关秒回，不消耗模型额度）',
        '',
        '【会话】',
        '/new [名称] — 开启新会话并归档当前会话',
        '/list — 查看编号会话列表',
        '/use <序号> — 切换会话（如 /use 2）',
        '/rename [序号] <新名> — 重命名当前或指定会话',
        '',
        '【节点与路由】',
        '/nodes — 查看在线 Mac、就绪态与编号列表',
        '/route [序号|default] — 切换云端或指定 Mac（如 /route 1）',
        '',
        '【本地引擎专属（agy / codex / pi）】',
        '/model [序号|all|default] — 查看 Top 8 / 全部模型并切换',
        '/effort [序号|default] — 调节推理强度 / Thinking（codex / pi 支持）',
        '/ws [序号|default] — 切换本地工作区（如 /ws 2）',
        '/view [1|2|3] — 切换显示模式（智能阅览页 / 强制阅览页 / 纯文本）',
        '注：云端 Grok 不支持切换模型、推理强度与本地工作区',
        '',
        '【控制与安全配对】',
        '控制台 / 面板 / /console — 打开个人移动控制台',
        '批准 <6位码> — 批准本人在 Safari 打开的设备登录请求（随后绑定 Face ID）',
        '批准家人 <6位码> [备注] — 批准家人设备进入隔离安全工作台',
        '拒绝 <6位码> — 拒绝设备登录请求',
        '/clear — 清空已暂存的图片/文件附件篮',
        '/ps — 查看当前任务实时步骤与耗时（零打扰）',
        '/stop — 立即中断正在运行的本地任务',
        '/help — 查看本说明',
        '',
        '【内置能力】',
        '· 静默进度：处理期间显示微信原生「正在输入」，/ps 随时查真实步骤，满 5 分钟才发兜底提醒',
        '· 自动命名：新会话聊出主题后自动概括标题，也支持 /rename 手动改名',
        '· 跨端记忆：切换 Mac 或云端 Grok 自动同步上下文',
        '· 自动容灾：首选 Mac 离线/未登录自动切备机，全离线降级 Grok',
        '· 角标：回复末尾带「节点·模型·工作区」',
        '· 多模态暂存：纯发图片/文件自动暂存待命（0 Token 浪费），补发文字指令即自动打包 1 次调用；本地成图/文件原生回传',
        '· 快捷输入：带数字序号支持省斜杠（如 use 2 / route 1 / model 1 / ws 2 / view 2）',
        '',
        statusLine,
      ].join('\n');
    }
  }
}
