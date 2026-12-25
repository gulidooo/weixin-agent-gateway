// Zero-LLM Command Router: intercepts gateway control commands directly inside
// Cloudflare Worker / Durable Object before instant-ack, debounce, or webhook dispatch.
import type { SessionRecord, SessionStore } from './session-store';

export type ParsedGatewayCommand =
  | { type: 'new'; name?: string }
  | { type: 'list' }
  | { type: 'use'; target: string }
  | { type: 'route'; target?: string }
  | { type: 'nodes' }
  | { type: 'help' };

export interface CommandWorkerInfo {
  workerId: string;
  runtime: string;
  priority: number;
  label: string;
  lastSeenAgoMs: number;
}

export interface CommandContext {
  store: SessionStore;
  availableTargets: readonly string[];
  defaultTargetName: string | null;
  onlineWorkers?: readonly CommandWorkerInfo[];
  offlineFallbackTarget?: string | null;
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

  // /use <target> | /switch <target> | 切换 <target>
  const useMatch = /^(?:\/use|\/switch|切换)(?:\s+([\s\S]+))?$/i.exec(trimmed);
  if (useMatch) {
    return { type: 'use', target: (useMatch[1] ?? '').trim() };
  }

  // /route [target] | /adapter [target] | 路由 [target]
  const routeMatch = /^(?:\/route|\/adapter|路由)(?:\s+([\s\S]+))?$/i.exec(trimmed);
  if (routeMatch) {
    const target = routeMatch[1]?.trim();
    return target ? { type: 'route', target } : { type: 'route' };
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
  return defaultTargetName ? `默认(${defaultTargetName})` : '未配置';
}

function formatAgeLabel(ms: number): string {
  const sec = Math.max(0, Math.round(ms / 1000));
  if (sec < 5) return '刚刚活跃';
  if (sec < 60) return `${sec}秒前活跃`;
  return `${Math.round(sec / 60)}分钟前活跃`;
}

function formatOnlineWorkersLines(workers: readonly CommandWorkerInfo[] | undefined): string[] {
  if (!workers || workers.length === 0) return ['在线本地节点：无'];
  const lines = [`在线本地节点（${workers.length} 台）：`];
  for (const w of workers) {
    const title = w.label && w.label !== w.workerId ? `${w.label} (${w.workerId})` : w.workerId;
    lines.push(`- ${title} | ${w.runtime} | 优先级 ${w.priority} | ${formatAgeLabel(w.lastSeenAgoMs)}`);
  }
  return lines;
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
      for (const s of sessions) {
        lines.push(
          `[${formatStatusLabel(s.status)}] ${s.name} (${s.id}) | 路由：${formatTargetLabel(s.target, defaultTargetName)} | 消息：${s.messageCount} 条`,
        );
      }
      lines.push('');
      lines.push('发送「/use 会话名或ID」可切换会话。');
      return lines.join('\n');
    }

    case 'use': {
      if (!cmd.target) {
        return '请指定要切换的会话名或 ID，例如：/use default 或 切换 投资复盘。发送 /list 查看所有会话。';
      }
      const res = store.switchSession(cmd.target, now);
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
        const lines = [
          `当前会话「${active.name}」路由：${formatTargetLabel(active.target, defaultTargetName)}`,
          `已配置目标：${targetList}`,
        ];
        if (ctx.onlineWorkers && ctx.onlineWorkers.length > 0) {
          lines.push(...formatOnlineWorkersLines(ctx.onlineWorkers));
        }
        lines.push('发送「/route 目标名」绑定路由，发送「/route default」恢复默认。');
        return lines.join('\n');
      }

      const normalized = cmd.target.trim().toLowerCase();
      if (normalized === 'default' || normalized === 'reset' || normalized === '默认') {
        store.setSessionTarget(active.id, '', now);
        return `已将会话「${active.name}」恢复为默认路由：${defaultTargetName ?? '未配置'}。`;
      }

      const matched = availableTargets.find((t) => t.toLowerCase() === normalized);
      if (!matched) {
        return `未配置目标「${cmd.target}」。当前可用目标：${targetList}。`;
      }

      store.setSessionTarget(active.id, matched, now);
      return `已将会话「${active.name}」绑定到路由：${matched}。后续消息将直接转发至该目标。`;
    }

    case 'nodes': {
      const active = store.getActiveSession(now);
      const fallbackDesc =
        ctx.offlineFallbackTarget === undefined
          ? null
          : ctx.offlineFallbackTarget
            ? `全离线自动降级：${ctx.offlineFallbackTarget}`
            : '全离线策略：暂存队列等待节点上线';
      const lines = [
        `当前会话「${active.name}」路由：${formatTargetLabel(active.target, defaultTargetName)}`,
        ...formatOnlineWorkersLines(ctx.onlineWorkers),
      ];
      if (fallbackDesc) lines.push(fallbackDesc);
      lines.push('发送「/route agy」走在线本地节点（按优先级自动切换），或「/route 节点ID」指定某台设备。');
      return lines.join('\n');
    }

    case 'help': {
      return [
        'Weixin Agent Gateway 网关指令（零延迟本地执行）：',
        '1. /new [名称]（别名：新对话 / 新会话 / 开启新对话）— 归档当前会话并开启新会话',
        '2. /list（别名：会话列表 / 查看会话）— 查看当前与历史会话',
        '3. /use <名称或ID>（别名：/switch / 切换）— 切换活跃会话',
        '4. /route [目标]（别名：/adapter / 路由）— 查看或绑定当前会话的转发目标（如 grok / agy / orca）',
        '5. /nodes（别名：/workers / /status / 节点）— 查看在线 Mac 本地节点与降级策略',
        '6. /help（别名：/commands / 帮助）— 查看本帮助',
      ].join('\n');
    }
  }
}
