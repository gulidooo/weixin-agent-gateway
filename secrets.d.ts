// Runtime secrets and optional adapter configuration; never commit actual values.
interface Env {
  BRIDGE_TOKEN: string;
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
}
