// Runtime secrets and optional adapter configuration; never commit actual values.
interface Env {
  BRIDGE_TOKEN: string;
  /** Optional. Dedicated >=32-char Bearer token for local agent daemons (/ws/agent, /mcp, /api/status, /admin/attachment) without sharing or rotating BRIDGE_TOKEN. */
  AGENT_TOKEN?: string;
  /** Optional. https:// URL of the Grok Bot webhook trigger (backward-compatible default). */
  GROK_WEBHOOK_URL?: string;
  /** Optional. HMAC-SHA256 signing secret for GROK_WEBHOOK_URL. */
  GROK_WEBHOOK_SECRET?: string;
  /** Optional. Single-target adapter override: 'grok' | 'agy' | 'orca' | 'generic'. */
  WEBHOOK_ADAPTER?: string;
  /** Optional. Single-target HTTPS webhook URL. */
  WEBHOOK_URL?: string;
  /** Optional. Single-target webhook signing secret. */
  WEBHOOK_SECRET?: string;
  /** Optional. JSON array of webhook targets: [{ name, adapter, url, secret?, default? }]. */
  WEBHOOK_TARGETS_JSON?: string;
  /** Optional. Offline fallback policy when all local WS workers for a runtime are offline: 'auto' (default, falls back to grok/default HTTP target), '<targetName>', or 'queue'/'none'. */
  WS_OFFLINE_FALLBACK?: string;
  /** Optional. Override WS worker stale heartbeat timeout in ms (default 90000). */
  WS_WORKER_STALE_MS?: string;
  /** Optional. Override WS dispatch ack timeout in ms (default 4000). */
  WS_ACK_TIMEOUT_MS?: string;
}
