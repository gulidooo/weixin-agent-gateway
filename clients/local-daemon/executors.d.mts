export interface SessionMapping {
  agyConversationId?: string;
  orcaSessionId?: string;
  lastGatewayMessageCount?: number;
  updatedAt?: string;
}

export interface ModelEntry {
  id: string;
  label: string;
}

export class LocalStateStore {
  constructor(filePath: string);
  load(): void;
  save(): void;
  hasProcessed(messageId: string): boolean;
  markProcessed(messageId: string): void;
  getSession(sessionId: string): SessionMapping;
  updateSession(sessionId: string, patch: Partial<SessionMapping>): void;
}

export interface InboundEventLike {
  messageId: string;
  sessionId?: string;
  sessionName?: string;
  model?: string;
  text?: string;
  hasAttachment?: boolean;
  attachments?: unknown[];
  createdAt?: string;
}

export function parseAgyModelsOutput(stdout: string): ModelEntry[];

export function probeAgyReadiness(
  config: { agyBin: string; workdir: string },
  runner?: typeof spawnCommand,
): Promise<{ ready: boolean; reason: string; models: ModelEntry[] }>;

export function formatCrossDeviceContext(ctxData: unknown, currentMessageId: string): string;

export function maybeFetchCrossDeviceContext(
  gatewayUrl: string,
  token: string,
  sessionId: string,
  currentMessageId: string,
  sessionState: SessionMapping,
  fetcher?: typeof fetch,
): Promise<{ contextBlock: string; gatewayCount: number }>;

export function buildAgentPrompt(
  event: InboundEventLike,
  workerLabel: string,
  crossDeviceContext?: string,
): string;

export function parseAgyJsonOutput(stdout: string): {
  ok: boolean;
  conversationId: string;
  response: string;
  error: string;
  finishedReason: string;
};

export function splitWeChatText(text: string, maxLen?: number): string[];

export function callGatewayMcpTool(
  gatewayUrl: string,
  token: string,
  name: string,
  args?: Record<string, unknown>,
  fetcher?: typeof fetch,
): Promise<unknown>;

export function isMessageStillPending(
  gatewayUrl: string,
  token: string,
  messageId: string,
  fetcher?: typeof fetch,
): Promise<boolean>;

export function sendFallbackWeChatReply(
  gatewayUrl: string,
  token: string,
  messageId: string,
  text: string,
  fetcher?: typeof fetch,
): Promise<number>;

export interface SpawnResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  cancelled?: boolean;
}

export function spawnCommand(
  bin: string,
  args: string[],
  opts?: { cwd?: string; timeoutMs?: number; env?: NodeJS.ProcessEnv; signal?: AbortSignal },
): Promise<SpawnResult>;

export function runAgyTurn(
  event: InboundEventLike,
  sessionState: SessionMapping,
  config: {
    workerLabel: string;
    agyBin: string;
    agyMode: string;
    agyModel: string;
    agySkipPermissions: boolean;
    workdir: string;
    timeoutMs: number;
  },
  runner?: typeof spawnCommand,
  opts?: { crossDeviceContext?: string; signal?: AbortSignal },
): Promise<{
  ok: boolean;
  timedOut: boolean;
  cancelled: boolean;
  conversationId: string;
  responseText: string;
  error: string;
}>;

export function runOrcaTurn(
  event: InboundEventLike,
  sessionState: SessionMapping,
  config: {
    workerLabel: string;
    orcaBin: string;
    orcaAgent: string;
    orcaWorktree: string;
    orcaModel: string;
    workdir: string;
    timeoutMs: number;
  },
  runner?: typeof spawnCommand,
  opts?: { crossDeviceContext?: string; signal?: AbortSignal },
): Promise<{
  ok: boolean;
  timedOut: boolean;
  cancelled: boolean;
  orcaSessionId: string;
  responseText: string;
  error: string;
}>;
