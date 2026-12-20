export type AIProvider = 'gemini' | 'ollama' | 'openai_compatible';
export type ThinkingLevel = 'minimal' | 'low' | 'medium' | 'high';

export interface AgentConfig {
  provider: AIProvider;
  model: string;
  thinkingLevel: ThinkingLevel;
  maxCrawlDepth: number;
  maxPagesPerRun: number;
  requestTimeoutMs: number;
  respectRobotsTxt: boolean;
  userAgent: string;
  ollamaBaseUrl: string;
  compatibleBaseUrl: string;
  updatedAt: string;
}

export interface ConfirmationPoint {
  id: string;
  title: string;
  narrativeScenario: string;
  verificationCriteria: string[];
  fallbackPaths: string[];
  expectedDataFields: string[];
}

export interface ConfirmationDocument {
  id: string;
  createdAt: string;
  sourceTaskSummary: string;
  rawUserTask: string;
  targetUrls: string[];
  scopeBoundary: string;
  points: ConfirmationPoint[];
  markdownPath: string;
  jsonPath: string;
}

export interface WebSource {
  url: string;
  title?: string;
}

export interface ToolTraceEntry {
  id: string;
  name: string;
  input?: string;
  output?: string;
  status: 'running' | 'ok' | 'error';
}

export interface SessionMessage {
  id: string;
  sender: 'user' | 'agent1' | 'agent2';
  channel: 'user_agent1' | 'agent1_agent2';
  text: string;
  thoughts?: string[];
  tools?: ToolTraceEntry[];
  sources?: WebSource[];
  isFollowUp?: boolean;
  createdAt: string;
}

export interface Agent2CrawlAction {
  url: string;
  status: number;
  title: string;
  bytes: number;
  linksFound: number;
  snapshotPath: string;
}

export interface Agent2State {
  status: 'idle' | 'running' | 'completed' | 'failed';
  followUpStatus?: 'idle' | 'running' | 'done' | 'failed';
  step: string;
  progress: number;
  startedAt?: string;
  finishedAt?: string;
  confirmationFile: string | null;
  targetUrls: string[];
  crawledPages: Agent2CrawlAction[];
  searchSources?: WebSource[];
  reportPath: string | null;
  latestReport: string;
  error?: string;
}

export interface SessionRecord {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messages: SessionMessage[];
  agentChannel: SessionMessage[];
  confirmationFile: string | null;
  agent2: Agent2State;
}

export interface ExecutorInputPayload {
  mode: 'ISOLATED_EXECUTOR_AGENT_2';
  confirmationFile: string;
  confirmationContent: string;
  seedUrls: string[];
  workstationFilesAvailable: string[];
  agent1Notes?: string[];
  isolationNotice: string;
}

export interface AgentRunRecord {
  id: string;
  createdAt: string;
  status: 'planned' | 'running' | 'completed' | 'failed';
  confirmationId: string;
  confirmationFile: string;
  originalUserTask: string;
  executorPayload: ExecutorInputPayload;
  isolationCheck: {
    isolated: boolean;
    hasRawUserPromptField: boolean;
  };
  crawlActions: Agent2CrawlAction[];
  searchSources?: WebSource[];
  executorOutput: string;
  reportPath: string;
  modelUsed: string;
  providerUsed: string;
  error?: string;
}

export interface WorkstationEntry {
  path: string;
  name: string;
  directory: string;
  size: number;
  updatedAt: string;
  type: 'file' | 'directory';
}

export interface CrawlSnapshot {
  id: string;
  url: string;
  fetchedAt: string;
  statusCode: number;
  contentType: string;
  title: string;
  description: string;
  language: string;
  headings: Array<{ level: number; text: string }>;
  links: Array<{ url: string; text: string; internal: boolean }>;
  tables: Array<{ headers: string[]; rows: string[][] }>;
  structuredData: string[];
  metaTags: Record<string, string>;
  textContent: string;
  wordCount: number;
  snapshotPath: string;
}

export interface AuthorizedDevice {
  id: string;
  label: string;
  createdAt: string;
  lastSeenAt: string;
  approved: boolean;
  userAgentSummary: string;
  ipMasked: string;
  current?: boolean;
}

export interface AuthStatus {
  setupRequired: boolean;
  envPasswordActive: boolean;
  authenticated: boolean;
  deviceApproved: boolean;
  deviceId: string | null;
  deviceLabel: string | null;
  pendingDeviceRequest: boolean;
}

export interface BlueprintFile {
  id: string;
  language: 'python' | 'rust' | 'toml' | 'txt' | 'markdown' | 'bash';
  runtime: 'python_backend' | 'rust_core' | 'cli';
  filename: string;
  relativePath: string;
  description: string;
  content: string;
}

export interface TerminalEntry {
  id: string;
  kind: 'banner' | 'command' | 'output' | 'error' | 'divider' | 'agent';
  text: string;
  thoughts?: string[];
  tools?: ToolTraceEntry[];
  sources?: WebSource[];
  sender?: 'agent1' | 'agent2';
  streaming?: boolean;
  timestamp: string;
}

export type StreamEvent =
  | { type: 'thought_delta'; delta: string }
  | { type: 'thought'; text: string }
  | { type: 'tool_start'; tool: ToolTraceEntry }
  | { type: 'tool_end'; tool: ToolTraceEntry }
  | { type: 'text_delta'; delta: string }
  | { type: 'sources'; sources: WebSource[] }
  | { type: 'status'; text: string }
  | {
      type: 'done';
      session: SessionRecord;
      spawnedAgent2: boolean;
      message: SessionMessage;
    }
  | { type: 'error'; error: string };

export type ActiveTab =
  | 'session'
  | 'confirmations'
  | 'workstation'
  | 'crawler'
  | 'terminal'
  | 'settings'
  | 'blueprints';
