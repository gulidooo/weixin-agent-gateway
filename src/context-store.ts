// Durable Object SQLite Conversation Context Store + FTS5 Full-Text Search.
// Migration-safe on existing WeixinAccount DO SQLite instances (never drops existing data).
import { SessionStore, type SqlExecutor } from './session-store';

export const CREATE_CONTEXT_ENTRIES =
  'CREATE TABLE IF NOT EXISTS context_entries (id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL, role TEXT NOT NULL, content TEXT NOT NULL, message_id TEXT, compacted INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL)';

export const CREATE_CONTEXT_SESSION_INDEX =
  'CREATE INDEX IF NOT EXISTS idx_context_entries_session_id ON context_entries(session_id, id)';

export const CREATE_CONTEXT_DEDUP_INDEX =
  'CREATE UNIQUE INDEX IF NOT EXISTS idx_context_entries_dedup ON context_entries(session_id, role, message_id) WHERE message_id IS NOT NULL';

export type ContextRole = 'user' | 'assistant' | 'system';

export interface ContextEntry {
  id: number;
  session_id: string;
  role: ContextRole;
  content: string;
  message_id: string | null;
  compacted: boolean;
  created_at: number;
}

export interface ContextSearchMatch {
  id: number;
  session_id: string;
  session_name: string;
  role: ContextRole;
  content: string;
  compacted: boolean;
  created_at: number;
}

type EntryRow = {
  id: number;
  session_id: string;
  role: string;
  content: string;
  message_id: string | null;
  compacted: number;
  created_at: number;
};

type SearchRow = EntryRow & {
  session_name: string | null;
};

type FtsMode = 'trigram' | 'unicode61' | 'none';

function toRole(raw: string): ContextRole {
  if (raw === 'user' || raw === 'assistant' || raw === 'system') return raw;
  return 'user';
}

function toEntry(row: EntryRow): ContextEntry {
  return {
    id: row.id,
    session_id: row.session_id,
    role: toRole(row.role),
    content: row.content,
    message_id: row.message_id,
    compacted: row.compacted !== 0,
    created_at: row.created_at,
  };
}

function escapeLike(term: string): string {
  return term.replace(/[\\%_]/g, (ch) => '\\' + ch);
}

function toFtsPhrase(term: string): string {
  return '"' + term.replace(/"/g, '""') + '"';
}

function hasCjk(text: string): boolean {
  return /[\u3400-\u9fff\uf900-\ufaff]/.test(text);
}

export class ContextStore {
  private ftsMode: FtsMode = 'none';
  private readonly sessions: SessionStore;

  constructor(private readonly sql: SqlExecutor) {
    this.sessions = new SessionStore(sql);
  }

  /** Migration-safe table & FTS5 initialization. Never drops existing data. */
  init(): void {
    this.sessions.init();
    // Ensure summary column exists on pre-existing sessions tables
    try {
      this.sql.exec("ALTER TABLE sessions ADD COLUMN summary TEXT NOT NULL DEFAULT ''");
    } catch {
      /* Column already exists. */
    }
    this.sql.exec(CREATE_CONTEXT_ENTRIES);
    this.sql.exec(CREATE_CONTEXT_SESSION_INDEX);
    this.sql.exec(CREATE_CONTEXT_DEDUP_INDEX);

    // Prefer FTS5 trigram for CJK substring search; fallback to unicode61, then LIKE-only
    try {
      this.sql.exec("CREATE VIRTUAL TABLE IF NOT EXISTS context_fts USING fts5(content, tokenize='trigram')");
      this.ftsMode = 'trigram';
    } catch {
      try {
        this.sql.exec("CREATE VIRTUAL TABLE IF NOT EXISTS context_fts USING fts5(content, tokenize='unicode61')");
        this.ftsMode = 'unicode61';
      } catch {
        this.ftsMode = 'none';
      }
    }
    this.reconcileMessageCounts();
  }

  /**
   * Migration-safe reconciliation: sessions whose stored message_count lags behind the
   * number of context_entries (e.g. entries imported via ctx_append before counts were synced)
   * are raised to that count. Never lowers an existing count and never touches other data.
   */
  reconcileMessageCounts(): void {
    this.sql.exec(
      'UPDATE sessions SET message_count = (SELECT COUNT(*) FROM context_entries WHERE context_entries.session_id = sessions.id) WHERE (SELECT COUNT(*) FROM context_entries WHERE context_entries.session_id = sessions.id) > message_count',
    );
  }

  /**
   * Keeps sessions.message_count in sync with context_entries after a new entry is stored:
   * raises it to the entry count when it lags (never lowers it) and bumps updated_at forward only.
   */
  private syncSessionMessageCount(sessionId: string, now: number): void {
    this.sql.exec(
      'UPDATE sessions SET message_count = MAX(message_count, (SELECT COUNT(*) FROM context_entries WHERE session_id = ?)), updated_at = MAX(updated_at, ?) WHERE id = ?',
      sessionId,
      now,
      sessionId,
    );
  }

  getFtsMode(): FtsMode {
    return this.ftsMode;
  }

  private resolveSession(sessionId?: string, now: number = Date.now()) {
    const trimmed = sessionId?.trim();
    if (!trimmed) return this.sessions.getActiveSession(now);
    const rows = this.sql
      .exec<{
        id: string;
        name: string;
        status: string;
        target: string;
        summary: string;
        message_count: number;
      }>('SELECT id, name, status, target, summary, message_count FROM sessions WHERE id = ?', trimmed)
      .toArray();
    if (!rows.length) return null;
    const r = rows[0]!;
    return {
      id: r.id,
      name: r.name,
      status: r.status,
      target: r.target,
      summary: r.summary,
      messageCount: r.message_count,
    };
  }

  /** Appends a conversation entry and indexes it in FTS5. Deduplicates on (session_id, role, message_id). */
  append(params: {
    role: ContextRole;
    content: string;
    sessionId?: string;
    messageId?: string | null;
    now?: number;
  }): {
    id: number;
    session_id: string;
    role: ContextRole;
    content: string;
    message_id: string | null;
    created_at: number;
    deduplicated: boolean;
  } {
    const now = params.now ?? Date.now();
    const content = params.content.trim().slice(0, 16000);
    if (!content) throw new Error('Context content must not be empty');
    const session = this.resolveSession(params.sessionId, now);
    if (!session) throw new Error('Session not found');
    const msgId = params.messageId?.trim() ? params.messageId.trim().slice(0, 256) : null;

    const inserted = this.sql
      .exec<{ id: number }>(
        'INSERT OR IGNORE INTO context_entries (session_id, role, content, message_id, compacted, created_at) VALUES (?, ?, ?, ?, 0, ?) RETURNING id',
        session.id,
        params.role,
        content,
        msgId,
        now,
      )
      .toArray();

    if (inserted.length) {
      const newId = inserted[0]!.id;
      if (this.ftsMode !== 'none') {
        try {
          this.sql.exec('INSERT INTO context_fts (rowid, content) VALUES (?, ?)', newId, content);
        } catch {
          /* Best-effort FTS sync; LIKE fallback remains intact. */
        }
      }
      this.syncSessionMessageCount(session.id, now);
      return {
        id: newId,
        session_id: session.id,
        role: params.role,
        content,
        message_id: msgId,
        created_at: now,
        deduplicated: false,
      };
    }

    // Deduplicated existing entry
    const existing = this.sql
      .exec<EntryRow>(
        'SELECT * FROM context_entries WHERE session_id = ? AND role = ? AND message_id = ? LIMIT 1',
        session.id,
        params.role,
        msgId,
      )
      .toArray()[0];

    return {
      id: existing?.id ?? 0,
      session_id: session.id,
      role: params.role,
      content: existing?.content ?? content,
      message_id: msgId,
      created_at: existing?.created_at ?? now,
      deduplicated: true,
    };
  }

  /** Returns session metadata, rolling summary, and recent non-compacted entries. */
  get(params: { sessionId?: string; limit?: number; now?: number } = {}) {
    const now = params.now ?? Date.now();
    const limit = Math.max(1, Math.min(100, Math.floor(params.limit ?? 20)));
    const session = this.resolveSession(params.sessionId, now);
    if (!session) throw new Error('Session not found');

    const recentRows = this.sql
      .exec<EntryRow>(
        'SELECT * FROM context_entries WHERE session_id = ? AND compacted = 0 ORDER BY id DESC LIMIT ?',
        session.id,
        limit,
      )
      .toArray()
      .reverse();

    const stats = this.sql
      .exec<{ total: number; compacted_count: number }>(
        'SELECT COUNT(*) AS total, COALESCE(SUM(CASE WHEN compacted <> 0 THEN 1 ELSE 0 END), 0) AS compacted_count FROM context_entries WHERE session_id = ?',
        session.id,
      )
      .toArray()[0];

    return {
      session: {
        id: session.id,
        name: session.name,
        status: session.status,
        target: session.target || null,
        summary: session.summary,
        messageCount: session.messageCount,
      },
      entries: recentRows.map(toEntry),
      totalEntries: stats?.total ?? 0,
      compactedCount: stats?.compacted_count ?? 0,
    };
  }

  /**
   * Full-text search across all sessions (including archived) or a single session.
   * Combines FTS5 with CJK-friendly LIKE fallback so short Chinese queries (e.g. 2-char) match reliably.
   */
  search(params: { query: string; sessionId?: string; limit?: number }): {
    query: string;
    engine: FtsMode | 'hybrid';
    matches: ContextSearchMatch[];
  } {
    const rawQuery = params.query.trim();
    if (!rawQuery) return { query: '', engine: this.ftsMode, matches: [] };
    const limit = Math.max(1, Math.min(50, Math.floor(params.limit ?? 10)));
    const sessionFilter = params.sessionId?.trim() || null;
    const terms = rawQuery.split(/\s+/).filter(Boolean).slice(0, 6);

    const seen = new Set<number>();
    const matches: ContextSearchMatch[] = [];
    const pushRows = (rows: SearchRow[]) => {
      for (const r of rows) {
        if (seen.has(r.id)) continue;
        seen.add(r.id);
        matches.push({
          id: r.id,
          session_id: r.session_id,
          session_name: r.session_name ?? r.session_id,
          role: toRole(r.role),
          content: r.content,
          compacted: r.compacted !== 0,
          created_at: r.created_at,
        });
        if (matches.length >= limit) break;
      }
    };

    // 1. FTS5 search when eligible (trigram requires >= 3 chars per term)
    const canUseFts =
      this.ftsMode !== 'none' &&
      (this.ftsMode !== 'trigram' || terms.every((t) => t.length >= 3));

    let usedFts = false;
    if (canUseFts) {
      try {
        const ftsExpr = terms.map(toFtsPhrase).join(' AND ');
        const rows = sessionFilter
          ? this.sql
              .exec<SearchRow>(
                'SELECT e.*, s.name AS session_name FROM context_fts f JOIN context_entries e ON e.id = f.rowid LEFT JOIN sessions s ON s.id = e.session_id WHERE context_fts MATCH ? AND e.session_id = ? ORDER BY e.created_at DESC, e.id DESC LIMIT ?',
                ftsExpr,
                sessionFilter,
                limit,
              )
              .toArray()
          : this.sql
              .exec<SearchRow>(
                'SELECT e.*, s.name AS session_name FROM context_fts f JOIN context_entries e ON e.id = f.rowid LEFT JOIN sessions s ON s.id = e.session_id WHERE context_fts MATCH ? ORDER BY e.created_at DESC, e.id DESC LIMIT ?',
                ftsExpr,
                limit,
              )
              .toArray();
        usedFts = true;
        pushRows(rows);
      } catch {
        /* Fall through to LIKE search. */
      }
    }

    // 2. CJK-friendly substring LIKE fallback (for 1-2 char queries, unicode61 CJK substrings, or filling up to limit)
    const needsFallback =
      matches.length < limit &&
      (!usedFts || hasCjk(rawQuery) || terms.some((t) => t.length < 3));

    if (needsFallback) {
      const likeClauses = terms.map(() => "e.content LIKE ? ESCAPE '\\'").join(' AND ');
      const likeBindings: unknown[] = terms.map((t) => `%${escapeLike(t)}%`);
      const whereSession = sessionFilter ? ' AND e.session_id = ?' : '';
      if (sessionFilter) likeBindings.push(sessionFilter);
      likeBindings.push(limit);

      const rows = this.sql
        .exec<SearchRow>(
          `SELECT e.*, s.name AS session_name FROM context_entries e LEFT JOIN sessions s ON s.id = e.session_id WHERE ${likeClauses}${whereSession} ORDER BY e.created_at DESC, e.id DESC LIMIT ?`,
          ...likeBindings,
        )
        .toArray();
      pushRows(rows);
    }

    return {
      query: rawQuery,
      engine: usedFts && needsFallback ? 'hybrid' : usedFts ? this.ftsMode : 'none',
      matches,
    };
  }

  /**
   * Returns a session's chronological transcript with accurate 1-based conversation turn numbers,
   * supporting pagination (`beforeId`) and jump-to-match windows (`aroundId`).
   */
  getTranscript(params: {
    sessionId?: string;
    limit?: number;
    beforeId?: number;
    aroundId?: number;
    now?: number;
  } = {}): {
    session: {
      id: string;
      name: string;
      status: string;
      target: string | null;
      summary: string;
      messageCount: number;
    };
    entries: Array<ContextEntry & { turnNumber: number }>;
    totalEntries: number;
    totalTurns: number;
    hasMore: boolean;
    oldestId: number | null;
  } {
    const now = params.now ?? Date.now();
    const limit = Math.max(1, Math.min(120, Math.floor(params.limit ?? 60)));
    const session = this.resolveSession(params.sessionId, now);
    if (!session) throw new Error('Session not found');

    // Compute exact 1-based turn index across the entire session (increments on every 'user' entry).
    const userIds = this.sql
      .exec<{ id: number }>("SELECT id FROM context_entries WHERE session_id = ? AND role = 'user' ORDER BY id ASC", session.id)
      .toArray()
      .map((r) => r.id);
    const totalTurns = userIds.length;
    const turnForId = (entryId: number): number => {
      if (userIds.length === 0) return 1;
      let lo = 0;
      let hi = userIds.length - 1;
      let ans = 0;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (userIds[mid]! <= entryId) {
          ans = mid + 1;
          lo = mid + 1;
        } else {
          hi = mid - 1;
        }
      }
      return Math.max(1, ans);
    };

    const totalEntries =
      this.sql
        .exec<{ n: number }>('SELECT COUNT(*) AS n FROM context_entries WHERE session_id = ?', session.id)
        .toArray()[0]?.n ?? 0;

    let rows: EntryRow[];
    const aroundId = typeof params.aroundId === 'number' && Number.isInteger(params.aroundId) && params.aroundId > 0 ? params.aroundId : null;
    const beforeId = typeof params.beforeId === 'number' && Number.isInteger(params.beforeId) && params.beforeId > 0 ? params.beforeId : null;

    if (aroundId !== null) {
      const half = Math.max(10, Math.floor(limit / 2));
      const beforeRows = this.sql
        .exec<EntryRow>(
          'SELECT * FROM context_entries WHERE session_id = ? AND id <= ? ORDER BY id DESC LIMIT ?',
          session.id,
          aroundId,
          half,
        )
        .toArray()
        .reverse();
      const afterRows = this.sql
        .exec<EntryRow>(
          'SELECT * FROM context_entries WHERE session_id = ? AND id > ? ORDER BY id ASC LIMIT ?',
          session.id,
          aroundId,
          half,
        )
        .toArray();
      rows = [...beforeRows, ...afterRows];
    } else if (beforeId !== null) {
      rows = this.sql
        .exec<EntryRow>(
          'SELECT * FROM context_entries WHERE session_id = ? AND id < ? ORDER BY id DESC LIMIT ?',
          session.id,
          beforeId,
          limit,
        )
        .toArray()
        .reverse();
    } else {
      rows = this.sql
        .exec<EntryRow>(
          'SELECT * FROM context_entries WHERE session_id = ? ORDER BY id DESC LIMIT ?',
          session.id,
          limit,
        )
        .toArray()
        .reverse();
    }

    const oldestId = rows.length > 0 ? rows[0]!.id : null;
    const hasMore =
      oldestId !== null
        ? (this.sql
            .exec<{ n: number }>('SELECT COUNT(*) AS n FROM context_entries WHERE session_id = ? AND id < ?', session.id, oldestId)
            .toArray()[0]?.n ?? 0) > 0
        : false;

    return {
      session: {
        id: session.id,
        name: session.name,
        status: session.status,
        target: session.target || null,
        summary: session.summary,
        messageCount: session.messageCount,
      },
      entries: rows.map((r) => ({ ...toEntry(r), turnNumber: turnForId(r.id) })),
      totalEntries,
      totalTurns,
      hasMore,
      oldestId,
    };
  }

  /**
   * Full-text search enriched with optional role filter and exact 1-based turn number per hit,
   * enabling instant jump-to-turn inside the Console Conversation Detail view.
   */
  searchDetailed(params: {
    query: string;
    sessionId?: string;
    role?: ContextRole;
    limit?: number;
  }): {
    query: string;
    engine: FtsMode | 'hybrid';
    matches: Array<ContextSearchMatch & { turnNumber: number }>;
  } {
    const wantLimit = Math.max(1, Math.min(50, Math.floor(params.limit ?? 30)));
    const rawLimit = params.role ? Math.min(50, wantLimit * 2) : wantLimit;
    const base = this.search({ query: params.query, sessionId: params.sessionId, limit: rawLimit });
    const filtered = params.role ? base.matches.filter((m) => m.role === params.role).slice(0, wantLimit) : base.matches.slice(0, wantLimit);

    // Cache user entry IDs per matched session to compute accurate 1-based turnNumber cleanly
    const userIdsBySession = new Map<string, number[]>();
    const getTurn = (sid: string, entryId: number): number => {
      let ids = userIdsBySession.get(sid);
      if (!ids) {
        ids = this.sql
          .exec<{ id: number }>("SELECT id FROM context_entries WHERE session_id = ? AND role = 'user' ORDER BY id ASC", sid)
          .toArray()
          .map((r) => r.id);
        userIdsBySession.set(sid, ids);
      }
      if (ids.length === 0) return 1;
      let lo = 0;
      let hi = ids.length - 1;
      let ans = 0;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (ids[mid]! <= entryId) {
          ans = mid + 1;
          lo = mid + 1;
        } else {
          hi = mid - 1;
        }
      }
      return Math.max(1, ans);
    };

    return {
      query: base.query,
      engine: base.engine,
      matches: filtered.map((m) => ({ ...m, turnNumber: getTurn(m.session_id, m.id) })),
    };
  }

  /**
   * Saves rolling summary (and optional concise title) on the session and marks older entries
   * beyond keepRecent as compacted = 1. Compacted entries remain searchable via ctx_search.
   */
  compact(params: {
    summary: string;
    title?: string;
    sessionId?: string;
    keepRecent?: number;
    now?: number;
  }): {
    session_id: string;
    session_name: string;
    summary_length: number;
    compacted_now: number;
    remaining_uncompacted: number;
  } {
    const now = params.now ?? Date.now();
    const summary = params.summary.trim().slice(0, 8000);
    if (!summary) throw new Error('Summary must not be empty');
    const keepRecent = Math.max(0, Math.min(100, Math.floor(params.keepRecent ?? 12)));
    const session = this.resolveSession(params.sessionId, now);
    if (!session) throw new Error('Session not found');

    const cleanTitle = params.title
      ? params.title.replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 64)
      : '';
    const nextName = cleanTitle || session.name;
    if (cleanTitle) {
      this.sql.exec(
        'UPDATE sessions SET summary = ?, name = ?, updated_at = ? WHERE id = ?',
        summary,
        cleanTitle,
        now,
        session.id,
      );
    } else {
      this.sql.exec('UPDATE sessions SET summary = ?, updated_at = ? WHERE id = ?', summary, now, session.id);
    }

    const uncompacted = this.sql
      .exec<{ id: number }>(
        'SELECT id FROM context_entries WHERE session_id = ? AND compacted = 0 ORDER BY id DESC',
        session.id,
      )
      .toArray();

    let compactedNow = 0;
    if (uncompacted.length > keepRecent) {
      const cutoffId = uncompacted[keepRecent]!.id;
      const toCompact = uncompacted.length - keepRecent;
      this.sql.exec(
        'UPDATE context_entries SET compacted = 1 WHERE session_id = ? AND compacted = 0 AND id <= ?',
        session.id,
        cutoffId,
      );
      compactedNow = toCompact;
    }

    const remaining = Math.min(uncompacted.length, keepRecent);
    return {
      session_id: session.id,
      session_name: nextName,
      summary_length: summary.length,
      compacted_now: compactedNow,
      remaining_uncompacted: remaining,
    };
  }
}
