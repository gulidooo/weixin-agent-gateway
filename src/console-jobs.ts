// Hibernation-safe Asynchronous Console Jobs (DO SQLite + WS RPC fire-and-collect).
// Eliminates Safari / Cloudflare HTTP timeout on long LLM operations:
// - prompt_enhance (Interactive Prompt Enhancer)
// - multi_compare (Multi-Model Parallel Comparison, formerly "PK")
// - family_chat (Isolated Family Tenant Chat turn with zero WeChat pollution)

export const CREATE_CONSOLE_JOBS = `CREATE TABLE IF NOT EXISTS console_jobs (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  status TEXT NOT NULL,
  meta_json TEXT NOT NULL DEFAULT '{}',
  result_json TEXT NOT NULL DEFAULT '{}',
  error TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
)`;

export const CREATE_CONSOLE_JOB_RPC_MAP = `CREATE TABLE IF NOT EXISTS console_job_rpcs (
  rpc_id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL,
  slot TEXT NOT NULL,
  target TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'running',
  result_json TEXT NOT NULL DEFAULT '{}',
  error TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
)`;

export type ConsoleJobRow = {
  id: string;
  tenant_id: string;
  kind: string;
  status: string;
  meta_json: string;
  result_json: string;
  error: string;
  created_at: number;
  updated_at: number;
};

export type ConsoleJobRpcRow = {
  rpc_id: string;
  job_id: string;
  slot: string;
  target: string;
  status: string;
  result_json: string;
  error: string;
  created_at: number;
};

export function createAsyncJob(
  sql: SqlStorage,
  params: {
    id?: string;
    tenantId: string;
    kind: 'prompt_enhance' | 'multi_compare' | 'family_chat';
    status?: 'running' | 'done' | 'error';
    meta?: Record<string, unknown>;
    result?: Record<string, unknown>;
    error?: string;
    now?: number;
  },
): ConsoleJobRow {
  const now = params.now ?? Date.now();
  const id = params.id ?? 'cjob-' + crypto.randomUUID().replace(/-/g, '').slice(0, 14);
  sql.exec(
    'INSERT INTO console_jobs (id,tenant_id,kind,status,meta_json,result_json,error,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)',
    id,
    params.tenantId,
    params.kind,
    params.status ?? 'running',
    JSON.stringify(params.meta ?? {}),
    JSON.stringify(params.result ?? {}),
    (params.error ?? '').slice(0, 300),
    now,
    now,
  );
  // Prune old jobs (> 24h or > 80 rows)
  sql.exec('DELETE FROM console_jobs WHERE id NOT IN (SELECT id FROM console_jobs ORDER BY created_at DESC LIMIT 80)');
  sql.exec('DELETE FROM console_job_rpcs WHERE created_at < ?', now - 24 * 60 * 60 * 1000);
  return sql.exec<ConsoleJobRow>('SELECT * FROM console_jobs WHERE id=?', id).toArray()[0]!;
}

export function registerJobRpcSlot(
  sql: SqlStorage,
  params: { rpcId: string; jobId: string; slot: string; target: string; now?: number },
): void {
  const now = params.now ?? Date.now();
  sql.exec(
    "INSERT OR REPLACE INTO console_job_rpcs (rpc_id,job_id,slot,target,status,result_json,error,created_at) VALUES(?,?,?,?,'running','{}','',?)",
    params.rpcId,
    params.jobId,
    params.slot,
    params.target,
    now,
  );
}

export function getAsyncJob(sql: SqlStorage, jobId: string, tenantId: string, isMaster: boolean): ConsoleJobRow | null {
  const row = sql.exec<ConsoleJobRow>('SELECT * FROM console_jobs WHERE id=?', jobId.trim()).toArray()[0];
  if (!row) return null;
  if (!isMaster && row.tenant_id !== tenantId) return null;
  return row;
}

export function completeJobSlot(
  sql: SqlStorage,
  rpcId: string,
  outcome: { ok: boolean; data?: unknown; error?: string },
  now = Date.now(),
): { job: ConsoleJobRow; slot: ConsoleJobRpcRow; allDone: boolean; slots: ConsoleJobRpcRow[] } | null {
  const slot = sql.exec<ConsoleJobRpcRow>('SELECT * FROM console_job_rpcs WHERE rpc_id=?', rpcId).toArray()[0];
  if (!slot) return null;
  sql.exec(
    'UPDATE console_job_rpcs SET status=?,result_json=?,error=? WHERE rpc_id=?',
    outcome.ok ? 'done' : 'error',
    JSON.stringify(outcome.data ?? {}),
    (outcome.error ?? '').slice(0, 300),
    rpcId,
  );
  const job = sql.exec<ConsoleJobRow>('SELECT * FROM console_jobs WHERE id=?', slot.job_id).toArray()[0];
  if (!job) return null;
  const slots = sql.exec<ConsoleJobRpcRow>('SELECT * FROM console_job_rpcs WHERE job_id=? ORDER BY slot ASC', job.id).toArray();
  const allDone = slots.every((s) => s.status !== 'running');
  return { job, slot, allDone, slots };
}

export function updateAsyncJob(
  sql: SqlStorage,
  jobId: string,
  patch: { status: 'running' | 'done' | 'error'; result?: Record<string, unknown>; error?: string; now?: number },
): void {
  const now = patch.now ?? Date.now();
  sql.exec(
    'UPDATE console_jobs SET status=?,result_json=?,error=?,updated_at=? WHERE id=?',
    patch.status,
    JSON.stringify(patch.result ?? {}),
    (patch.error ?? '').slice(0, 300),
    now,
    jobId,
  );
}
