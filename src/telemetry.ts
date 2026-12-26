// Routing health, latency & failover telemetry (7-day rolling window in DO SQLite).

export const CREATE_ROUTE_TELEMETRY = `CREATE TABLE IF NOT EXISTS route_telemetry (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts INTEGER NOT NULL,
  message_id TEXT NOT NULL DEFAULT '',
  target TEXT NOT NULL,
  worker_id TEXT NOT NULL DEFAULT '',
  runtime TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL,
  latency_ms INTEGER NOT NULL DEFAULT 0,
  fallback INTEGER NOT NULL DEFAULT 0,
  error TEXT NOT NULL DEFAULT ''
)`;

const TELEMETRY_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

export type RouteTelemetryRow = {
  ts: number;
  target: string;
  worker_id: string;
  runtime: string;
  status: string;
  latency_ms: number;
  fallback: number;
  error: string;
};

export interface NodeTelemetryStat {
  key: string;
  label: string;
  runtime: string;
  total: number;
  ok: number;
  failed: number;
  failovers: number;
  successRate: number;
  avgLatencyMs: number;
  p95LatencyMs: number;
  lastTs: number;
}

export interface TelemetrySummary {
  windowDays: number;
  totalCalls: number;
  okCalls: number;
  failedCalls: number;
  failoverCalls: number;
  successRate: number;
  avgLatencyMs: number;
  byNode: NodeTelemetryStat[];
}

export function recordRouteTelemetry(
  sql: SqlStorage,
  entry: {
    messageId?: string;
    target: string;
    workerId?: string;
    runtime?: string;
    status: 'ok' | 'error' | 'cancelled' | 'failover';
    latencyMs?: number;
    fallback?: boolean;
    error?: string;
    now?: number;
  },
): void {
  const ts = entry.now ?? Date.now();
  try {
    sql.exec(
      'INSERT INTO route_telemetry (ts,message_id,target,worker_id,runtime,status,latency_ms,fallback,error) VALUES(?,?,?,?,?,?,?,?,?)',
      ts,
      (entry.messageId ?? '').slice(0, 128),
      (entry.target || 'unknown').slice(0, 64),
      (entry.workerId ?? '').slice(0, 64),
      (entry.runtime ?? '').slice(0, 32),
      entry.status,
      Math.max(0, Math.min(3_600_000, Math.round(entry.latencyMs ?? 0))),
      entry.fallback ? 1 : 0,
      (entry.error ?? '').slice(0, 180),
    );
    sql.exec('DELETE FROM route_telemetry WHERE ts < ?', ts - TELEMETRY_RETENTION_MS);
    sql.exec('DELETE FROM route_telemetry WHERE id NOT IN (SELECT id FROM route_telemetry ORDER BY id DESC LIMIT 1000)');
  } catch {
    // Telemetry is best-effort and must never fail primary message flow.
  }
}

export function queryTelemetrySummary(sql: SqlStorage, now = Date.now(), days = 7): TelemetrySummary {
  const since = now - days * 86_400_000;
  const rows = sql
    .exec<RouteTelemetryRow>(
      'SELECT ts,target,worker_id,runtime,status,latency_ms,fallback,error FROM route_telemetry WHERE ts >= ? ORDER BY id DESC LIMIT 1000',
      since,
    )
    .toArray();

  const grouped = new Map<
    string,
    {
      label: string;
      runtime: string;
      total: number;
      ok: number;
      failed: number;
      failovers: number;
      latencies: number[];
      lastTs: number;
    }
  >();

  let totalCalls = 0;
  let okCalls = 0;
  let failedCalls = 0;
  let failoverCalls = 0;
  const allLatencies: number[] = [];

  for (const r of rows) {
    const key = r.worker_id || r.target || 'unknown';
    let g = grouped.get(key);
    if (!g) {
      g = {
        label: key,
        runtime: r.runtime || (r.target === 'grok' ? 'grok' : 'local'),
        total: 0,
        ok: 0,
        failed: 0,
        failovers: 0,
        latencies: [],
        lastTs: r.ts,
      };
      grouped.set(key, g);
    }
    if (r.ts > g.lastTs) g.lastTs = r.ts;
    if (r.status === 'failover') {
      failoverCalls++;
      g.failovers++;
      continue;
    }
    totalCalls++;
    g.total++;
    if (r.status === 'ok') {
      okCalls++;
      g.ok++;
      if (r.latency_ms > 0) {
        g.latencies.push(r.latency_ms);
        allLatencies.push(r.latency_ms);
      }
    } else if (r.status === 'error') {
      failedCalls++;
      g.failed++;
    }
    if (r.fallback) {
      failoverCalls++;
      g.failovers++;
    }
  }

  const calcStats = (arr: number[]): { avg: number; p95: number } => {
    if (!arr.length) return { avg: 0, p95: 0 };
    const sorted = [...arr].sort((a, b) => a - b);
    const avg = Math.round(sorted.reduce((s, v) => s + v, 0) / sorted.length);
    const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ?? avg;
    return { avg, p95 };
  };

  const byNode: NodeTelemetryStat[] = Array.from(grouped.entries())
    .map(([key, g]) => {
      const { avg, p95 } = calcStats(g.latencies);
      return {
        key,
        label: g.label,
        runtime: g.runtime,
        total: g.total,
        ok: g.ok,
        failed: g.failed,
        failovers: g.failovers,
        successRate: g.total > 0 ? Math.round((g.ok / g.total) * 100) : 100,
        avgLatencyMs: avg,
        p95LatencyMs: p95,
        lastTs: g.lastTs,
      };
    })
    .sort((a, b) => b.total - a.total || b.lastTs - a.lastTs);

  return {
    windowDays: days,
    totalCalls,
    okCalls,
    failedCalls,
    failoverCalls,
    successRate: totalCalls > 0 ? Math.round((okCalls / totalCalls) * 100) : 100,
    avgLatencyMs: calcStats(allLatencies).avg,
    byNode,
  };
}
