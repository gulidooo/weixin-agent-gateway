// Single-Owner Console Device Session Store (HttpOnly cookie tokens for paired Safari / Passkey devices).
// Keeps existing SQLite table names (`console_visas`, `visa_tokens`) for zero-migration compatibility,
// strictly enforcing owner_master-only authentication.

import { randomToken, sha256 } from './oauth-crypto';

export type VisaRole = 'owner_master';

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
  status: 'active' | 'revoked';
  createdAt: number;
  expiresAt: number;
  lastUsedAt: number | null;
};

export type AuthContext = {
  authenticated: boolean;
  visaId: string;
  label: string;
  role: VisaRole;
  tenantId: 'owner';
  isMaster: true;
  ttlSeconds: number;
};

export const OWNER_COOKIE_TTL_MS = 180 * 24 * 60 * 60 * 1000; // 180 days HttpOnly cookie

export function toOwnerDeviceSummary(row: ConsoleVisaRow): VisaSummary {
  return {
    id: row.id,
    label: row.label,
    role: 'owner_master',
    status: row.status === 'revoked' ? 'revoked' : 'active',
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    lastUsedAt: row.last_used_at,
  };
}

export function listOwnerDevices(sql: SqlStorage, now = Date.now()): VisaSummary[] {
  sql.exec('DELETE FROM visa_tokens WHERE expires_at <= ?', now);
  const rows = sql
    .exec<ConsoleVisaRow>(
      "SELECT * FROM console_visas WHERE role='owner_master' AND status='active' AND expires_at > ? ORDER BY created_at DESC LIMIT 30",
      now,
    )
    .toArray();
  return rows.map(toOwnerDeviceSummary);
}

export function createOwnerDeviceRecord(
  sql: SqlStorage,
  params: { label: string; ttlDays?: number; now?: number },
): VisaSummary {
  const now = params.now ?? Date.now();
  const label = params.label.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 48) || '我的浏览器';
  const id = 'visa-' + crypto.randomUUID().replace(/-/g, '').slice(0, 14);
  const ttlMs =
    typeof params.ttlDays === 'number' && Number.isFinite(params.ttlDays) && params.ttlDays > 0
      ? Math.min(365, Math.max(1, Math.round(params.ttlDays))) * 86_400_000
      : OWNER_COOKIE_TTL_MS;
  const expiresAt = now + ttlMs;

  sql.exec(
    "INSERT INTO console_visas (id,label,role,tenant_id,guardrails_json,status,created_at,expires_at,last_used_at) VALUES(?,?,'owner_master','owner','{}','active',?,?,NULL)",
    id,
    label,
    now,
    expiresAt,
  );
  const row = sql.exec<ConsoleVisaRow>('SELECT * FROM console_visas WHERE id=?', id).toArray()[0]!;
  return toOwnerDeviceSummary(row);
}

export async function mintCookieTokenForVisa(
  sql: SqlStorage,
  visaId: string,
  now = Date.now(),
): Promise<{ sessionToken: string; ttlSeconds: number; visa: VisaSummary }> {
  const visaRow = sql
    .exec<ConsoleVisaRow>(
      "SELECT * FROM console_visas WHERE id=? AND role='owner_master' AND status='active' AND expires_at>?",
      visaId.trim(),
      now,
    )
    .toArray()[0];
  if (!visaRow) throw new Error('设备会话已失效');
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
    visa: toOwnerDeviceSummary(visaRow),
  };
}

export async function validateVisaCookieToken(sql: SqlStorage, rawToken: string, now = Date.now()): Promise<AuthContext | null> {
  if (!rawToken || !rawToken.startsWith('vs_') || rawToken.length < 20 || rawToken.length > 128) return null;
  const hash = await sha256(rawToken);
  const row = sql
    .exec<ConsoleVisaRow & { tok_exp: number }>(
      `SELECT v.*, t.expires_at AS tok_exp
       FROM visa_tokens t
       JOIN console_visas v ON v.id = t.visa_id
       WHERE t.token_hash=? AND t.kind='cookie' AND t.expires_at>? AND v.role='owner_master' AND v.status='active' AND v.expires_at>?`,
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
  return {
    authenticated: true,
    visaId: row.id,
    label: row.label,
    role: 'owner_master',
    tenantId: 'owner',
    isMaster: true,
    ttlSeconds: Math.max(60, Math.floor((Math.min(row.tok_exp, row.expires_at) - now) / 1000)),
  };
}

export function revokeVisa(sql: SqlStorage, visaId: string): boolean {
  const clean = visaId.trim();
  if (!clean) return false;
  sql.exec('DELETE FROM visa_tokens WHERE visa_id=?', clean);
  const rows = sql.exec<{ id: string }>("UPDATE console_visas SET status='revoked' WHERE id=? RETURNING id", clean).toArray();
  return rows.length > 0;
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
