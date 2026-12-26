// Extended Console backend features:
// - PWA manifest & vector app icon + 365-day revocable device bookmarks
// - Quick Macros (reusable 1-tap prompt presets with {{variable}} support)
// - Interactive Multi-Turn Prompt Enhancer (system prompt + offline fallback)
// - Console Multimodal Uploads (atomic image/file + text dispatch from /console)
// - Dual-Engine Side-by-Side PK runs (pk_runs)

export const BOOKMARK_KEY_TTL_MS = 365 * 24 * 60 * 60 * 1000;
export const CONSOLE_UPLOAD_TTL_MS = 30 * 60 * 1000;
export const MAX_CONSOLE_UPLOAD_FILES = 6;
export const MAX_CONSOLE_UPLOAD_BYTES = 2 * 1024 * 1024; // 2 MiB per file (matches WeChat receive limit)

export const CREATE_CONSOLE_MACROS = `CREATE TABLE IF NOT EXISTS console_macros (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  icon TEXT NOT NULL DEFAULT '⚡',
  prompt TEXT NOT NULL,
  target TEXT NOT NULL DEFAULT '',
  model TEXT NOT NULL DEFAULT '',
  workspace TEXT NOT NULL DEFAULT '',
  use_count INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
)`;

export const CREATE_CONSOLE_UPLOADS = `CREATE TABLE IF NOT EXISTS console_uploads (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  kind TEXT NOT NULL,
  size INTEGER NOT NULL,
  data_base64 TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
)`;

export const CREATE_PK_RUNS = `CREATE TABLE IF NOT EXISTS pk_runs (
  id TEXT PRIMARY KEY,
  prompt TEXT NOT NULL,
  session_id TEXT NOT NULL DEFAULT '',
  target_a TEXT NOT NULL,
  target_b TEXT NOT NULL,
  status_a TEXT NOT NULL DEFAULT 'running',
  status_b TEXT NOT NULL DEFAULT 'running',
  result_a TEXT NOT NULL DEFAULT '',
  result_b TEXT NOT NULL DEFAULT '',
  meta_a TEXT NOT NULL DEFAULT '{}',
  meta_b TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
)`;

export type ConsoleMacroRecord = {
  id: string;
  name: string;
  icon: string;
  prompt: string;
  target: string;
  model: string;
  workspace: string;
  use_count: number;
  created_at: number;
  updated_at: number;
};

export type PkRunRecord = {
  id: string;
  prompt: string;
  session_id: string;
  target_a: string;
  target_b: string;
  status_a: string;
  status_b: string;
  result_a: string;
  result_b: string;
  meta_a: string;
  meta_b: string;
  created_at: number;
  updated_at: number;
};

export type ConsoleUploadRecord = {
  id: string;
  name: string;
  mime_type: string;
  kind: 'image' | 'file';
  size: number;
  data_base64: string;
  created_at: number;
  expires_at: number;
};

export function renderPwaManifest(): Response {
  const manifest = {
    name: 'Weixin Agent 控制台',
    short_name: 'Agent控制台',
    description: 'Weixin Agent Gateway 个人移动控制台 — 多 Mac 路由、实时直播、提示词增强与定时任务',
    start_url: '/console',
    scope: '/',
    display: 'standalone',
    background_color: '#f4f6f9',
    theme_color: '#2563eb',
    icons: [
      {
        src: '/console-icon.svg',
        sizes: 'any',
        type: 'image/svg+xml',
        purpose: 'any maskable',
      },
    ],
  };
  return new Response(JSON.stringify(manifest), {
    status: 200,
    headers: {
      'Content-Type': 'application/manifest+json; charset=utf-8',
      'Cache-Control': 'private, no-store',
    },
  });
}

export function renderConsoleAppIconSvg(): Response {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#2563eb"/>
      <stop offset="100%" stop-color="#1d4ed8"/>
    </linearGradient>
  </defs>
  <rect width="512" height="512" rx="116" fill="url(#bg)"/>
  <circle cx="256" cy="236" r="120" fill="#ffffff" fill-opacity="0.16"/>
  <path d="M158 214c0-54 44-96 98-96s98 42 98 96-44 96-98 96c-14 0-27-3-39-8l-46 24 12-43c-16-17-25-42-25-69z" fill="#ffffff"/>
  <circle cx="222" cy="214" r="14" fill="#2563eb"/>
  <circle cx="256" cy="214" r="14" fill="#2563eb"/>
  <circle cx="290" cy="214" r="14" fill="#2563eb"/>
  <rect x="148" y="346" width="216" height="44" rx="22" fill="#ffffff" fill-opacity="0.92"/>
  <circle cx="182" cy="368" r="10" fill="#16a34a"/>
  <rect x="206" y="361" width="128" height="14" rx="7" fill="#2563eb" fill-opacity="0.72"/>
</svg>`;
  return new Response(svg, {
    status: 200,
    headers: {
      'Content-Type': 'image/svg+xml; charset=utf-8',
      'Cache-Control': 'public, max-age=86400',
    },
  });
}

export const FAMILY_SAFE_MACROS: ReadonlyArray<ConsoleMacroRecord> = [
  {
    id: 'family-macro-travel',
    name: '周末亲子/旅行攻略',
    icon: '🗺️',
    prompt: '请帮我规划一份「{{目的地或天数}}」的轻松旅行/亲子出游攻略：按时间段安排行程、推荐特色美食、交通与避坑提示，用清晰表格汇总。',
    target: '',
    model: '',
    workspace: '',
    use_count: 0,
    created_at: 0,
    updated_at: 0,
  },
  {
    id: 'family-macro-study',
    name: '清晰讲题 / 知识点拆解',
    icon: '📚',
    prompt: '请用通俗易懂、循序渐进的方式讲解「{{题目或知识点}}」：先给核心思路，再分步推导，最后举一个类似例题帮助举一反三。',
    target: '',
    model: '',
    workspace: '',
    use_count: 0,
    created_at: 0,
    updated_at: 0,
  },
  {
    id: 'family-macro-recipe',
    name: '家常菜谱与营养搭配',
    icon: '🍳',
    prompt: '请根据「{{食材或人数}}」设计一份省时好吃的家常菜谱：给出食材清单、火候步骤、调味要点与营养搭配建议。',
    target: '',
    model: '',
    workspace: '',
    use_count: 0,
    created_at: 0,
    updated_at: 0,
  },
  {
    id: 'family-macro-writing',
    name: '文案润色与改写',
    icon: '✍️',
    prompt: '请帮我把下面这段文字润色成自然得体、重点清晰的版本（同时给 2 种风格参考）：\n{{原文内容}}',
    target: '',
    model: '',
    workspace: '',
    use_count: 0,
    created_at: 0,
    updated_at: 0,
  },
];

export const DEFAULT_MACROS: ReadonlyArray<Omit<ConsoleMacroRecord, 'use_count' | 'created_at' | 'updated_at'>> = [
  {
    id: 'macro-tech-analysis',
    name: '技术面区间分析',
    icon: '📈',
    prompt: '请对 {{标的}} 做最新技术面区间分析：给出当前趋势定性、核心均线位置、关键支撑区与压力区、量能与 MACD/RSI 状态，以及分情景操作建议（用表格汇总关键价位）。',
    target: '',
    model: '',
    workspace: '',
  },
  {
    id: 'macro-video-script',
    name: '短视频分镜策划',
    icon: '🎬',
    prompt: '请围绕「{{主题}}」策划一条 30 秒 9:16 竖屏爆款短视频：包含前 3 秒强钩子、逐镜头分镜表（景别/运镜/画面主体/光影色调/音效或旁白）、节奏卡点与可直接用于 AI 生成视频的英文提示词。',
    target: '',
    model: '',
    workspace: '',
  },
  {
    id: 'macro-git-summary',
    name: '今日代码改动总结',
    icon: '💻',
    prompt: '请检查当前工作区最近的 git status 和最近提交记录，整理成一份简明的工作日报（已完成项、核心改动文件、潜在风险与下一步建议）。',
    target: '',
    model: '',
    workspace: '',
  },
];

export function seedDefaultMacros(sql: SqlStorage, now = Date.now()): void {
  const existing = sql.exec<{ cnt: number }>('SELECT COUNT(*) AS cnt FROM console_macros').toArray()[0]?.cnt ?? 0;
  if (existing > 0) return;
  for (const m of DEFAULT_MACROS) {
    sql.exec(
      'INSERT OR IGNORE INTO console_macros (id,name,icon,prompt,target,model,workspace,use_count,created_at,updated_at) VALUES(?,?,?,?,?,?,?,0,?,?)',
      m.id,
      m.name,
      m.icon,
      m.prompt,
      m.target,
      m.model,
      m.workspace,
      now,
      now,
    );
  }
}

export function listMacros(sql: SqlStorage): ConsoleMacroRecord[] {
  seedDefaultMacros(sql);
  return sql
    .exec<ConsoleMacroRecord>(
      'SELECT id,name,icon,prompt,target,model,workspace,use_count,created_at,updated_at FROM console_macros ORDER BY use_count DESC, updated_at DESC LIMIT 40',
    )
    .toArray();
}

export function saveMacro(
  sql: SqlStorage,
  input: {
    id?: string;
    name: string;
    icon?: string;
    prompt: string;
    target?: string;
    model?: string;
    workspace?: string;
  },
  now = Date.now(),
): ConsoleMacroRecord {
  const name = input.name.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 48);
  const prompt = input.prompt.trim().slice(0, 6000);
  if (!name) throw new Error('宏名称不能为空');
  if (!prompt) throw new Error('提示词内容不能为空');
  const icon = (input.icon ?? '⚡').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 8) || '⚡';
  const target = (input.target ?? '').trim().slice(0, 64);
  const model = (input.model ?? '').trim().slice(0, 80);
  const workspace = (input.workspace ?? '').trim().slice(0, 80);
  const id = input.id?.trim() || `macro-${crypto.randomUUID().slice(0, 12)}`;

  const existing = sql
    .exec<{ created_at: number; use_count: number }>('SELECT created_at,use_count FROM console_macros WHERE id=?', id)
    .toArray()[0];

  if (existing) {
    sql.exec(
      'UPDATE console_macros SET name=?,icon=?,prompt=?,target=?,model=?,workspace=?,updated_at=? WHERE id=?',
      name,
      icon,
      prompt,
      target,
      model,
      workspace,
      now,
      id,
    );
  } else {
    sql.exec(
      'INSERT INTO console_macros (id,name,icon,prompt,target,model,workspace,use_count,created_at,updated_at) VALUES(?,?,?,?,?,?,?,0,?,?)',
      id,
      name,
      icon,
      prompt,
      target,
      model,
      workspace,
      now,
      now,
    );
  }
  return {
    id,
    name,
    icon,
    prompt,
    target,
    model,
    workspace,
    use_count: existing?.use_count ?? 0,
    created_at: existing?.created_at ?? now,
    updated_at: now,
  };
}

export function deleteMacro(sql: SqlStorage, id: string): boolean {
  const clean = id.trim();
  if (!clean) return false;
  const rows = sql.exec<{ id: string }>('DELETE FROM console_macros WHERE id=? RETURNING id', clean).toArray();
  return rows.length > 0;
}

export function bumpMacroUseCount(sql: SqlStorage, id: string, now = Date.now()): void {
  if (!id.trim()) return;
  try {
    sql.exec('UPDATE console_macros SET use_count=use_count+1, updated_at=? WHERE id=?', now, id.trim());
  } catch {
    // best-effort
  }
}

export type PromptEnhanceCategory = 'auto' | 'video' | 'code' | 'finance' | 'writing';

export interface PromptEnhanceTurn {
  role: 'user' | 'assistant';
  content: string;
}

export interface PromptEnhanceOutput {
  enhancedPrompt: string;
  notes: string;
  suggestions: string[];
  engine: string;
}

const CATEGORY_HINTS: Record<PromptEnhanceCategory, string> = {
  auto: '先自动判断用户的真实领域（视频制作/分镜、软件开发、投研分析、文案策划或通用任务），然后按该领域最高专业标准补全结构。',
  video:
    '领域锁定【视频/分镜与AI视频制作】：请补全核心创意钩子（前3秒）、画幅与时长（如 9:16 竖屏）、视觉风格与光影色调、镜头分镜表（景别/运镜/动作/音效ASMR或台词节奏）、一致性约束与禁忌项。',
  code:
    '领域锁定【编程/工程开发】：请补全背景目标、技术栈与边界约束、验收标准、边缘场景处理、测试验证步骤与交付格式要求。',
  finance:
    '领域锁定【投研/行情分析】：请补全分析维度（基本面/技术面/估值/资金面/催化与风险）、数据口径时间要求、关键支撑压力位表格、分情景应对策略与明确结论前置。',
  writing:
    '领域锁定【内容创作/文案】：请补全目标受众、核心观点、语气风格、结构大纲、信息密度/字数控制与去 AI 腔约束。',
};

export function buildPromptEnhanceMetaPrompt(params: {
  draft: string;
  category: PromptEnhanceCategory;
  currentPrompt?: string;
  refinement?: string;
  history?: PromptEnhanceTurn[];
}): string {
  const catHint = CATEGORY_HINTS[params.category] ?? CATEGORY_HINTS.auto;
  const lines = [
    '你是一名顶级提示词工程师（Prompt Architect）。你的唯一任务是：把用户的一句话想法或修改意见，改写成一份可以直接发送给 AI Agent 执行的【专业、详尽、可执行、无废话】的高质量提示词。',
    catHint,
    '',
    '【输出格式强制要求】',
    '请严格只输出一个合法的 JSON 对象（不要用 Markdown 代码块包裹，不要输出额外前后缀），字段如下：',
    '{',
    '  "enhancedPrompt": "可直接复制发送给 AI 的完整增强后提示词（清晰分段、有明确目标/细节规范/输出格式与约束，中文为主，如涉及画风/视频模型关键词可自然附英文）",',
    '  "notes": "用 1~2 句简短中文解释本次补全/修改了哪些关键专业维度",',
    '  "suggestions": ["3~4 条简短的下一步微调建议（每条 6~16 字，方便用户一键点击迭代）"]',
    '}',
  ];

  if (params.currentPrompt && params.refinement) {
    lines.push(
      '',
      '【当前已有提示词版本】',
      params.currentPrompt.slice(0, 6000),
      '',
      '【用户本轮修改/微调意见】',
      params.refinement.slice(0, 2000),
    );
  } else {
    lines.push('', '【用户原始一句话想法】', params.draft.slice(0, 3000));
  }

  if (params.history && params.history.length > 0) {
    lines.push('', '【此前微调脉络（供保持连贯性）】');
    for (const h of params.history.slice(-6)) {
      lines.push(`${h.role === 'user' ? '用户' : '助手'}：${h.content.slice(0, 400)}`);
    }
  }
  return lines.join('\n');
}

export function parsePromptEnhanceResponse(rawText: string, engine: string): PromptEnhanceOutput {
  const trimmed = rawText.trim();
  const stripped = trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  const tryParse = (candidate: string): PromptEnhanceOutput | null => {
    try {
      const obj = JSON.parse(candidate) as Record<string, unknown>;
      const ep = typeof obj.enhancedPrompt === 'string' ? obj.enhancedPrompt.trim() : '';
      if (!ep) return null;
      const notes = typeof obj.notes === 'string' ? obj.notes.trim().slice(0, 240) : '已按专业结构补全提示词细节。';
      const suggestions = Array.isArray(obj.suggestions)
        ? obj.suggestions
            .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
            .map((x) => x.trim().slice(0, 32))
            .slice(0, 4)
        : ['精简篇幅更干练', '补充输出格式表格', '增加反例与约束'];
      return { enhancedPrompt: ep, notes, suggestions, engine };
    } catch {
      return null;
    }
  };

  const direct = tryParse(stripped);
  if (direct) return direct;

  const firstBrace = stripped.indexOf('{');
  const lastBrace = stripped.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    const inner = tryParse(stripped.slice(firstBrace, lastBrace + 1));
    if (inner) return inner;
  }

  return {
    enhancedPrompt: trimmed,
    notes: '已生成增强版提示词，你可以继续提修改意见或直接编辑后派发。',
    suggestions: ['语气更简洁直接', '补充具体约束与边界', '增加分步骤输出要求'],
    engine,
  };
}

/** Deterministic zero-node fallback when all local Macs are offline. */
export function buildOfflinePromptEnhancement(params: {
  draft: string;
  category: PromptEnhanceCategory;
  currentPrompt?: string;
  refinement?: string;
}): PromptEnhanceOutput {
  const base = (params.currentPrompt || params.draft).trim();
  const cat = params.category === 'auto'
    ? /视频|分镜|短片|剪辑|镜头|运镜|拍摄|ASMR|动画/i.test(base)
      ? 'video'
      : /代码|重构|bug|接口|函数|脚本|部署|测试/i.test(base)
        ? 'code'
        : /股|财报|均线|支撑|估值|K线|仓位|行情/i.test(base)
          ? 'finance'
          : 'writing'
    : params.category;

  if (params.currentPrompt && params.refinement) {
    return {
      enhancedPrompt: `${params.currentPrompt.trim()}\n\n【补充调整要求】\n- ${params.refinement.trim()}`,
      notes: '当前无在线本地 Mac，已用离线模板把你的微调意见合并进提示词（Mac 上线后将由 AI 深度重写）。',
      suggestions: ['再补充具体目标受众', '明确输出字数与结构', '加上禁止事项'],
      engine: 'offline-template',
    };
  }

  const templates: Record<Exclude<PromptEnhanceCategory, 'auto'>, { prompt: string; suggestions: string[] }> = {
    video: {
      prompt: [
        `【创作目标】围绕「${base}」生成一套可直接落地制作的短视频方案与提示词。`,
        '【画幅与节奏】9:16 竖屏，总时长 20–30 秒，前 3 秒必须出现强视觉冲突或悬念钩子。',
        '【视觉与光影】写实自然光质感，固定主体外观与场景一致性，避免画面闪烁与肢体畸变。',
        '【逐镜头分镜表】请用表格列出 4–6 个镜头：镜头号 | 时长 | 景别与运镜 | 画面主体动作 | 光影色彩 | 音效/ASMR 或字幕。',
        '【生成提示词】每个镜头附一条精炼英文 Prompt，并给出剪辑转场与收尾记忆点建议。',
      ].join('\n'),
      suggestions: ['改成 15 秒极速节奏', '纯无声 ASMR 风格', '加一个反转结尾', '指定电影胶片色调'],
    },
    code: {
      prompt: [
        `【需求目标】${base}`,
        '【工程约束】保持最小改动面、遵循现有代码风格与类型严格检查，不引入不必要依赖，确保向后兼容。',
        '【交付步骤】1) 先给出简明设计方案与涉及文件清单；2) 实现核心逻辑并处理边界/异常情况；3) 补充对应单元测试并跑通全部校验；4) 输出变更摘要与验证结果。',
      ].join('\n'),
      suggestions: ['只要设计方案先别改代码', '重点考虑并发与性能', '要求附带回归测试'],
    },
    finance: {
      prompt: [
        `【分析主题】${base}`,
        '【分析框架】请按以下顺序输出：1) 一句话核心定性；2) 关键价格区间/支撑位与压力位（Markdown 表格）；3) 核心基本面与催化剂；4) 主要风险点；5) 分情景操作策略（乐观/中性/悲观）。',
        '【口径要求】明确标注数据截止日期，不臆造未核实数字，结论先行、精炼直接。',
      ].join('\n'),
      suggestions: ['只看短线 1-2 周技术面', '对比同行业竞品估值', '补充期权/仓位风控建议'],
    },
    writing: {
      prompt: [
        `【写作任务】${base}`,
        '【内容要求】结构清晰、结论先行、案例具体、杜绝空洞套话与 AI 腔；重点用加粗或要点列表突出。',
        '【输出格式】先给 3 个备选标题，再输出完整正文，并在末尾附一条 50 字以内的精华摘要。',
      ].join('\n'),
      suggestions: ['改成更口语化/小红书风格', '压缩到 300 字以内', '增加对比表格与数据支撑'],
    },
  };

  const chosen = templates[cat];
  return {
    enhancedPrompt: chosen.prompt,
    notes: '已按领域专业框架自动补全维度（在线 Mac 可用时会由 AI 深度定制），可继续输入修改意见迭代。',
    suggestions: chosen.suggestions,
    engine: 'offline-template',
  };
}

export function storeConsoleUploads(
  sql: SqlStorage,
  files: Array<{ name: string; mimeType: string; base64: string }>,
  now = Date.now(),
): Array<{ id: string; name: string; mimeType: string; kind: 'image' | 'file'; size: number }> {
  sql.exec('DELETE FROM console_uploads WHERE expires_at <= ?', now);
  if (!Array.isArray(files) || files.length === 0) return [];
  if (files.length > MAX_CONSOLE_UPLOAD_FILES) {
    throw new Error(`单次最多上传 ${MAX_CONSOLE_UPLOAD_FILES} 个附件`);
  }
  const stored: Array<{ id: string; name: string; mimeType: string; kind: 'image' | 'file'; size: number }> = [];
  for (const f of files) {
    const rawB64 = String(f.base64 || '')
      .replace(/^data:[^;]+;base64,/, '')
      .replace(/\s+/g, '');
    if (!rawB64) continue;
    // Quick decoded byte length estimation
    const padding = rawB64.endsWith('==') ? 2 : rawB64.endsWith('=') ? 1 : 0;
    const estBytes = Math.floor((rawB64.length * 3) / 4) - padding;
    if (estBytes <= 0 || estBytes > MAX_CONSOLE_UPLOAD_BYTES) {
      throw new Error(`单个附件大小须不超过 ${Math.round(MAX_CONSOLE_UPLOAD_BYTES / 1024 / 1024)} MB`);
    }
    const cleanName =
      String(f.name || 'upload.bin')
        .replace(/[\u0000-\u001f\u007f/\\]/g, '_')
        .trim()
        .slice(0, 120) || 'upload.bin';
    const mimeType = String(f.mimeType || 'application/octet-stream').trim().slice(0, 80) || 'application/octet-stream';
    const kind: 'image' | 'file' = mimeType.toLowerCase().startsWith('image/') ? 'image' : 'file';
    const id = 'up-' + crypto.randomUUID().replace(/-/g, '').slice(0, 20);
    sql.exec(
      'INSERT INTO console_uploads (id,name,mime_type,kind,size,data_base64,created_at,expires_at) VALUES(?,?,?,?,?,?,?,?)',
      id,
      cleanName,
      mimeType,
      kind,
      estBytes,
      rawB64,
      now,
      now + CONSOLE_UPLOAD_TTL_MS,
    );
    stored.push({ id, name: cleanName, mimeType, kind, size: estBytes });
  }
  // Keep table bounded
  sql.exec('DELETE FROM console_uploads WHERE id NOT IN (SELECT id FROM console_uploads ORDER BY created_at DESC LIMIT 30)');
  return stored;
}

export function getConsoleUpload(sql: SqlStorage, id: string, now = Date.now()): ConsoleUploadRecord | null {
  const clean = id.trim();
  if (!clean) return null;
  const row = sql
    .exec<ConsoleUploadRecord>(
      'SELECT id,name,mime_type,kind,size,data_base64,created_at,expires_at FROM console_uploads WHERE id=? AND expires_at>?',
      clean,
      now,
    )
    .toArray()[0];
  return row ?? null;
}
