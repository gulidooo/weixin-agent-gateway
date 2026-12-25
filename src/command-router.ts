// Zero-LLM Command Router: intercepts gateway control commands directly inside
// Cloudflare Worker / Durable Object before instant-ack, debounce, or webhook dispatch.
import type { SessionRecord, SessionStore } from './session-store';

export type ParsedGatewayCommand =
  | { type: 'new'; name?: string }
  | { type: 'list' }
  | { type: 'use'; target: string }
  | { type: 'route'; target?: string }
  | { type: 'model'; model?: string }
  | { type: 'workspace'; workspace?: string }
  | { type: 'cancel' }
  | { type: 'nodes' }
  | { type: 'help' };

export interface ModelOption {
  id: string;
  label: string;
}

export interface WorkspaceOption {
  name: string;
  label: string;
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
  supportsWorkspace?: boolean;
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
  availableWorkspaces?: readonly WorkspaceOption[];
  onCancel?: (sessionId: string) => string[];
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

  // /use <target> | /switch <target> | 切换 <target> | use <single-token> (e.g. "use 1", "use default")
  const useMatch = /^(?:\/use|\/switch|切换)(?:\s+([\s\S]+))?$/i.exec(trimmed);
  if (useMatch) {
    return { type: 'use', target: (useMatch[1] ?? '').trim() };
  }
  const bareUseMatch = /^use\s+(\S+)$/i.exec(trimmed);
  if (bareUseMatch) {
    return { type: 'use', target: bareUseMatch[1]!.trim() };
  }

  // /route [target] | /adapter [target] | 路由 [target] | route [single-token] (e.g. "route", "route 1", "route agy")
  const routeMatch = /^(?:\/route|\/adapter|路由)(?:\s+([\s\S]+))?$/i.exec(trimmed);
  if (routeMatch) {
    const target = routeMatch[1]?.trim();
    return target ? { type: 'route', target } : { type: 'route' };
  }
  const bareRouteMatch = /^route(?:\s+(\S+))?$/i.exec(trimmed);
  if (bareRouteMatch) {
    const target = bareRouteMatch[1]?.trim();
    return target ? { type: 'route', target } : { type: 'route' };
  }

  // /model [target] | 模型 [target] | model [single-token]
  const modelMatch = /^(?:\/model|模型)(?:\s+([\s\S]+))?$/i.exec(trimmed);
  if (modelMatch) {
    const model = modelMatch[1]?.trim();
    return model ? { type: 'model', model } : { type: 'model' };
  }
  const bareModelMatch = /^model(?:\s+(\S+))?$/i.exec(trimmed);
  if (bareModelMatch) {
    const model = bareModelMatch[1]?.trim();
    return model ? { type: 'model', model } : { type: 'model' };
  }

  // /ws [target] | /workspace [target] | 工作区 [target] | ws [single-token]
  const wsMatch = /^(?:\/ws|\/workspace|工作区)(?:\s+([\s\S]+))?$/i.exec(trimmed);
  if (wsMatch) {
    const workspace = wsMatch[1]?.trim();
    return workspace ? { type: 'workspace', workspace } : { type: 'workspace' };
  }
  const bareWsMatch = /^ws(?:\s+(\S+))?$/i.exec(trimmed);
  if (bareWsMatch) {
    const workspace = bareWsMatch[1]?.trim();
    return workspace ? { type: 'workspace', workspace } : { type: 'workspace' };
  }

  // /cancel | /stop | stop | 取消 | 停止
  if (/^(?:\/cancel|\/stop|stop|取消|停止)$/i.test(trimmed)) {
    return { type: 'cancel' };
  }

  // /nodes | /workers | /status | nodes | 节点 | 在线节点 | 在线状态
  if (/^(?:\/nodes|\/workers|\/status|nodes|节点|在线节点|在线状态)$/i.test(trimmed)) {
    return { type: 'nodes' };
  }

  // /help | /commands | help | 帮助
  if (/^(?:\/help|\/commands|help|帮助)$/i.test(trimmed)) {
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
  return defaultTargetName ? `默认(${defaultTargetName})` : '未配置';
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
  const lines = ['编号列表（发「route 序号」秒切）：'];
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
      const top = matchingRuntimeWorkers[0]!;
      lines.push(
        `${idx}. ${target}（本地节点池 · ${matchingRuntimeWorkers.length}台在线，优先 ${top.label || top.workerId}）`,
      );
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

function resolveRuntimeProfile(
  target: string,
  defaultTargetName: string | null,
  onlineWorkers: readonly CommandWorkerInfo[] | undefined,
): { mode: 'cloud_bot' | 'local_agent'; effectiveTarget: string; supportsModel: boolean; supportsWorkspace: boolean } {
  const effectiveTarget = (target || defaultTargetName || '').trim();
  const lower = effectiveTarget.toLowerCase();
  if (!lower || lower === 'grok') {
    return { mode: 'cloud_bot', effectiveTarget: effectiveTarget || 'grok', supportsModel: false, supportsWorkspace: false };
  }
  const worker = (onlineWorkers ?? []).find(
    (w) => w.workerId.toLowerCase() === lower || w.runtime.toLowerCase() === lower,
  );
  if (worker) {
    return {
      mode: 'local_agent',
      effectiveTarget,
      supportsModel: worker.supportsModel !== false,
      supportsWorkspace: worker.supportsWorkspace !== false,
    };
  }
  const looksLocal = lower === 'agy' || lower === 'orca' || lower.endsWith('-agy') || lower.endsWith('-orca');
  return {
    mode: looksLocal ? 'local_agent' : 'cloud_bot',
    effectiveTarget,
    supportsModel: looksLocal,
    supportsWorkspace: looksLocal,
  };
}

/**
 * Orders models so the Top 8 curated主力 models always occupy indices 1..8 (when available),
 * followed by all remaining dynamically reported models (9..N), keeping numbering 100% consistent
 * between `model` and `model all`.
 */
function buildOrderedModels(reported: readonly ModelOption[] | undefined): {
  topModels: ModelOption[];
  allModels: ModelOption[];
} {
  if (!reported || reported.length === 0) {
    const list = [...CURATED_AGY_MODELS];
    return { topModels: list, allModels: list };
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
      const { previous, current } = store.createNewSession(cmd.name, '', now);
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
      lines.push('发送「use 序号」（如 use 2）快速切换会话。');
      return lines.join('\n');
    }

    case 'use': {
      if (!cmd.target) {
        return '请指定会话序号、名称或 ID，例如：use 2 或 /use default。发送 /list 查看编号。';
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

    case 'route': {
      const active = store.getActiveSession(now);
      const targetList = availableTargets.length ? availableTargets.join('、') : '无';
      if (!cmd.target) {
        const profile = resolveRuntimeProfile(active.target, defaultTargetName, ctx.onlineWorkers);
        const modeMeta =
          profile.mode === 'local_agent'
            ? ` | 模型：${active.model || '默认'} | 工作区：${active.workspace || '默认'}`
            : '（云端模式）';
        const lines = [
          `当前会话「${active.name}」路由：${formatTargetLabel(active.target, defaultTargetName)}${modeMeta}`,
          `已配置目标：${targetList}`,
          ...formatIndexedRouteLines(availableTargets, ctx.onlineWorkers),
          '发送「route 序号」（如 route 1）秒切，发送「route default」恢复默认。',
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
          return `序号 ${idx} 超出范围（当前共 ${availableTargets.length} 个可选目标）。发送 route 或 nodes 查看编号。`;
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

      store.setSessionTarget(active.id, matched, now);
      const label = matchedIndex !== null ? `[${matchedIndex}] ${matched}` : matched;
      return `已将会话「${active.name}」绑定到路由：${label}。后续消息将直接转发至该目标。`;
    }

    case 'model': {
      const active = store.getActiveSession(now);
      const { topModels, allModels } = buildOrderedModels(ctx.availableModels);
      const profile = resolveRuntimeProfile(active.target, defaultTargetName, ctx.onlineWorkers);
      const rawArg = (cmd.model ?? '').trim();
      const lowerArg = rawArg.toLowerCase();

      if (!rawArg || lowerArg === 'all' || lowerArg === '全部') {
        const showAll = lowerArg === 'all' || lowerArg === '全部';
        const display = showAll ? allModels : topModels;
        const lines = [
          `当前会话「${active.name}」模型：${active.model || '默认（agy 默认模型）'}`,
          ...(!profile.supportsModel
            ? [`提示：当前路由为 ${profile.effectiveTarget}（云端），不支持切换模型；切到本地 agy 节点后生效。`]
            : []),
          showAll
            ? `全部可用模型（共 ${allModels.length} 个，发「model 序号」秒切）：`
            : `常用模型 Top ${display.length}（发「model 序号」秒切，仅本地 agy 生效）：`,
          ...display.map((m, i) => `${i + 1}. ${m.label} (${m.id})`),
          ...(!showAll && allModels.length > display.length
            ? [`发送「model all」查看全部 ${allModels.length} 个模型，或「model default」恢复默认。`]
            : ['发送「model default」恢复默认，或直接输入完整模型 ID。']),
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
          return `序号 ${idx} 超出范围（当前共 ${allModels.length} 个可选模型）。发送 model 查看编号。`;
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
        } else if (!/^[a-zA-Z0-9._() -]{2,80}$/.test(rawArg)) {
          return `模型名称格式无效：「${rawArg}」。发送 model 查看编号列表。`;
        }
      }

      store.setSessionModel(active.id, chosenId, now);
      if (!profile.supportsModel) {
        return `已为会话「${active.name}」记录 agy 模型：${chosenLabel}。\n提示：当前路由为 ${profile.effectiveTarget}（不支持改模型），发送「route 2」切到本地 agy 节点后生效。`;
      }
      return `已将会话「${active.name}」模型切换为：${chosenLabel}。下一条发给 agy 的消息即生效。`;
    }

    case 'workspace': {
      const active = store.getActiveSession(now);
      const workspaces = ctx.availableWorkspaces ?? [];
      const profile = resolveRuntimeProfile(active.target, defaultTargetName, ctx.onlineWorkers);
      const rawArg = (cmd.workspace ?? '').trim();
      const lowerArg = rawArg.toLowerCase();

      if (!rawArg) {
        const lines = [
          `当前会话「${active.name}」工作区：${active.workspace || '默认（workspace）'}`,
          ...(!profile.supportsWorkspace
            ? [`提示：当前路由为 ${profile.effectiveTarget}（云端），不支持切换本地工作区；切到本地 agy 节点后生效。`]
            : []),
        ];
        if (workspaces.length === 0) {
          lines.push('当前没有在线本地节点上报工作区列表。');
        } else {
          lines.push('可选工作区（发「ws 序号」秒切）：');
          workspaces.forEach((w, i) => {
            const label = w.label && w.label !== w.name ? `${w.name}（${w.label}）` : w.name;
            lines.push(`${i + 1}. ${label}`);
          });
          lines.push('发送「ws default」恢复默认工作区。');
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
          return `序号 ${idx} 超出范围（当前共 ${workspaces.length} 个可选工作区）。发送 ws 查看编号。`;
        }
        pickedIdx = idx;
      } else {
        picked = workspaces.find((w) => w.name.toLowerCase() === lowerArg || w.label.toLowerCase() === lowerArg);
      }

      if (!picked) {
        return `未找到工作区「${rawArg}」。发送 ws 查看当前节点允许的工作区白名单。`;
      }

      store.setSessionWorkspace(active.id, picked.name, now);
      const display = pickedIdx !== null ? `[${pickedIdx}] ${picked.name}` : picked.name;
      if (!profile.supportsWorkspace) {
        return `已为会话「${active.name}」记录工作区：${display}。\n提示：当前路由为 ${profile.effectiveTarget}（不支持本地工作区），发送「route 2」切到本地 agy 节点后生效。`;
      }
      return `已将会话「${active.name}」工作区切换为：${display}。下一条发给 agy 的消息将在该目录执行。`;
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
      const modeMeta =
        profile.mode === 'local_agent'
          ? ` | 模型：${active.model || '默认'} | 工作区：${active.workspace || '默认'}`
          : '（云端）';
      const lines = [
        `当前会话「${active.name}」路由：${formatTargetLabel(active.target, defaultTargetName)}${modeMeta}`,
        nodeSummary,
        ...formatIndexedRouteLines(availableTargets, ctx.onlineWorkers),
      ];
      if (fallbackDesc) lines.push(fallbackDesc);
      lines.push('发「route 序号」切节点，「model」选模型，「ws」选工作区。');
      return lines.join('\n');
    }

    case 'help': {
      const active = store.getActiveSession(now);
      const profile = resolveRuntimeProfile(active.target, defaultTargetName, ctx.onlineWorkers);
      const workers = ctx.onlineWorkers ?? [];
      const readyCount = workers.filter((w) => w.ready !== false).length;
      const statusLine =
        profile.mode === 'local_agent'
          ? `当前：会话「${active.name}」| 路由 ${formatTargetLabel(active.target, defaultTargetName)} | 模型 ${active.model || '默认'} | 工作区 ${active.workspace || '默认'} | 就绪本地节点 ${readyCount}/${workers.length} 台`
          : `当前：会话「${active.name}」| 路由 ${formatTargetLabel(active.target, defaultTargetName)}（云端）| 就绪本地节点 ${readyCount}/${workers.length} 台`;

      return [
        'Weixin Agent Gateway 指令与能力说明',
        '（以下指令均在网关秒回，不消耗模型额度，斜杠 / 可省略）',
        '',
        '【一、会话与记忆】',
        '· /new [名称]（新对话 / 新会话）— 归档当前会话并开新会话',
        '· /list（会话列表）— 查看带编号的当前与历史会话',
        '· use <序号或名称>（/use / 切换）— 按序号秒切会话，如 use 2',
        '· 跨端记忆：切换 Mac 或云端 Grok 时自动同步上下文摘要与近期对话',
        '',
        '【二、路由与多机热备】',
        '· nodes（/nodes / 节点）— 查看在线 Mac、就绪状态与编号列表',
        '· route [序号|default]（/route / 路由）— 秒切云端 Grok 或指定 Mac，如 route 1 / route 2',
        '· 自动容灾：首选 Mac 离线或未登录自动切备用 Mac，全离线自动降级云端 Grok',
        '',
        '【三、本地 agy 专属（模型 & 工作区）】',
        '· model [序号|all|default]（/model / 模型）— 看常用 Top 8 或 model all 看全量并切换',
        '· ws [序号|default]（/ws / 工作区）— 切换本机白名单目录（如 workspace / iNote / 仓库）',
        '（提示：云端 Grok 模式不支持改模型与本地工作区）',
        '',
        '【四、任务控制与多模态】',
        '· stop（/cancel / 停止）— 立即中断正在执行的本地任务',
        '· 长任务满 30 秒自动推送进度提醒；回复末尾附「节点·模型·工作区」角标',
        '· 支持收发图片、PDF、zip 附件；本地生成图表/文件可原生回传微信',
        '· help（/help / 帮助）— 查看本说明',
        '',
        statusLine,
      ].join('\n');
    }
  }
}
