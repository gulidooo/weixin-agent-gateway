export interface SessionMapping {
  agyConversationId?: string;
  codexThreadId?: string;
  piSessionId?: string;
  orcaSessionId?: string;
  lastGatewayMessageCount?: number;
  updatedAt?: string;
}

export interface ModelEntry {
  id: string;
  label: string;
}

export interface WorkspaceEntry {
  name: string;
  label: string;
  path: string;
}

export class LocalStateStore {
  constructor(filePath: string);
  load(): void;
  save(): void;
  hasProcessed(messageId: string): boolean;
  markProcessed(messageId: string): void;
  getSession(sessionKey: string, fallbackKey?: string): SessionMapping;
  updateSession(sessionKey: string, patch: Partial<SessionMapping>): void;
}

export interface InboundEventLike {
  messageId: string;
  sessionId?: string;
  sessionName?: string;
  sessionMessageCount?: number;
  model?: string;
  effort?: string;
  workspace?: string;
  viewMode?: 'auto' | 'reader' | 'text';
  workerSessions?: Record<string, string>;
  text?: string;
  hasAttachment?: boolean;
  attachments?: unknown[];
  createdAt?: string;
}

export interface DiscoverWorkspacesOptions {
  excludeSpec?: string;
  antigravityDbPath?: string;
  includeAntigravity?: boolean;
  maxEntries?: number;
}

export function discoverAntigravityRecentWorkspaces(dbPath?: string): Array<{ name: string; path: string }>;

export function discoverLocalWorkspaces(
  defaultWorkdir: string,
  extraSpec?: string,
  options?: DiscoverWorkspacesOptions,
): WorkspaceEntry[];

export function resolveWorkspaceDir(
  workspaceName: string | undefined,
  catalog: WorkspaceEntry[],
  defaultWorkdir: string,
): { name: string; path: string; found: boolean };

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
  eventSessionMessageCount?: number,
): Promise<{ contextBlock: string; gatewayCount: number; fetched: boolean }>;

export function isAutoSessionName(name: string | undefined): boolean;

export function extractAndStripTitle(text: string): { text: string; title: string };

export interface LocalAttachmentFile {
  index: number;
  messageId: string;
  kind: 'image' | 'file';
  isImage: boolean;
  name: string;
  mimeType: string;
  size: number;
  path: string;
}

export function buildAgentPrompt(
  event: InboundEventLike,
  workerLabel: string,
  crossDeviceContext?: string,
  workspaceName?: string,
  localAttachments?: LocalAttachmentFile[],
): string;

export function redactSecrets(text: string, secrets?: string[]): string;

export function formatForWeChat(text: string): string;

export function analyzeReplyPresentation(
  markdown: string,
  viewMode?: string,
  readerThresholdChars?: number,
): {
  mode: 'auto' | 'reader' | 'text';
  plainText: string;
  plainLen: number;
  hasTable: boolean;
  hasCodeBlock: boolean;
  shouldUseReader: boolean;
};

export function buildWeChatSummary(markdown: string, maxChars?: number, maxLines?: number): string;

export function shortModelTag(modelId: string): string;

export function appendSourceFooter(
  text: string,
  opts: { workerLabel: string; model?: string; effort?: string; workspace?: string; enabled?: boolean },
): string;

export function describeAgyStep(stepUpdate: unknown): { label: string; state: string; isTool: boolean } | null;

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
  secrets?: string[],
): Promise<number>;

export function sendWeChatImage(
  gatewayUrl: string,
  token: string,
  messageId: string,
  imageBase64: string,
  fetcher?: typeof fetch,
): Promise<unknown>;

export function sendWeChatFile(
  gatewayUrl: string,
  token: string,
  messageId: string,
  fileName: string,
  fileBase64: string,
  fetcher?: typeof fetch,
): Promise<unknown>;

export function downloadInboundAttachments(
  gatewayUrl: string,
  token: string,
  event: InboundEventLike,
  opts?: { inboxRoot?: string; fetcher?: typeof fetch },
): Promise<{ inboxDir: string; files: LocalAttachmentFile[] }>;

export function extractAndStripMediaDirectives(
  text: string,
  allowedRoots?: string[],
): {
  text: string;
  images: Array<{ path: string; size: number }>;
  files: Array<{ path: string; size: number }>;
  rejected: Array<{ path: string; reason: string }>;
};

export function createGatewayReaderDoc(
  gatewayUrl: string,
  token: string,
  payload: {
    title?: string;
    markdown: string;
    meta?: { sessionId?: string; sessionName?: string; workerLabel?: string; model?: string; workspace?: string };
    ttlSeconds?: number;
  },
  fetcher?: typeof fetch,
): Promise<{ token: string; url: string; expiresAt: number }>;

export interface SpawnResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  timeoutReason?: '' | 'idle' | 'max_duration';
  cancelled?: boolean;
}

export function spawnCommand(
  bin: string,
  args: string[],
  opts?: {
    cwd?: string;
    timeoutMs?: number;
    idleTimeoutMs?: number;
    env?: NodeJS.ProcessEnv;
    signal?: AbortSignal;
    onLine?: (line: string) => void;
  },
): Promise<SpawnResult>;

export interface AgyStatusSnapshot {
  currentStep: string;
  stepCount: number;
  completedSteps: string[];
}

export function runAgyTurn(
  event: InboundEventLike,
  sessionState: SessionMapping,
  config: {
    workerLabel: string;
    agyBin: string;
    agyMode: string;
    agyModel: string;
    agySandbox?: boolean;
    agySkipPermissions: boolean;
    workdir: string;
    timeoutMs: number;
    idleTimeoutMs?: number;
    maxDurationMs?: number;
  },
  runner?: typeof spawnCommand,
  opts?: {
    crossDeviceContext?: string;
    signal?: AbortSignal;
    cwd?: string;
    workspaceName?: string;
    localAttachments?: LocalAttachmentFile[];
    inboxDir?: string;
    onStatus?: (snapshot: AgyStatusSnapshot) => void;
  },
): Promise<{
  ok: boolean;
  timedOut: boolean;
  cancelled: boolean;
  conversationId: string;
  responseText: string;
  modelUsed: string;
  workspaceUsed: string;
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
    idleTimeoutMs?: number;
    maxDurationMs?: number;
  },
  runner?: typeof spawnCommand,
  opts?: { crossDeviceContext?: string; signal?: AbortSignal; cwd?: string; workspaceName?: string },
): Promise<{
  ok: boolean;
  timedOut: boolean;
  cancelled: boolean;
  orcaSessionId: string;
  responseText: string;
  modelUsed?: string;
  workspaceUsed?: string;
  error: string;
}>;

export const CODEX_EFFORTS: ModelEntry[];
export const PI_EFFORTS: ModelEntry[];

export function discoverCodexModels(codexHome?: string): { defaultModel: string; defaultEffort: string; models: ModelEntry[] };

export function probeCodexReadiness(
  config: { codexBin?: string; workdir: string },
  runner?: typeof spawnCommand,
): Promise<{ ready: boolean; reason: string; models: ModelEntry[]; efforts: ModelEntry[]; defaultModel: string; defaultEffort: string }>;

export function describeCodexItem(item: unknown): { label: string; isTool: boolean } | null;

export function parseCodexJsonOutput(stdout: string): {
  ok: boolean;
  conversationId: string;
  response: string;
  error: string;
};

export function runCodexTurn(
  event: InboundEventLike,
  sessionState: SessionMapping,
  config: {
    workerLabel: string;
    codexBin?: string;
    codexModel?: string;
    codexEffort?: string;
    codexDefaultModel?: string;
    codexDefaultEffort?: string;
    codexSandbox?: string;
    workdir: string;
    timeoutMs: number;
    idleTimeoutMs?: number;
    maxDurationMs?: number;
  },
  runner?: typeof spawnCommand,
  opts?: {
    crossDeviceContext?: string;
    signal?: AbortSignal;
    cwd?: string;
    workspaceName?: string;
    localAttachments?: LocalAttachmentFile[];
    inboxDir?: string;
    onStatus?: (snapshot: AgyStatusSnapshot) => void;
  },
): Promise<{
  ok: boolean;
  timedOut: boolean;
  cancelled: boolean;
  conversationId: string;
  responseText: string;
  modelUsed: string;
  effortUsed: string;
  workspaceUsed: string;
  error: string;
}>;

export function readPiSettings(piDir?: string): { defaultModel: string; defaultEffort: string };
export function readPiDefaultModel(piDir?: string): string;

export function parsePiModelsOutput(stdout: string, defaultModelId?: string): ModelEntry[];

export function probePiReadiness(
  config: { piBin?: string; piModel?: string; piEffort?: string; workdir: string },
  runner?: typeof spawnCommand,
): Promise<{ ready: boolean; reason: string; models: ModelEntry[]; efforts: ModelEntry[]; defaultModel: string; defaultEffort: string }>;

export function parsePiJsonOutput(stdout: string): {
  ok: boolean;
  conversationId: string;
  response: string;
  error: string;
};

export function describePiEvent(obj: unknown): { label: string; state: string; isTool: boolean } | null;

export function runPiTurn(
  event: InboundEventLike,
  sessionState: SessionMapping,
  config: {
    workerLabel: string;
    piBin?: string;
    piModel?: string;
    piEffort?: string;
    piDefaultModel?: string;
    piDefaultEffort?: string;
    workdir: string;
    timeoutMs: number;
    idleTimeoutMs?: number;
    maxDurationMs?: number;
  },
  runner?: typeof spawnCommand,
  opts?: {
    crossDeviceContext?: string;
    signal?: AbortSignal;
    cwd?: string;
    workspaceName?: string;
    localAttachments?: LocalAttachmentFile[];
    inboxDir?: string;
    onStatus?: (snapshot: AgyStatusSnapshot) => void;
  },
): Promise<{
  ok: boolean;
  timedOut: boolean;
  cancelled: boolean;
  conversationId: string;
  responseText: string;
  modelUsed: string;
  effortUsed: string;
  workspaceUsed: string;
  error: string;
}>;

export interface HarnessAdapter {
  runtime: string;
  sessionField: keyof SessionMapping;
  probesReadiness: boolean;
  capabilities: { supportsModel: boolean; supportsEffort: boolean; supportsWorkspace: boolean };
  configuredModel(cfg: Record<string, unknown>): string;
  configuredEffort(cfg: Record<string, unknown>): string;
  probe(cfg: Record<string, unknown>, runner?: typeof spawnCommand): Promise<{
    ready: boolean;
    reason: string;
    models?: ModelEntry[];
    efforts?: ModelEntry[];
    defaultModel?: string;
    defaultEffort?: string;
  }>;
  runTurn(
    event: InboundEventLike,
    sessionState: SessionMapping,
    cfg: Record<string, unknown>,
    runner?: typeof spawnCommand,
    opts?: {
      crossDeviceContext?: string;
      signal?: AbortSignal;
      cwd?: string;
      workspaceName?: string;
      onStatus?: (snapshot: AgyStatusSnapshot) => void;
    },
  ): Promise<{
    ok: boolean;
    timedOut: boolean;
    cancelled: boolean;
    conversationId: string;
    responseText: string;
    modelUsed?: string;
    effortUsed?: string;
    workspaceUsed?: string;
    error: string;
  }>;
}

export function registerHarnessAdapter(adapter: HarnessAdapter): void;
export function getHarnessAdapter(runtime: string): HarnessAdapter;
