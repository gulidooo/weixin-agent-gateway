// Minimal WebSocket RPC handler for local-daemon (single-owner private gateway):
// - prompt_enhance: ephemeral prompt refinement via local harness (no WeChat side-effects)

import { redactSecrets, resolveWorkspaceDir } from './executors.mjs';

export async function handleDaemonRpc(frame, ctx) {
  const { method, params = {} } = frame;
  const { config, harness, capabilities } = ctx;
  const workspaces = capabilities.workspaces || [];

  switch (method) {
    case 'prompt_enhance': {
      const metaPrompt = String(params.metaPrompt || '').trim();
      if (!metaPrompt) throw new Error('metaPrompt is required');
      const ws = resolveWorkspaceDir(String(params.workspace || ''), workspaces, config.workdir);
      const startedAt = Date.now();
      const ephemeralEvent = {
        messageId: `rpc-pe-${Date.now()}`,
        sessionId: `ephemeral-pe-${Date.now()}`,
        sessionName: 'prompt-enhance',
        text: metaPrompt,
        _rawPrompt: metaPrompt,
        model: typeof params.model === 'string' && params.model.trim() ? params.model.trim() : '',
        effort: config.runtime === 'codex' ? 'low' : '',
        workspace: ws.name,
        hasAttachment: false,
        attachments: [],
      };
      const outcome = await harness.runTurn(
        ephemeralEvent,
        {},
        { ...config, execTimeoutMs: Math.min(config.execTimeoutMs || 150_000, 120_000) },
        undefined,
        {
          cwd: ws.path,
          workspaceName: ws.name,
          localAttachments: [],
        },
      );
      if (!outcome.ok || !outcome.replyText) {
        throw new Error(outcome.error || '提示词增强未返回结果');
      }
      return {
        rawText: redactSecrets(outcome.replyText, [config.bridgeToken]),
        model: outcome.modelUsed || config.workerLabel,
        workerLabel: config.workerLabel,
        runtime: config.runtime,
        latencyMs: Date.now() - startedAt,
      };
    }

    default:
      throw new Error(`Unsupported RPC method: ${method}`);
  }
}
