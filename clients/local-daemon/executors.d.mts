export interface SessionMapping {
  agyConversationId?: string;
  orcaSessionId?: string;
  updatedAt?: string;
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

export function buildAgentPrompt(event: InboundEventLike, workerLabel: string): string;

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
}

export function spawnCommand(
  bin: string,
  args: string[],
  opts?: { cwd?: string; timeoutMs?: number; env?: NodeJS.ProcessEnv },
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
): Promise<{
  ok: boolean;
  timedOut: boolean;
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
): Promise<{
  ok: boolean;
  timedOut: boolean;
  orcaSessionId: string;
  responseText: string;
  error: string;
}>;
