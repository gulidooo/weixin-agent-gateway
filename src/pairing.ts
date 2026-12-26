// Pattern A: Out-of-Band Device Pairing Approval (OAuth Device-Flow style) for /console.
// Zero secrets in URLs, zero clipboard exposure, zero GET prefetch burn, zero unsolicited WeChat spam.
//
// Flow:
// 1. Any device opens bare /console and taps "Request Device Login" -> POST /api/console/pair/start
//    -> Server stores a 6-digit display code (TTL 2 min) bound to sha256(pollSecret) held ONLY in that browser.
// 2. Owner approves out-of-band via:
//    - WeChat command: "批准 482915" (owner_master) or "批准家人 482915 [标签]" (family), OR
//    - Master Console Visa Center UI: one-tap Approve as Owner / Bind to Family Visa / Reject.
// 3. Requesting browser polls POST /api/console/pair/poll with { code, pollSecret }.
//    Once approved, server atomically burns the pairing record and mints an HttpOnly session cookie.

import { randomToken, sha256 } from './oauth-crypto';
import type { VisaRole } from './visa';

export const CREATE_CONSOLE_PAIRINGS = `CREATE TABLE IF NOT EXISTS console_pairings (
  code TEXT PRIMARY KEY,
  poll_secret_hash TEXT NOT NULL,
  device_label TEXT NOT NULL,
  user_agent TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',
  approved_role TEXT NOT NULL DEFAULT '',
  approved_visa_id TEXT NOT NULL DEFAULT '',
  approved_label TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
)`;

export const CREATE_CONSOLE_RATE_LIMITS = `CREATE TABLE IF NOT EXISTS console_rate_limits (
  bucket TEXT PRIMARY KEY,
  count INTEGER NOT NULL DEFAULT 0,
  window_start INTEGER NOT NULL,
  locked_until INTEGER NOT NULL DEFAULT 0
)`;

export const PAIRING_TTL_MS = 2 * 60 * 1000; // 2 minutes
export const MAX_PENDING_PAIRINGS = 8;

export type ConsolePairingRow = {
  code: string;
  poll_secret_hash: string;
  device_label: string;
  user_agent: string;
  status: string;
  approved_role: string;
  approved_visa_id: string;
  approved_label: string;
  created_at: number;
  expires_at: number;
};

export type PendingPairingSummary = {
  code: string;
  displayCode: string;
  deviceLabel: string;
  createdAt: number;
  expiresAt: number;
};

export function normalizePairingCode(raw: string): string {
  return raw.replace(/[\s-]+/g, '').trim();
}

export function formatPairingCode(code: string): string {
  const clean = normalizePairingCode(code);
  return clean.length === 6 ? `${clean.slice(0, 3)}-${clean.slice(3)}` : clean;
}

function generateSixDigitCode(): string {
  const arr = crypto.getRandomValues(new Uint32Array(1));
  const num = arr[0]! % 1_000_000;
  return String(num).padStart(6, '0');
}

export function checkAndConsumeRateLimit(
  sql: SqlStorage,
  bucket: string,
  opts: { maxAttempts: number; windowMs: number; lockMs?: number; now?: number },
): { allowed: true } | { allowed: false; retryAfterSec: number } {
  const now = opts.now ?? Date.now();
  const row = sql
    .exec<{ bucket: string; count: number; window_start: number; locked_until: number }>(
      'SELECT * FROM console_rate_limits WHERE bucket=?',
      bucket,
    )
    .toArray()[0];

  if (row && row.locked_until > now) {
    return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((row.locked_until - now) / 1000)) };
  }

  if (!row || now - row.window_start >= opts.windowMs) {
    sql.exec(
      'INSERT OR REPLACE INTO console_rate_limits (bucket,count,window_start,locked_until) VALUES(?,1,?,0)',
      bucket,
      now,
    );
    return { allowed: true };
  }

  const nextCount = row.count + 1;
  if (nextCount > opts.maxAttempts) {
    const lockUntil = now + (opts.lockMs ?? opts.windowMs);
    sql.exec(
      'UPDATE console_rate_limits SET count=?,locked_until=? WHERE bucket=?',
      nextCount,
      lockUntil,
      bucket,
    );
    return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((lockUntil - now) / 1000)) };
  }

  sql.exec('UPDATE console_rate_limits SET count=? WHERE bucket=?', nextCount, bucket);
  return { allowed: true };
}

export function resetRateLimit(sql: SqlStorage, bucket: string): void {
  sql.exec('DELETE FROM console_rate_limits WHERE bucket=?', bucket);
}

export async function startDevicePairing(
  sql: SqlStorage,
  params: { deviceLabel?: string; userAgent?: string; now?: number },
): Promise<{ code: string; displayCode: string; pollSecret: string; deviceLabel: string; expiresAt: number }> {
  const now = params.now ?? Date.now();
  sql.exec('DELETE FROM console_pairings WHERE expires_at <= ? OR status IN (\'claimed\',\'rejected\') AND created_at < ?', now, now - 60_000);

  const pendingCount =
    sql.exec<{ cnt: number }>("SELECT COUNT(*) AS cnt FROM console_pairings WHERE status='pending' AND expires_at>?", now).toArray()[0]
      ?.cnt ?? 0;
  if (pendingCount >= MAX_PENDING_PAIRINGS) {
    sql.exec(
      "DELETE FROM console_pairings WHERE code IN (SELECT code FROM console_pairings WHERE status='pending' ORDER BY created_at ASC LIMIT ?)",
      pendingCount - MAX_PENDING_PAIRINGS + 1,
    );
  }

  const deviceLabel =
    (params.deviceLabel ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 48) || '新设备浏览器';
  const userAgent = (params.userAgent ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 160);
  const pollSecret = 'pair_' + randomToken();
  const pollSecretHash = await sha256(pollSecret);
  const expiresAt = now + PAIRING_TTL_MS;

  let code = '';
  for (let i = 0; i < 8; i++) {
    const candidate = generateSixDigitCode();
    const exists = sql.exec<{ code: string }>('SELECT code FROM console_pairings WHERE code=?', candidate).toArray()[0];
    if (!exists) {
      code = candidate;
      break;
    }
  }
  if (!code) throw new Error('当前配对请求过多，请稍后重试');

  sql.exec(
    "INSERT INTO console_pairings (code,poll_secret_hash,device_label,user_agent,status,approved_role,approved_visa_id,approved_label,created_at,expires_at) VALUES(?,?,?,?,'pending','','','',?,?)",
    code,
    pollSecretHash,
    deviceLabel,
    userAgent,
    now,
    expiresAt,
  );

  return {
    code,
    displayCode: formatPairingCode(code),
    pollSecret,
    deviceLabel,
    expiresAt,
  };
}

export function listPendingPairings(sql: SqlStorage, now = Date.now()): PendingPairingSummary[] {
  sql.exec('DELETE FROM console_pairings WHERE expires_at <= ?', now);
  const rows = sql
    .exec<ConsolePairingRow>(
      "SELECT * FROM console_pairings WHERE status='pending' AND expires_at>? ORDER BY created_at DESC LIMIT ?",
      now,
      MAX_PENDING_PAIRINGS,
    )
    .toArray();
  return rows.map((r) => ({
    code: r.code,
    displayCode: formatPairingCode(r.code),
    deviceLabel: r.device_label,
    createdAt: r.created_at,
    expiresAt: r.expires_at,
  }));
}

export function getPendingPairing(sql: SqlStorage, rawCode: string, now = Date.now()): ConsolePairingRow | null {
  const code = normalizePairingCode(rawCode);
  if (!/^\d{6}$/.test(code)) return null;
  return (
    sql
      .exec<ConsolePairingRow>("SELECT * FROM console_pairings WHERE code=? AND status='pending' AND expires_at>?", code, now)
      .toArray()[0] ?? null
  );
}

export function approveDevicePairing(
  sql: SqlStorage,
  params: { code: string; role: VisaRole; visaId: string; label: string; now?: number },
): ConsolePairingRow {
  const now = params.now ?? Date.now();
  const row = getPendingPairing(sql, params.code, now);
  if (!row) throw new Error('配对码不存在、已过期或已被处理');
  sql.exec(
    "UPDATE console_pairings SET status='approved',approved_role=?,approved_visa_id=?,approved_label=? WHERE code=? AND status='pending'",
    params.role,
    params.visaId,
    params.label.slice(0, 48),
    row.code,
  );
  return {
    ...row,
    status: 'approved',
    approved_role: params.role,
    approved_visa_id: params.visaId,
    approved_label: params.label.slice(0, 48),
  };
}

export function rejectDevicePairing(sql: SqlStorage, rawCode: string, now = Date.now()): boolean {
  const code = normalizePairingCode(rawCode);
  if (!/^\d{6}$/.test(code)) return false;
  const rows = sql
    .exec<{ code: string }>(
      "UPDATE console_pairings SET status='rejected' WHERE code=? AND status='pending' AND expires_at>? RETURNING code",
      code,
      now,
    )
    .toArray();
  return rows.length > 0;
}

export async function pollDevicePairing(
  sql: SqlStorage,
  rawCode: string,
  pollSecret: string,
  now = Date.now(),
): Promise<
  | { status: 'pending'; expiresAt: number }
  | { status: 'rejected' }
  | { status: 'expired' }
  | { status: 'approved'; visaId: string; role: VisaRole; label: string }
> {
  const code = normalizePairingCode(rawCode);
  if (!/^\d{6}$/.test(code) || !pollSecret || pollSecret.length < 20 || pollSecret.length > 128) {
    return { status: 'expired' };
  }
  const row = sql.exec<ConsolePairingRow>('SELECT * FROM console_pairings WHERE code=?', code).toArray()[0];
  if (!row || row.expires_at <= now || row.status === 'claimed') {
    return { status: 'expired' };
  }
  const hash = await sha256(pollSecret);
  if (hash !== row.poll_secret_hash) {
    return { status: 'expired' };
  }
  if (row.status === 'rejected') {
    sql.exec('DELETE FROM console_pairings WHERE code=?', row.code);
    return { status: 'rejected' };
  }
  if (row.status === 'approved') {
    // Burn immediately so it can only ever be claimed once by the exact requesting browser
    sql.exec("UPDATE console_pairings SET status='claimed' WHERE code=? AND status='approved'", row.code);
    const role: VisaRole =
      row.approved_role === 'owner_master'
        ? 'owner_master'
        : row.approved_role === 'owner_standard'
          ? 'owner_standard'
          : 'family';
    return {
      status: 'approved',
      visaId: row.approved_visa_id,
      role,
      label: row.approved_label || row.device_label,
    };
  }
  return { status: 'pending', expiresAt: row.expires_at };
}

export function clearAllPendingPairings(sql: SqlStorage): void {
  sql.exec('DELETE FROM console_pairings');
}
