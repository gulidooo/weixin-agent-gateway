// Physically isolated SQLite conversation store for Family / Multi-Tenant Visas.
// Completely separate from Owner's `sessions` and `context_entries` tables so cross-tenant leakage is impossible.

export const CREATE_TENANT_SESSIONS = `CREATE TABLE IF NOT EXISTS tenant_sessions (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  name TEXT NOT NULL,
  target TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 0,
  message_count INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
)`;

export const CREATE_TENANT_MESSAGES = `CREATE TABLE IF NOT EXISTS tenant_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  engine TEXT NOT NULL DEFAULT '',
  reader_token TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
)`;

export type TenantSessionRow = {
  id: string;
  tenant_id: string;
  name: string;
  target: string;
  active: number;
  message_count: number;
  created_at: number;
  updated_at: number;
};

export type TenantMessageRow = {
  id: number;
  session_id: string;
  tenant_id: string;
  role: string;
  content: string;
  engine: string;
  reader_token: string;
  created_at: number;
};

export function ensureTenantActiveSession(sql: SqlStorage, tenantId: string, now = Date.now()): TenantSessionRow {
  const existing = sql
    .exec<TenantSessionRow>('SELECT * FROM tenant_sessions WHERE tenant_id=? AND active=1 ORDER BY updated_at DESC LIMIT 1', tenantId)
    .toArray()[0];
  if (existing) return existing;

  const any = sql
    .exec<TenantSessionRow>('SELECT * FROM tenant_sessions WHERE tenant_id=? ORDER BY updated_at DESC LIMIT 1', tenantId)
    .toArray()[0];
  if (any) {
    sql.exec('UPDATE tenant_sessions SET active=1 WHERE id=? AND tenant_id=?', any.id, tenantId);
    return { ...any, active: 1 };
  }

  const id = 'tsess-' + crypto.randomUUID().replace(/-/g, '').slice(0, 12);
  sql.exec(
    "INSERT INTO tenant_sessions (id,tenant_id,name,target,active,message_count,created_at,updated_at) VALUES(?,?,'默认对话','',1,0,?,?)",
    id,
    tenantId,
    now,
    now,
  );
  return sql.exec<TenantSessionRow>('SELECT * FROM tenant_sessions WHERE id=?', id).toArray()[0]!;
}

export function listTenantSessions(sql: SqlStorage, tenantId: string, now = Date.now()): TenantSessionRow[] {
  ensureTenantActiveSession(sql, tenantId, now);
  return sql
    .exec<TenantSessionRow>('SELECT * FROM tenant_sessions WHERE tenant_id=? ORDER BY active DESC, updated_at DESC LIMIT 30', tenantId)
    .toArray();
}

export function createTenantSession(sql: SqlStorage, tenantId: string, name?: string, target = '', now = Date.now()): TenantSessionRow {
  const cleanName = (name ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 48) || `新对话 ${new Date(now + 8 * 3600_000).toISOString().slice(5, 16).replace('T', ' ')}`;
  sql.exec('UPDATE tenant_sessions SET active=0 WHERE tenant_id=?', tenantId);
  const id = 'tsess-' + crypto.randomUUID().replace(/-/g, '').slice(0, 12);
  sql.exec(
    'INSERT INTO tenant_sessions (id,tenant_id,name,target,active,message_count,created_at,updated_at) VALUES(?,?,?,?,1,0,?,?)',
    id,
    tenantId,
    cleanName,
    target.trim().slice(0, 64),
    now,
    now,
  );
  return sql.exec<TenantSessionRow>('SELECT * FROM tenant_sessions WHERE id=?', id).toArray()[0]!;
}

export function switchTenantSession(sql: SqlStorage, tenantId: string, sessionId: string, now = Date.now()): TenantSessionRow {
  const row = sql.exec<TenantSessionRow>('SELECT * FROM tenant_sessions WHERE id=? AND tenant_id=?', sessionId.trim(), tenantId).toArray()[0];
  if (!row) throw new Error('会话不存在');
  sql.exec('UPDATE tenant_sessions SET active=0 WHERE tenant_id=?', tenantId);
  sql.exec('UPDATE tenant_sessions SET active=1, updated_at=? WHERE id=? AND tenant_id=?', now, row.id, tenantId);
  return { ...row, active: 1, updated_at: now };
}

export function renameTenantSession(sql: SqlStorage, tenantId: string, sessionId: string, name: string, now = Date.now()): TenantSessionRow {
  const clean = name.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 48);
  if (!clean) throw new Error('会话名称不能为空');
  const row = sql.exec<TenantSessionRow>('SELECT * FROM tenant_sessions WHERE id=? AND tenant_id=?', sessionId.trim(), tenantId).toArray()[0];
  if (!row) throw new Error('会话不存在');
  sql.exec('UPDATE tenant_sessions SET name=?, updated_at=? WHERE id=? AND tenant_id=?', clean, now, row.id, tenantId);
  return { ...row, name: clean, updated_at: now };
}

export function setTenantSessionTarget(sql: SqlStorage, tenantId: string, sessionId: string, target: string, now = Date.now()): void {
  sql.exec('UPDATE tenant_sessions SET target=?, updated_at=? WHERE id=? AND tenant_id=?', target.trim().slice(0, 64), now, sessionId.trim(), tenantId);
}

export function appendTenantMessage(
  sql: SqlStorage,
  params: { tenantId: string; sessionId: string; role: 'user' | 'assistant'; content: string; engine?: string; readerToken?: string; now?: number },
): TenantMessageRow {
  const now = params.now ?? Date.now();
  const inserted = sql
    .exec<TenantMessageRow>(
      'INSERT INTO tenant_messages (session_id,tenant_id,role,content,engine,reader_token,created_at) VALUES(?,?,?,?,?,?,?) RETURNING *',
      params.sessionId,
      params.tenantId,
      params.role,
      params.content.slice(0, 32000),
      (params.engine ?? '').slice(0, 80),
      (params.readerToken ?? '').slice(0, 80),
      now,
    )
    .toArray()[0]!;
  sql.exec(
    'UPDATE tenant_sessions SET message_count = (SELECT COUNT(*) FROM tenant_messages WHERE session_id=?), updated_at=? WHERE id=? AND tenant_id=?',
    params.sessionId,
    now,
    params.sessionId,
    params.tenantId,
  );
  return inserted;
}

export function getTenantTranscript(sql: SqlStorage, tenantId: string, sessionId?: string, limit = 60, now = Date.now()) {
  const sess = sessionId
    ? sql.exec<TenantSessionRow>('SELECT * FROM tenant_sessions WHERE id=? AND tenant_id=?', sessionId.trim(), tenantId).toArray()[0]
    : ensureTenantActiveSession(sql, tenantId, now);
  if (!sess) throw new Error('会话不存在');
  const rows = sql
    .exec<TenantMessageRow>('SELECT * FROM tenant_messages WHERE session_id=? AND tenant_id=? ORDER BY id ASC LIMIT ?', sess.id, tenantId, Math.min(200, Math.max(10, limit)))
    .toArray();
  let turn = 0;
  const entries = rows.map((r) => {
    if (r.role === 'user') turn++;
    return {
      id: r.id,
      role: r.role,
      content: r.content,
      engine: r.engine,
      readerToken: r.reader_token || undefined,
      created_at: r.created_at,
      turnNumber: Math.max(1, turn),
    };
  });
  return {
    session: {
      id: sess.id,
      name: sess.name,
      status: sess.active ? 'active' : 'paused',
      target: sess.target,
      summary: '',
      messageCount: sess.message_count,
    },
    totalTurns: Math.max(turn, entries.length > 0 ? 1 : 0),
    totalEntries: entries.length,
    hasMore: false,
    oldestId: entries[0]?.id ?? null,
    entries,
  };
}

export function searchTenantMessages(sql: SqlStorage, tenantId: string, query: string, role?: string, sessionId?: string, limit = 30) {
  const q = query.trim();
  if (!q) return { query: '', matches: [] };
  const like = `%${q.replace(/[%_]/g, '')}%`;
  const conds = ['m.tenant_id = ?', 'm.content LIKE ?'];
  const binds: unknown[] = [tenantId, like];
  if (role === 'user' || role === 'assistant') {
    conds.push('m.role = ?');
    binds.push(role);
  }
  if (sessionId) {
    conds.push('m.session_id = ?');
    binds.push(sessionId);
  }
  binds.push(Math.min(50, Math.max(1, limit)));
  const rows = sql
    .exec<TenantMessageRow & { session_name: string }>(
      `SELECT m.*, s.name AS session_name
       FROM tenant_messages m
       JOIN tenant_sessions s ON s.id = m.session_id
       WHERE ${conds.join(' AND ')}
       ORDER BY m.id DESC LIMIT ?`,
      ...binds,
    )
    .toArray();
  return {
    query: q,
    matches: rows.map((r) => ({
      id: r.id,
      session_id: r.session_id,
      session_name: r.session_name,
      role: r.role,
      content: r.content,
      created_at: r.created_at,
      turnNumber: 1,
    })),
  };
}
