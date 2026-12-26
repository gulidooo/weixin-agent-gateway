// Multi-Tenant Visa & Guardrail Management for Weixin Agent Gateway Console.
// Replaces legacy "bookmark" URLs with role-scoped Visas (Owner vs Family),
// one-time activation tickets (burn-on-first-use -> HttpOnly cookie),
// and fine-grained workspace/path/engine guardrails.

import { randomToken, sha256 } from './oauth-crypto';

export type VisaRole = 'owner_master' | 'owner_standard' | 'family';

export type VisaGuardrails = {
  /** Empty array = allow all online engines; non-empty = whitelist of runtime/worker IDs */
  allowedEngines: string[];
  /** Forbidden workspace / directory / path patterns (case-insensitive substring/segment match) */
  blockedPaths: string[];
  /** Feature toggles for family visas */
  allowPromptEnhance: boolean;
  allowMediaUpload: boolean;
  allowMacros: boolean;
  /** Restrict local CLI tools/file-write in family turns (true = safe read/chat guardrail) */
  restrictSensitiveTools: boolean;
};

export const DEFAULT_FAMILY_BLOCKED_PATHS = ['inote/personal', 'personal', '.env', '.ssh', '.gnupg', '.aws'];

export const CREATE_CONSOLE_VISAS = `CREATE TABLE IF NOT EXISTS console_visas (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  role TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  guardrails_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  last_used_at INTEGER
)`;

export const CREATE_VISA_TOKENS = `CREATE TABLE IF NOT EXISTS visa_tokens (
  token_hash TEXT PRIMARY KEY,
  visa_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER
)`;

export type ConsoleVisaRow = {
  id: string;
  label: string;
  role: string;
  tenant_id: string;
  guardrails_json: string;
  status: string;
  created_at: number;
  expires_at: number;
  last_used_at: number | null;
};

export type VisaSummary = {
  id: string;
  label: string;
  role: VisaRole;
  tenantId: string;
  guardrails: VisaGuardrails;
  status: 'active' | 'paused' | 'revoked';
  createdAt: number;
  expiresAt: number;
  lastUsedAt: number | null;
};

export type AuthContext = {
  authenticated: boolean;
  visaId: string;
  label: string;
  role: VisaRole;
  tenantId: string;
  guardrails: VisaGuardrails;
  isMaster: boolean;
  isFamily: boolean;
  ttlSeconds: number;
};

export const OWNER_DEFAULT_GUARDRAILS: VisaGuardrails = {
  allowedEngines: [],
  blockedPaths: [],
  allowPromptEnhance: true,
  allowMediaUpload: true,
  allowMacros: true,
  restrictSensitiveTools: false,
};

export function sanitizeGuardrails(role: VisaRole, raw?: Partial<VisaGuardrails>): VisaGuardrails {
  if (role === 'owner_master' || role === 'owner_standard') {
    return { ...OWNER_DEFAULT_GUARDRAILS };
  }
  const cleanEngines = Array.isArray(raw?.allowedEngines)
    ? raw!.allowedEngines
        .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
        .map((x) => x.trim().slice(0, 64))
        .slice(0, 20)
    : [];
  const rawBlocked = Array.isArray(raw?.blockedPaths)
    ? raw!.blockedPaths
    : typeof (raw as unknown as { blockedPathsText?: string })?.blockedPathsText === 'string'
      ? String((raw as unknown as { blockedPathsText?: string }).blockedPathsText).split(/[,;\n，；]+/)
      : DEFAULT_FAMILY_BLOCKED_PATHS;
  const blockedSet = new Set<string>(['.env', '.ssh', '.gnupg', '.aws']);
  for (const item of rawBlocked) {
    if (typeof item !== 'string') continue;
    const cleaned = item.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').trim().slice(0, 120);
    if (cleaned) blockedSet.add(cleaned);
  }
  return {
    allowedEngines: cleanEngines,
    blockedPaths: Array.from(blockedSet).slice(0, 30),
    allowPromptEnhance: raw?.allowPromptEnhance !== false,
    allowMediaUpload: raw?.allowMediaUpload !== false,
    allowMacros: raw?.allowMacros !== false,
    restrictSensitiveTools: raw?.restrictSensitiveTools !== false,
  };
}

export function parseGuardrails(role: VisaRole, jsonStr: string): VisaGuardrails {
  if (role === 'owner_master' || role === 'owner_standard') return { ...OWNER_DEFAULT_GUARDRAILS };
  try {
    const parsed = JSON.parse(jsonStr) as Partial<VisaGuardrails>;
    return sanitizeGuardrails(role, parsed);
  } catch {
    return sanitizeGuardrails(role, undefined);
  }
}

export function normalizeRole(raw: string): VisaRole {
  if (raw === 'owner_master') return 'owner_master';
  if (raw === 'owner_standard') return 'owner_standard';
  return 'family';
}

export function toVisaSummary(row: ConsoleVisaRow): VisaSummary {
  const role = normalizeRole(row.role);
  return {
    id: row.id,
    label: row.label,
    role,
    tenantId: row.tenant_id,
    guardrails: parseGuardrails(role, row.guardrails_json),
    status: row.status === 'paused' ? 'paused' : row.status === 'revoked' ? 'revoked' : 'active',
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    lastUsedAt: row.last_used_at,
  };
}

export function listVisas(sql: SqlStorage, now = Date.now()): VisaSummary[] {
  sql.exec("DELETE FROM visa_tokens WHERE expires_at <= ? OR (kind='activate' AND used_at IS NOT NULL AND used_at < ?)", now, now - 86_400_000);
  const rows = sql
    .exec<ConsoleVisaRow>("SELECT * FROM console_visas WHERE status <> 'revoked' AND expires_at > ? ORDER BY created_at DESC LIMIT 40", now)
    .toArray();
  return rows.map(toVisaSummary);
}

export const OWNER_COOKIE_TTL_MS = 180 * 24 * 60 * 60 * 1000; // 180 days HttpOnly cookie
export const FAMILY_VISA_TTL_MS = 365 * 24 * 60 * 60 * 1000; // 365 days family visa validity
export const OWNER_HANDOFF_TICKET_TTL_MS = 5 * 60 * 1000; // 5 min one-time Safari handoff
export const FAMILY_ACTIVATE_TICKET_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days one-time family invite link

/** Creates a role-scoped Visa rule card without minting any bearer activation URL (used by Pattern A Device Pairing). */
export function createVisaRecord(
  sql: SqlStorage,
  params: {
    label: string;
    role: VisaRole;
    guardrails?: Partial<VisaGuardrails>;
    ttlDays?: number;
    now?: number;
  },
): VisaSummary {
  const now = params.now ?? Date.now();
  const role = params.role;
  const label =
    params.label.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 48) ||
    (role === 'family' ? '家人签证' : role === 'owner_master' ? '主人高权限设备' : '主人自用设备');
  const id = 'visa-' + crypto.randomUUID().replace(/-/g, '').slice(0, 14);
  const tenantId = role === 'family' ? id : 'owner';
  const guardrails = sanitizeGuardrails(role, params.guardrails);
  const ttlMs =
    typeof params.ttlDays === 'number' && Number.isFinite(params.ttlDays) && params.ttlDays > 0
      ? Math.min(365, Math.max(1, Math.round(params.ttlDays))) * 86_400_000
      : role === 'family'
        ? FAMILY_VISA_TTL_MS
        : OWNER_COOKIE_TTL_MS;
  const expiresAt = now + ttlMs;

  sql.exec(
    "INSERT INTO console_visas (id,label,role,tenant_id,guardrails_json,status,created_at,expires_at,last_used_at) VALUES(?,?,?,?,?,'active',?,?,NULL)",
    id,
    label,
    role,
    tenantId,
    JSON.stringify(guardrails),
    now,
    expiresAt,
  );
  const row = sql.exec<ConsoleVisaRow>('SELECT * FROM console_visas WHERE id=?', id).toArray()[0]!;
  return toVisaSummary(row);
}

export function findActiveVisaByIdOrLabel(
  sql: SqlStorage,
  query: string,
  expectedRole?: VisaRole,
  now = Date.now(),
): VisaSummary | null {
  const clean = query.trim();
  if (!clean) return null;
  const rows = sql
    .exec<ConsoleVisaRow>("SELECT * FROM console_visas WHERE status='active' AND expires_at>? ORDER BY created_at DESC LIMIT 40", now)
    .toArray();
  const filtered = expectedRole ? rows.filter((r) => normalizeRole(r.role) === expectedRole) : rows;
  const exactId = filtered.find((r) => r.id === clean);
  if (exactId) return toVisaSummary(exactId);
  const lower = clean.toLowerCase();
  const exactLabel = filtered.find((r) => r.label.trim().toLowerCase() === lower);
  if (exactLabel) return toVisaSummary(exactLabel);
  return null;
}

export async function createVisaAndTicket(
  sql: SqlStorage,
  params: {
    label: string;
    role: VisaRole;
    guardrails?: Partial<VisaGuardrails>;
    ttlDays?: number;
    now?: number;
  },
): Promise<{ visa: VisaSummary; activationTicket: string; ticketExpiresAt: number }> {
  const now = params.now ?? Date.now();
  const role = params.role;
  const label =
    params.label.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 48) ||
    (role === 'family' ? '家人签证' : role === 'owner_master' ? '主人高权限设备' : '主人自用设备');
  const id = 'visa-' + crypto.randomUUID().replace(/-/g, '').slice(0, 14);
  const tenantId = role === 'family' ? id : 'owner';
  const guardrails = sanitizeGuardrails(role, params.guardrails);
  const ttlMs =
    typeof params.ttlDays === 'number' && Number.isFinite(params.ttlDays) && params.ttlDays > 0
      ? Math.min(365, Math.max(1, Math.round(params.ttlDays))) * 86_400_000
      : role === 'family'
        ? FAMILY_VISA_TTL_MS
        : OWNER_COOKIE_TTL_MS;
  const expiresAt = now + ttlMs;

  sql.exec(
    "INSERT INTO console_visas (id,label,role,tenant_id,guardrails_json,status,created_at,expires_at,last_used_at) VALUES(?,?,?,?,?,'active',?,?,NULL)",
    id,
    label,
    role,
    tenantId,
    JSON.stringify(guardrails),
    now,
    expiresAt,
  );

  const activationTicket = 'actv_' + randomToken();
  const ticketHash = await sha256(activationTicket);
  const ticketExpiresAt = now + (role === 'family' ? FAMILY_ACTIVATE_TICKET_TTL_MS : OWNER_HANDOFF_TICKET_TTL_MS);
  sql.exec(
    "INSERT INTO visa_tokens (token_hash,visa_id,kind,created_at,expires_at,used_at) VALUES(?,?,'activate',?,?,NULL)",
    ticketHash,
    id,
    now,
    ticketExpiresAt,
  );

  const row = sql.exec<ConsoleVisaRow>('SELECT * FROM console_visas WHERE id=?', id).toArray()[0]!;
  return { visa: toVisaSummary(row), activationTicket, ticketExpiresAt };
}

/** Issues a fresh one-time activation ticket for an existing active visa (e.g., family member got a new phone). */
export async function mintActivationTicketForVisa(
  sql: SqlStorage,
  visaId: string,
  now = Date.now(),
): Promise<{ visa: VisaSummary; activationTicket: string; ticketExpiresAt: number }> {
  const row = sql.exec<ConsoleVisaRow>("SELECT * FROM console_visas WHERE id=? AND status='active' AND expires_at>?", visaId.trim(), now).toArray()[0];
  if (!row) throw new Error('签证不存在或已暂停/作废');
  const visa = toVisaSummary(row);
  const activationTicket = 'actv_' + randomToken();
  const ticketHash = await sha256(activationTicket);
  const ticketExpiresAt = now + (visa.role === 'family' ? FAMILY_ACTIVATE_TICKET_TTL_MS : OWNER_HANDOFF_TICKET_TTL_MS);
  sql.exec(
    "INSERT INTO visa_tokens (token_hash,visa_id,kind,created_at,expires_at,used_at) VALUES(?,?,'activate',?,?,NULL)",
    ticketHash,
    visa.id,
    now,
    ticketExpiresAt,
  );
  return { visa, activationTicket, ticketExpiresAt };
}

/** Atomically redeems a one-time activation ticket into a long-lived HttpOnly session token (burns ticket immediately!). */
export async function redeemActivationTicket(
  sql: SqlStorage,
  rawTicket: string,
  now = Date.now(),
): Promise<{ ok: true; sessionToken: string; ttlSeconds: number; visa: VisaSummary } | { ok: false; error: string }> {
  const clean = rawTicket.trim();
  if (!clean || clean.length < 16 || clean.length > 128) return { ok: false, error: '无效激活码' };
  const hash = await sha256(clean);
  const tokRow = sql
    .exec<{ token_hash: string; visa_id: string; used_at: number | null; expires_at: number }>(
      "SELECT token_hash,visa_id,used_at,expires_at FROM visa_tokens WHERE token_hash=? AND kind='activate'",
      hash,
    )
    .toArray()[0];
  if (!tokRow) return { ok: false, error: '激活链接无效或已失效' };
  if (tokRow.used_at !== null) return { ok: false, error: '该一次性激活链接已被使用并自动焚毁，请向主人重新获取' };
  if (tokRow.expires_at <= now) return { ok: false, error: '激活链接已过期，请重新签发' };

  const visaRow = sql
    .exec<ConsoleVisaRow>("SELECT * FROM console_visas WHERE id=? AND status='active' AND expires_at>?", tokRow.visa_id, now)
    .toArray()[0];
  if (!visaRow) return { ok: false, error: '对应签证已被暂停或吊销' };

  // Burn one-time ticket atomically
  sql.exec('UPDATE visa_tokens SET used_at=? WHERE token_hash=?', now, hash);

  const sessionToken = 'vs_' + randomToken();
  const sessHash = await sha256(sessionToken);
  const sessExpires = Math.min(visaRow.expires_at, now + OWNER_COOKIE_TTL_MS);
  sql.exec(
    "INSERT INTO visa_tokens (token_hash,visa_id,kind,created_at,expires_at,used_at) VALUES(?,?,'cookie',?,?,NULL)",
    sessHash,
    visaRow.id,
    now,
    sessExpires,
  );
  sql.exec('UPDATE console_visas SET last_used_at=? WHERE id=?', now, visaRow.id);

  return {
    ok: true,
    sessionToken,
    ttlSeconds: Math.max(300, Math.floor((sessExpires - now) / 1000)),
    visa: toVisaSummary(visaRow),
  };
}

/** Mints a direct HttpOnly session cookie token for an already-verified Visa (e.g., after WebAuthn Passkey or Owner token unlock). */
export async function mintCookieTokenForVisa(
  sql: SqlStorage,
  visaId: string,
  now = Date.now(),
): Promise<{ sessionToken: string; ttlSeconds: number; visa: VisaSummary }> {
  const visaRow = sql
    .exec<ConsoleVisaRow>("SELECT * FROM console_visas WHERE id=? AND status='active' AND expires_at>?", visaId.trim(), now)
    .toArray()[0];
  if (!visaRow) throw new Error('签证已失效或被暂停');
  const sessionToken = 'vs_' + randomToken();
  const sessHash = await sha256(sessionToken);
  const sessExpires = Math.min(visaRow.expires_at, now + OWNER_COOKIE_TTL_MS);
  sql.exec(
    "INSERT INTO visa_tokens (token_hash,visa_id,kind,created_at,expires_at,used_at) VALUES(?,?,'cookie',?,?,NULL)",
    sessHash,
    visaRow.id,
    now,
    sessExpires,
  );
  sql.exec('UPDATE console_visas SET last_used_at=? WHERE id=?', now, visaRow.id);
  return {
    sessionToken,
    ttlSeconds: Math.max(300, Math.floor((sessExpires - now) / 1000)),
    visa: toVisaSummary(visaRow),
  };
}

/** Resolves a `vs_...` Visa cookie token into its full AuthContext (checking active status & expiry). */
export async function validateVisaCookieToken(sql: SqlStorage, rawToken: string, now = Date.now()): Promise<AuthContext | null> {
  if (!rawToken || !rawToken.startsWith('vs_') || rawToken.length < 20 || rawToken.length > 128) return null;
  const hash = await sha256(rawToken);
  const row = sql
    .exec<ConsoleVisaRow & { tok_exp: number }>(
      `SELECT v.*, t.expires_at AS tok_exp
       FROM visa_tokens t
       JOIN console_visas v ON v.id = t.visa_id
       WHERE t.token_hash=? AND t.kind='cookie' AND t.expires_at>? AND v.status='active' AND v.expires_at>?`,
      hash,
      now,
      now,
    )
    .toArray()[0];
  if (!row) return null;
  try {
    sql.exec('UPDATE console_visas SET last_used_at=? WHERE id=?', now, row.id);
  } catch {
    // best-effort
  }
  const visa = toVisaSummary(row);
  return {
    authenticated: true,
    visaId: visa.id,
    label: visa.label,
    role: visa.role,
    tenantId: visa.tenantId,
    guardrails: visa.guardrails,
    isMaster: visa.role === 'owner_master',
    isFamily: visa.role === 'family',
    ttlSeconds: Math.max(60, Math.floor((Math.min(row.tok_exp, row.expires_at) - now) / 1000)),
  };
}

export function updateVisaGuardrails(
  sql: SqlStorage,
  visaId: string,
  patch: { label?: string; status?: 'active' | 'paused'; guardrails?: Partial<VisaGuardrails> },
  now = Date.now(),
): VisaSummary {
  const row = sql.exec<ConsoleVisaRow>("SELECT * FROM console_visas WHERE id=? AND status<>'revoked'", visaId.trim()).toArray()[0];
  if (!row) throw new Error('签证不存在或已吊销');
  const role = normalizeRole(row.role);
  const nextLabel =
    typeof patch.label === 'string' && patch.label.trim()
      ? patch.label.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 48)
      : row.label;
  const nextStatus = patch.status === 'paused' ? 'paused' : patch.status === 'active' ? 'active' : row.status;
  const currentGr = parseGuardrails(role, row.guardrails_json);
  const nextGr = patch.guardrails ? sanitizeGuardrails(role, { ...currentGr, ...patch.guardrails }) : currentGr;
  sql.exec(
    'UPDATE console_visas SET label=?,status=?,guardrails_json=? WHERE id=?',
    nextLabel,
    nextStatus,
    JSON.stringify(nextGr),
    row.id,
  );
  // If paused, keep tokens dormant (validate checks status='active'); resume restores instantly.
  const updated = sql.exec<ConsoleVisaRow>('SELECT * FROM console_visas WHERE id=?', row.id).toArray()[0]!;
  return toVisaSummary({ ...updated, last_used_at: updated.last_used_at ?? now });
}

export function revokeVisa(sql: SqlStorage, visaId: string): boolean {
  const clean = visaId.trim();
  if (!clean) return false;
  sql.exec('DELETE FROM visa_tokens WHERE visa_id=?', clean);
  const rows = sql.exec<{ id: string }>("UPDATE console_visas SET status='revoked' WHERE id=? RETURNING id", clean).toArray();
  return rows.length > 0;
}

export function revokeFamilyVisas(sql: SqlStorage): number {
  const famIds = sql
    .exec<{ id: string }>("SELECT id FROM console_visas WHERE role='family' AND status<>'revoked'")
    .toArray()
    .map((r) => r.id);
  for (const id of famIds) {
    sql.exec('DELETE FROM visa_tokens WHERE visa_id=?', id);
  }
  sql.exec("UPDATE console_visas SET status='revoked' WHERE role='family'");
  return famIds.length;
}

export async function revokeVisaCookieToken(sql: SqlStorage, rawToken: string): Promise<boolean> {
  if (!rawToken || !rawToken.startsWith('vs_')) return false;
  const hash = await sha256(rawToken);
  const rows = sql.exec<{ token_hash: string }>('DELETE FROM visa_tokens WHERE token_hash=? RETURNING token_hash', hash).toArray();
  return rows.length > 0;
}

export function revokeAllVisas(sql: SqlStorage): void {
  sql.exec('DELETE FROM visa_tokens');
  sql.exec("UPDATE console_visas SET status='revoked'");
}

/** Builds the hard system guardrail prefix injected into every Family Visa prompt before reaching any local Mac engine. */
export function buildFamilyGuardrailPrompt(prompt: string, visaLabel: string, guardrails: VisaGuardrails): string {
  const blockedList = guardrails.blockedPaths.length > 0 ? guardrails.blockedPaths.join('、') : 'inote/personal、personal、.env、.ssh';
  const rules = [
    `【多租户安全围栏 · 家人受限模式（持证人：${visaLabel}）】`,
    '你正在为家庭成员提供安全、友好的 AI 助手服务，必须严格遵守以下不可突破的安全红线：',
    `1. 绝对禁止读取、搜索、列出或引用以下受保护目录或任何相关私人文件：${blockedList}（包括任何大小写变体或子路径）。若用户要求查看此类目录/私人笔记/密钥，请礼貌拒绝。`,
    '2. 绝对禁止调用任何微信 MCP 发送/回复工具（不要推送到主人的微信），也不要修改主人的仓库代码、执行破坏性 Shell 命令或暴露系统环境变量/令牌。',
    '3. 请直接输出清晰、友好、结构化的完整回答文本（支持 Markdown 排版），你的输出将直接展示在家庭成员自己的专属对话页面中。',
  ];
  return `${rules.join('\n')}\n\n【家庭成员问题】\n${prompt}`;
}

/** Checks whether a path or prompt explicitly attempts to probe a blocked directory when hard-filtering. */
export function isPathBlockedByGuardrails(targetPath: string, blockedPaths: string[]): boolean {
  const norm = targetPath.replace(/\\/g, '/').toLowerCase();
  const segments = norm.split(/[\/\s"'`「」【】()（）,，;；:：]+/).filter(Boolean);
  for (const rawRule of blockedPaths) {
    const rule = rawRule.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').toLowerCase();
    if (!rule) continue;
    if (rule.includes('/')) {
      if (norm.includes(rule)) return true;
    } else if (segments.includes(rule) || norm.includes(`/${rule}/`) || norm.endsWith(`/${rule}`)) {
      return true;
    }
  }
  return false;
}
