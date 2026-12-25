// Durable Object SQLite Multi-Session State Machine.
// Persists active/paused/archived conversation sessions and per-session webhook target bindings.

export const CREATE_SESSIONS =
  "CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, name TEXT NOT NULL, status TEXT NOT NULL, target TEXT NOT NULL DEFAULT '', model TEXT NOT NULL DEFAULT '', effort TEXT NOT NULL DEFAULT '', workspace TEXT NOT NULL DEFAULT '', view_mode TEXT NOT NULL DEFAULT '', worker_sessions TEXT NOT NULL DEFAULT '{}', summary TEXT NOT NULL DEFAULT '', message_count INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, archived_at INTEGER)";

export const CREATE_SESSION_META =
  'CREATE TABLE IF NOT EXISTS session_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)';

export type SessionStatus = 'active' | 'paused' | 'archived';

export type SessionViewMode = '' | 'auto' | 'reader' | 'text';

export interface SessionRecord {
  id: string;
  name: string;
  status: SessionStatus;
  target: string;
  model: string;
  effort: string;
  workspace: string;
  viewMode: SessionViewMode;
  workerSessions: Record<string, string>;
  summary: string;
  messageCount: number;
  createdAt: number;
  updatedAt: number;
  archivedAt: number | null;
}

type SessionRow = {
  id: string;
  name: string;
  status: string;
  target: string;
  model?: string;
  effort?: string;
  workspace?: string;
  view_mode?: string;
  worker_sessions?: string;
  summary: string;
  message_count: number;
  created_at: number;
  updated_at: number;
  archived_at: number | null;
};

export interface SqlExecutor {
  exec<T extends Record<string, SqlStorageValue> = Record<string, SqlStorageValue>>(
    query: string,
    ...bindings: unknown[]
  ): { toArray(): T[] };
}

function parseWorkerSessions(raw: string | undefined): Record<string, string> {
  if (!raw || raw === '{}') return {};
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof k === 'string' && typeof v === 'string' && k.trim() && v.trim()) {
        out[k.trim().slice(0, 128)] = v.trim().slice(0, 128);
      }
    }
    return out;
  } catch {
    return {};
  }
}

function toViewMode(raw: string | undefined): SessionViewMode {
  const v = (raw ?? '').trim().toLowerCase();
  if (v === 'auto' || v === 'reader' || v === 'text') return v;
  if (v === 'card') return 'reader';
  return '';
}

function toRecord(row: SessionRow): SessionRecord {
  const status: SessionStatus =
    row.status === 'active' || row.status === 'paused' || row.status === 'archived'
      ? row.status
      : 'paused';
  return {
    id: row.id,
    name: row.name,
    status,
    target: row.target,
    model: row.model ?? '',
    effort: row.effort ?? '',
    workspace: row.workspace ?? '',
    viewMode: toViewMode(row.view_mode),
    workerSessions: parseWorkerSessions(row.worker_sessions),
    summary: row.summary,
    messageCount: row.message_count,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    archivedAt: row.archived_at,
  };
}

const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000;

function formatAutoSessionName(now: number): string {
  const d = new Date(now + BEIJING_OFFSET_MS);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `session-${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}-${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}`;
}

export class SessionStore {
  constructor(private readonly sql: SqlExecutor) {}

  init(): void {
    this.sql.exec(CREATE_SESSIONS);
    this.sql.exec(CREATE_SESSION_META);
    try {
      this.sql.exec("ALTER TABLE sessions ADD COLUMN model TEXT NOT NULL DEFAULT ''");
    } catch {
      /* Column already exists. */
    }
    try {
      this.sql.exec("ALTER TABLE sessions ADD COLUMN effort TEXT NOT NULL DEFAULT ''");
    } catch {
      /* Column already exists. */
    }
    try {
      this.sql.exec("ALTER TABLE sessions ADD COLUMN workspace TEXT NOT NULL DEFAULT ''");
    } catch {
      /* Column already exists. */
    }
    try {
      this.sql.exec("ALTER TABLE sessions ADD COLUMN view_mode TEXT NOT NULL DEFAULT ''");
    } catch {
      /* Column already exists. */
    }
    try {
      this.sql.exec("ALTER TABLE sessions ADD COLUMN worker_sessions TEXT NOT NULL DEFAULT '{}'");
    } catch {
      /* Column already exists. */
    }
  }

  private getById(id: string): SessionRecord | null {
    const rows = this.sql.exec<SessionRow>('SELECT * FROM sessions WHERE id = ?', id).toArray();
    return rows.length ? toRecord(rows[0]!) : null;
  }

  private setActiveMeta(id: string): void {
    this.sql.exec(
      'INSERT INTO session_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      'active_session_id',
      id,
    );
  }

  /** Ensures the default session exists and returns the currently active session. */
  getActiveSession(now: number = Date.now()): SessionRecord {
    const meta = this.sql
      .exec<{ value: string }>("SELECT value FROM session_meta WHERE key = 'active_session_id'")
      .toArray()[0];

    if (meta?.value) {
      const existing = this.getById(meta.value);
      if (existing) {
        if (existing.status !== 'active') {
          this.sql.exec(
            "UPDATE sessions SET status = 'active', updated_at = ?, archived_at = NULL WHERE id = ?",
            now,
            existing.id,
          );
          return { ...existing, status: 'active', updatedAt: now, archivedAt: null };
        }
        return existing;
      }
    }

    // Bootstrap default session
    const existingDefault = this.getById('default');
    if (existingDefault) {
      this.sql.exec(
        "UPDATE sessions SET status = 'active', updated_at = ?, archived_at = NULL WHERE id = 'default'",
        now,
      );
      this.setActiveMeta('default');
      return { ...existingDefault, status: 'active', updatedAt: now, archivedAt: null };
    }

    this.sql.exec(
      "INSERT INTO sessions (id, name, status, target, summary, message_count, created_at, updated_at, archived_at) VALUES ('default', 'default', 'active', '', '', 0, ?, ?, NULL)",
      now,
      now,
    );
    this.setActiveMeta('default');
    return {
      id: 'default',
      name: 'default',
      status: 'active',
      target: '',
      model: '',
      effort: '',
      workspace: '',
      viewMode: '',
      workerSessions: {},
      summary: '',
      messageCount: 0,
      createdAt: now,
      updatedAt: now,
      archivedAt: null,
    };
  }

  /** Archives the previous active session and creates + activates a new session. */
  createNewSession(
    name?: string,
    target?: string,
    now: number = Date.now(),
    inherit?: { model?: string; effort?: string; workspace?: string; viewMode?: SessionViewMode },
  ): { previous: SessionRecord | null; current: SessionRecord } {
    const previous = this.getActiveSession(now);
    if (previous) {
      this.sql.exec(
        "UPDATE sessions SET status = 'archived', archived_at = ?, updated_at = ? WHERE id = ?",
        now,
        now,
        previous.id,
      );
    }

    const cleanName = name?.trim().slice(0, 64) || formatAutoSessionName(now);
    const cleanTarget = target?.trim().toLowerCase() ?? '';
    const cleanModel = inherit?.model?.trim().slice(0, 128) ?? '';
    const cleanEffort = inherit?.effort?.trim().toLowerCase().slice(0, 32) ?? '';
    const cleanWorkspace = inherit?.workspace?.trim().slice(0, 128) ?? '';
    const cleanViewMode = toViewMode(inherit?.viewMode);
    const id = `s-${now.toString(36)}-${crypto.randomUUID().slice(0, 6)}`;

    this.sql.exec(
      "INSERT INTO sessions (id, name, status, target, model, effort, workspace, view_mode, summary, message_count, created_at, updated_at, archived_at) VALUES (?, ?, 'active', ?, ?, ?, ?, ?, '', 0, ?, ?, NULL)",
      id,
      cleanName,
      cleanTarget,
      cleanModel,
      cleanEffort,
      cleanWorkspace,
      cleanViewMode,
      now,
      now,
    );
    this.setActiveMeta(id);

    const current: SessionRecord = {
      id,
      name: cleanName,
      status: 'active',
      target: cleanTarget,
      model: cleanModel,
      effort: cleanEffort,
      workspace: cleanWorkspace,
      viewMode: cleanViewMode,
      workerSessions: {},
      summary: '',
      messageCount: 0,
      createdAt: now,
      updatedAt: now,
      archivedAt: null,
    };

    const archivedPrev: SessionRecord | null = previous
      ? { ...previous, status: 'archived', archivedAt: now, updatedAt: now }
      : null;

    return { previous: archivedPrev, current };
  }

  /** Lists active and recent sessions ordered by updated_at DESC. */
  listSessions(limit: number = 10): SessionRecord[] {
    this.getActiveSession();
    const bounded = Math.max(1, Math.min(50, Math.floor(limit)));
    const rows = this.sql
      .exec<SessionRow>("SELECT * FROM sessions ORDER BY CASE WHEN status = 'active' THEN 0 ELSE 1 END, updated_at DESC, created_at DESC LIMIT ?", bounded)
      .toArray();
    return rows.map(toRecord);
  }

  /**
   * Switches active session by exact id, case-insensitive name, or unique prefix.
   * Marks the previous active session as 'paused' and activates the matched session.
   */
  switchSession(
    query: string,
    now: number = Date.now(),
  ):
    | { ok: true; previous: SessionRecord | null; current: SessionRecord }
    | { ok: false; reason: 'not_found' | 'ambiguous'; matches?: SessionRecord[] } {
    const trimmed = query.trim();
    if (!trimmed) return { ok: false, reason: 'not_found' };

    const previous = this.getActiveSession(now);
    const all = this.sql
      .exec<SessionRow>('SELECT * FROM sessions ORDER BY updated_at DESC, created_at DESC')
      .toArray()
      .map(toRecord);

    const lower = trimmed.toLowerCase();

    // 1. Exact ID match
    let matched = all.find((s) => s.id === trimmed);

    // 2. Exact case-insensitive name match
    if (!matched) {
      const exactNames = all.filter((s) => s.name.toLowerCase() === lower);
      if (exactNames.length >= 1) {
        matched = exactNames[0];
      }
    }

    // 3. Unique prefix match on id or case-insensitive name
    if (!matched) {
      const prefixMatches = all.filter(
        (s) => s.id.toLowerCase().startsWith(lower) || s.name.toLowerCase().startsWith(lower),
      );
      if (prefixMatches.length === 1) {
        matched = prefixMatches[0];
      } else if (prefixMatches.length > 1) {
        return { ok: false, reason: 'ambiguous', matches: prefixMatches.slice(0, 5) };
      }
    }

    if (!matched) return { ok: false, reason: 'not_found' };

    if (matched.id === previous.id) {
      return { ok: true, previous, current: matched };
    }

    this.sql.exec(
      "UPDATE sessions SET status = 'paused', updated_at = ? WHERE id = ? AND status = 'active'",
      now,
      previous.id,
    );
    this.sql.exec(
      "UPDATE sessions SET status = 'active', updated_at = ?, archived_at = NULL WHERE id = ?",
      now,
      matched.id,
    );
    this.setActiveMeta(matched.id);

    return {
      ok: true,
      previous: { ...previous, status: 'paused', updatedAt: now },
      current: { ...matched, status: 'active', updatedAt: now, archivedAt: null },
    };
  }

  /** Binds a session to a named webhook target (e.g. 'grok', 'agy', 'orca', or '' for default). */
  setSessionTarget(sessionId: string, targetName: string, now: number = Date.now()): SessionRecord | null {
    const existing = this.getById(sessionId);
    if (!existing) return null;
    const cleanTarget = targetName.trim().toLowerCase();
    this.sql.exec(
      'UPDATE sessions SET target = ?, updated_at = ? WHERE id = ?',
      cleanTarget,
      now,
      sessionId,
    );
    return { ...existing, target: cleanTarget, updatedAt: now };
  }

  /** Binds a session to a preferred model ID (e.g. 'gemini-4-neon-high', or '' for runtime default). */
  setSessionModel(sessionId: string, modelName: string, now: number = Date.now()): SessionRecord | null {
    const existing = this.getById(sessionId);
    if (!existing) return null;
    const cleanModel = modelName.trim().slice(0, 128);
    this.sql.exec(
      'UPDATE sessions SET model = ?, updated_at = ? WHERE id = ?',
      cleanModel,
      now,
      sessionId,
    );
    return { ...existing, model: cleanModel, updatedAt: now };
  }

  /** Binds a session to a preferred reasoning effort / thinking level (e.g. 'low' | 'medium' | 'high' | 'xhigh', or '' for runtime default). */
  setSessionEffort(sessionId: string, effort: string, now: number = Date.now()): SessionRecord | null {
    const existing = this.getById(sessionId);
    if (!existing) return null;
    const cleanEffort = effort.trim().toLowerCase().slice(0, 32);
    this.sql.exec(
      'UPDATE sessions SET effort = ?, updated_at = ? WHERE id = ?',
      cleanEffort,
      now,
      sessionId,
    );
    return { ...existing, effort: cleanEffort, updatedAt: now };
  }

  /** Binds a session to a named local workspace (e.g. 'weixin-agent-gateway', or '' for node default). */
  setSessionWorkspace(sessionId: string, workspaceName: string, now: number = Date.now()): SessionRecord | null {
    const existing = this.getById(sessionId);
    if (!existing) return null;
    const cleanWs = workspaceName.trim().slice(0, 128);
    this.sql.exec(
      'UPDATE sessions SET workspace = ?, updated_at = ? WHERE id = ?',
      cleanWs,
      now,
      sessionId,
    );
    return { ...existing, workspace: cleanWs, updatedAt: now };
  }

  /** Sets preferred WeChat display mode ('auto' | 'card' | 'text' | ''). */
  setSessionViewMode(sessionId: string, mode: string, now: number = Date.now()): SessionRecord | null {
    const existing = this.getById(sessionId);
    if (!existing) return null;
    const cleanMode = toViewMode(mode);
    this.sql.exec(
      'UPDATE sessions SET view_mode = ?, updated_at = ? WHERE id = ?',
      cleanMode,
      now,
      sessionId,
    );
    return { ...existing, viewMode: cleanMode, updatedAt: now };
  }

  /** Stores an external worker conversation ID (e.g. agy conversation_id) keyed by workerId::workspace. */
  setWorkerConversation(
    sessionId: string,
    bindingKey: string,
    conversationId: string,
    now: number = Date.now(),
  ): SessionRecord | null {
    const existing = this.getById(sessionId);
    if (!existing) return null;
    const cleanKey = bindingKey.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 128);
    const cleanConv = conversationId.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 128);
    if (!cleanKey || !cleanConv || !/^[a-zA-Z0-9._:-]{2,128}$/.test(cleanConv)) return null;
    const nextMap: Record<string, string> = { ...existing.workerSessions, [cleanKey]: cleanConv };
    const entries = Object.entries(nextMap);
    const bounded = entries.length > 20 ? Object.fromEntries(entries.slice(-20)) : nextMap;
    this.sql.exec(
      'UPDATE sessions SET worker_sessions = ?, updated_at = MAX(updated_at, ?) WHERE id = ?',
      JSON.stringify(bounded),
      now,
      sessionId,
    );
    return { ...existing, workerSessions: bounded, updatedAt: Math.max(existing.updatedAt, now) };
  }

  /** Renames an existing session after sanitizing control characters and whitespace. */
  renameSession(sessionId: string, newName: string, now: number = Date.now()): SessionRecord | null {
    const existing = this.getById(sessionId);
    if (!existing) return null;
    const cleanName = newName
      .replace(/[\u0000-\u001f\u007f]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 64);
    if (!cleanName) return null;
    this.sql.exec(
      'UPDATE sessions SET name = ?, updated_at = ? WHERE id = ?',
      cleanName,
      now,
      sessionId,
    );
    return { ...existing, name: cleanName, updatedAt: now };
  }

  /** Increments message_count and updates updated_at for a session. */
  touchSession(sessionId: string, now: number = Date.now(), delta: number = 1): void {
    const inc = Math.max(1, Math.floor(delta));
    this.sql.exec(
      'UPDATE sessions SET message_count = message_count + ?, updated_at = ? WHERE id = ?',
      inc,
      now,
      sessionId,
    );
  }
}
