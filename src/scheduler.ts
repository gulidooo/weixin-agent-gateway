// Scheduled Agent Jobs inside WeixinAccount Durable Object (powered by native DO Alarms).
// All wall-clock schedules use Beijing Time (UTC+8) so mobile users can set intuitive "16:15" / "08:30" times.

export const CREATE_SCHEDULED_JOBS = `CREATE TABLE IF NOT EXISTS scheduled_jobs (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  prompt TEXT NOT NULL,
  target TEXT NOT NULL DEFAULT '',
  model TEXT NOT NULL DEFAULT '',
  workspace TEXT NOT NULL DEFAULT '',
  schedule_kind TEXT NOT NULL,
  time_hhmm TEXT NOT NULL DEFAULT '09:00',
  weekdays TEXT NOT NULL DEFAULT '1,2,3,4,5',
  interval_minutes INTEGER NOT NULL DEFAULT 60,
  run_at INTEGER,
  enabled INTEGER NOT NULL DEFAULT 1,
  next_run_at INTEGER,
  last_run_at INTEGER,
  last_status TEXT NOT NULL DEFAULT '',
  last_message_id TEXT NOT NULL DEFAULT '',
  last_error TEXT NOT NULL DEFAULT '',
  run_count INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
)`;

export const CREATE_SCHEDULED_JOB_RUNS = `CREATE TABLE IF NOT EXISTS scheduled_job_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id TEXT NOT NULL,
  job_name TEXT NOT NULL,
  ts INTEGER NOT NULL,
  status TEXT NOT NULL,
  target TEXT NOT NULL DEFAULT '',
  message_id TEXT NOT NULL DEFAULT '',
  error TEXT NOT NULL DEFAULT ''
)`;

export type ScheduleKind = 'daily' | 'weekdays' | 'interval' | 'once';

export type ScheduledJobRecord = {
  id: string;
  name: string;
  prompt: string;
  target: string;
  model: string;
  workspace: string;
  schedule_kind: ScheduleKind;
  time_hhmm: string;
  weekdays: string;
  interval_minutes: number;
  run_at: number | null;
  enabled: number;
  next_run_at: number | null;
  last_run_at: number | null;
  last_status: string;
  last_message_id: string;
  last_error: string;
  run_count: number;
  created_at: number;
  updated_at: number;
};

export type ScheduledJobRunRecord = {
  id: number;
  job_id: string;
  job_name: string;
  ts: number;
  status: string;
  target: string;
  message_id: string;
  error: string;
};

const BJ_OFFSET_MS = 8 * 60 * 60 * 1000;

function parseHhMm(raw: string): { hour: number; minute: number } {
  const m = /^(\d{1,2}):(\d{2})$/.exec(raw.trim());
  if (!m) return { hour: 9, minute: 0 };
  const hour = Math.max(0, Math.min(23, Number(m[1])));
  const minute = Math.max(0, Math.min(59, Number(m[2])));
  return { hour, minute };
}

function parseWeekdays(raw: string): Set<number> {
  // 0 = Sunday, 1 = Monday ... 6 = Saturday
  const set = new Set<number>();
  for (const part of raw.split(',')) {
    const n = Number(part.trim());
    if (Number.isInteger(n) && n >= 0 && n <= 6) set.add(n);
  }
  if (set.size === 0) {
    set.add(1);
    set.add(2);
    set.add(3);
    set.add(4);
    set.add(5);
  }
  return set;
}

/**
 * Computes the next UTC epoch timestamp (ms) strictly greater than `nowMs` for a scheduled job.
 * Uses Beijing Time (UTC+8) for daily/weekdays wall-clock schedules.
 */
export function computeNextRunAt(
  job: {
    schedule_kind: ScheduleKind;
    time_hhmm: string;
    weekdays: string;
    interval_minutes: number;
    run_at: number | null;
    enabled: number;
  },
  nowMs: number,
): number | null {
  if (!job.enabled) return null;

  if (job.schedule_kind === 'once') {
    if (typeof job.run_at === 'number' && Number.isFinite(job.run_at) && job.run_at > nowMs) {
      return job.run_at;
    }
    return null;
  }

  if (job.schedule_kind === 'interval') {
    const mins = Math.max(5, Math.min(7 * 24 * 60, Math.round(job.interval_minutes || 60)));
    return nowMs + mins * 60_000;
  }

  // daily or weekdays in UTC+8
  const { hour, minute } = parseHhMm(job.time_hhmm || '09:00');
  const allowedDays = job.schedule_kind === 'daily' ? new Set([0, 1, 2, 3, 4, 5, 6]) : parseWeekdays(job.weekdays);

  const bjNow = new Date(nowMs + BJ_OFFSET_MS);
  const baseUtcMidnightBj = Date.UTC(bjNow.getUTCFullYear(), bjNow.getUTCMonth(), bjNow.getUTCDate()) - BJ_OFFSET_MS;

  for (let offsetDays = 0; offsetDays <= 8; offsetDays++) {
    const candidateUtc = baseUtcMidnightBj + offsetDays * 86_400_000 + hour * 3_600_000 + minute * 60_000;
    if (candidateUtc <= nowMs + 1000) continue;
    const candidateBjDay = new Date(candidateUtc + BJ_OFFSET_MS).getUTCDay();
    if (allowedDays.has(candidateBjDay)) return candidateUtc;
  }
  return null;
}

export function listScheduledJobs(sql: SqlStorage): ScheduledJobRecord[] {
  return sql
    .exec<ScheduledJobRecord>(
      'SELECT * FROM scheduled_jobs ORDER BY enabled DESC, COALESCE(next_run_at, 9999999999999) ASC, updated_at DESC LIMIT 30',
    )
    .toArray();
}

export function listScheduledJobRuns(sql: SqlStorage, limit = 20): ScheduledJobRunRecord[] {
  return sql
    .exec<ScheduledJobRunRecord>('SELECT * FROM scheduled_job_runs ORDER BY id DESC LIMIT ?', Math.max(1, Math.min(50, limit)))
    .toArray();
}

export function upsertScheduledJob(
  sql: SqlStorage,
  input: {
    id?: string;
    name: string;
    prompt: string;
    target?: string;
    model?: string;
    workspace?: string;
    scheduleKind: ScheduleKind;
    timeHhmm?: string;
    weekdays?: string;
    intervalMinutes?: number;
    runAt?: number | null;
    enabled?: boolean;
  },
  now = Date.now(),
): ScheduledJobRecord {
  const name = input.name.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 64);
  const prompt = input.prompt.trim().slice(0, 6000);
  if (!name) throw new Error('任务名称不能为空');
  if (!prompt) throw new Error('执行指令不能为空');

  const kind: ScheduleKind =
    input.scheduleKind === 'daily' ||
    input.scheduleKind === 'weekdays' ||
    input.scheduleKind === 'interval' ||
    input.scheduleKind === 'once'
      ? input.scheduleKind
      : 'daily';
  const { hour, minute } = parseHhMm(input.timeHhmm || '09:00');
  const timeHhmm = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
  const weekdays = Array.from(parseWeekdays(input.weekdays || '1,2,3,4,5'))
    .sort((a, b) => a - b)
    .join(',');
  const intervalMinutes = Math.max(5, Math.min(7 * 24 * 60, Math.round(Number(input.intervalMinutes) || 60)));
  const runAt =
    kind === 'once'
      ? typeof input.runAt === 'number' && Number.isFinite(input.runAt)
        ? Math.round(input.runAt)
        : now + 10 * 60_000
      : null;
  if (kind === 'once' && (!runAt || runAt <= now)) {
    throw new Error('一次性任务的执行时间必须晚于当前时间');
  }
  const enabled = input.enabled === false ? 0 : 1;
  const target = (input.target ?? '').trim().slice(0, 64);
  const model = (input.model ?? '').trim().slice(0, 80);
  const workspace = (input.workspace ?? '').trim().slice(0, 80);
  const id = input.id?.trim() || `job-${crypto.randomUUID().slice(0, 12)}`;

  const nextRunAt = computeNextRunAt(
    { schedule_kind: kind, time_hhmm: timeHhmm, weekdays, interval_minutes: intervalMinutes, run_at: runAt, enabled },
    now,
  );

  const existing = sql.exec<ScheduledJobRecord>('SELECT * FROM scheduled_jobs WHERE id=?', id).toArray()[0];
  if (existing) {
    sql.exec(
      `UPDATE scheduled_jobs
       SET name=?,prompt=?,target=?,model=?,workspace=?,schedule_kind=?,time_hhmm=?,weekdays=?,interval_minutes=?,run_at=?,enabled=?,next_run_at=?,updated_at=?
       WHERE id=?`,
      name,
      prompt,
      target,
      model,
      workspace,
      kind,
      timeHhmm,
      weekdays,
      intervalMinutes,
      runAt,
      enabled,
      nextRunAt,
      now,
      id,
    );
  } else {
    sql.exec(
      `INSERT INTO scheduled_jobs
       (id,name,prompt,target,model,workspace,schedule_kind,time_hhmm,weekdays,interval_minutes,run_at,enabled,next_run_at,last_run_at,last_status,last_message_id,last_error,run_count,created_at,updated_at)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,NULL,'','','',0,?,?)`,
      id,
      name,
      prompt,
      target,
      model,
      workspace,
      kind,
      timeHhmm,
      weekdays,
      intervalMinutes,
      runAt,
      enabled,
      nextRunAt,
      now,
      now,
    );
  }
  return sql.exec<ScheduledJobRecord>('SELECT * FROM scheduled_jobs WHERE id=?', id).toArray()[0]!;
}

export function toggleScheduledJob(sql: SqlStorage, id: string, enabled: boolean, now = Date.now()): ScheduledJobRecord {
  const existing = sql.exec<ScheduledJobRecord>('SELECT * FROM scheduled_jobs WHERE id=?', id.trim()).toArray()[0];
  if (!existing) throw new Error('定时任务不存在');
  const nextFlag = enabled ? 1 : 0;
  const nextRunAt = computeNextRunAt({ ...existing, enabled: nextFlag }, now);
  sql.exec('UPDATE scheduled_jobs SET enabled=?,next_run_at=?,updated_at=? WHERE id=?', nextFlag, nextRunAt, now, existing.id);
  return sql.exec<ScheduledJobRecord>('SELECT * FROM scheduled_jobs WHERE id=?', existing.id).toArray()[0]!;
}

export function deleteScheduledJob(sql: SqlStorage, id: string): boolean {
  const rows = sql.exec<{ id: string }>('DELETE FROM scheduled_jobs WHERE id=? RETURNING id', id.trim()).toArray();
  return rows.length > 0;
}

export function claimDueScheduledJobs(sql: SqlStorage, now = Date.now()): ScheduledJobRecord[] {
  const due = sql
    .exec<ScheduledJobRecord>(
      'SELECT * FROM scheduled_jobs WHERE enabled=1 AND next_run_at IS NOT NULL AND next_run_at <= ? ORDER BY next_run_at ASC LIMIT 5',
      now,
    )
    .toArray();
  for (const job of due) {
    // Advance next_run_at atomically BEFORE dispatching so alarm retries never double-fire.
    const nextEnabled = job.schedule_kind === 'once' ? 0 : job.enabled;
    const nextRun = computeNextRunAt({ ...job, enabled: nextEnabled }, now + 1000);
    sql.exec(
      'UPDATE scheduled_jobs SET enabled=?,next_run_at=?,last_run_at=?,run_count=run_count+1,updated_at=? WHERE id=?',
      nextEnabled,
      nextRun,
      now,
      now,
      job.id,
    );
  }
  return due;
}

export function recordScheduledJobRun(
  sql: SqlStorage,
  params: { jobId: string; jobName: string; status: 'ok' | 'error'; target?: string; messageId?: string; error?: string; now?: number },
): void {
  const ts = params.now ?? Date.now();
  const err = (params.error ?? '').slice(0, 240);
  const tgt = (params.target ?? '').slice(0, 64);
  const mid = (params.messageId ?? '').slice(0, 128);
  sql.exec(
    'UPDATE scheduled_jobs SET last_run_at=?,last_status=?,last_message_id=?,last_error=?,updated_at=? WHERE id=?',
    ts,
    params.status,
    mid,
    err,
    ts,
    params.jobId,
  );
  sql.exec(
    'INSERT INTO scheduled_job_runs (job_id,job_name,ts,status,target,message_id,error) VALUES(?,?,?,?,?,?,?)',
    params.jobId,
    params.jobName,
    ts,
    params.status,
    tgt,
    mid,
    err,
  );
  sql.exec('DELETE FROM scheduled_job_runs WHERE id NOT IN (SELECT id FROM scheduled_job_runs ORDER BY id DESC LIMIT 60)');
}

export function earliestScheduledJobAt(sql: SqlStorage): number | null {
  const row = sql
    .exec<{ next_run_at: number | null }>('SELECT MIN(next_run_at) AS next_run_at FROM scheduled_jobs WHERE enabled=1 AND next_run_at IS NOT NULL')
    .toArray()[0];
  return typeof row?.next_run_at === 'number' ? row.next_run_at : null;
}
