import type {
  AgentConfig,
  AgentRunRecord,
  AuthStatus,
  AuthorizedDevice,
  BlueprintFile,
  ConfirmationDocument,
  CrawlSnapshot,
  SessionRecord,
  StreamEvent,
  WorkstationEntry,
} from '../shared/types';

// Session token lives strictly in JS memory — never persisted in localStorage/sessionStorage.
let memoryToken: string | null = null;

export function setSessionToken(token: string | null): void {
  memoryToken = token;
}

async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (memoryToken) {
    headers.set('Authorization', `Bearer ${memoryToken}`);
  }
  const res = await fetch(path, { ...init, headers });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data?.error || `HTTP ${res.status}`);
  }
  return data;
}

export const api = {
  authStatus: () => apiFetch<AuthStatus>('/api/auth/status'),
  setupAdmin: (password: string, deviceLabel: string) =>
    apiFetch<{ token: string; device: AuthorizedDevice }>('/api/auth/setup', {
      method: 'POST',
      body: JSON.stringify({ password, deviceLabel }),
    }),
  login: (password: string, deviceLabel: string) =>
    apiFetch<{ token: string; device: AuthorizedDevice }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ password, deviceLabel }),
    }),
  logout: () => apiFetch<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),

  getStatus: () =>
    apiFetch<{
      banner: string;
      config: AgentConfig;
      geminiConfigured: boolean;
      counts: {
        files: number;
        confirmations: number;
        crawls: number;
        runs: number;
        sessions: number;
        approvedDevices: number;
      };
    }>('/api/status'),

  getConfig: () => apiFetch<{ config: AgentConfig }>('/api/config'),
  saveConfig: (partial: Partial<AgentConfig>) =>
    apiFetch<{ config: AgentConfig }>('/api/config', {
      method: 'PUT',
      body: JSON.stringify(partial),
    }),

  listSessions: () => apiFetch<{ sessions: SessionRecord[] }>('/api/sessions'),
  createSession: (title = 'New Session') =>
    apiFetch<{ session: SessionRecord }>('/api/sessions', {
      method: 'POST',
      body: JSON.stringify({ title }),
    }),
  getSession: (id: string) =>
    apiFetch<{ session: SessionRecord }>(`/api/sessions/${encodeURIComponent(id)}`),
  deleteSession: (id: string) =>
    apiFetch<{ ok: boolean }>(`/api/sessions/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  sendSessionMessage: (id: string, text: string) =>
    apiFetch<{ session: SessionRecord; spawnedAgent2: boolean }>(
      `/api/sessions/${encodeURIComponent(id)}/message`,
      {
        method: 'POST',
        body: JSON.stringify({ text }),
      }
    ),
  streamSessionMessage: async (
    id: string,
    text: string,
    onEvent: (event: StreamEvent) => void,
    signal?: AbortSignal
  ): Promise<void> => {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
    };
    if (memoryToken) {
      headers.Authorization = `Bearer ${memoryToken}`;
    }
    const res = await fetch(`/api/sessions/${encodeURIComponent(id)}/message/stream`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ text }),
      signal,
    });
    if (!res.ok || !res.body) {
      const errData = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(errData.error || `HTTP ${res.status}`);
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const parts = buffer.split('\n\n');
      buffer = parts.pop() || '';
      for (const part of parts) {
        const lines = part.split('\n');
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed.startsWith('data:')) continue;
          const payload = trimmed.slice(5).trim();
          if (!payload) continue;
          try {
            const evt = JSON.parse(payload) as StreamEvent;
            onEvent(evt);
          } catch {
            // Skip malformed SSE frame
          }
        }
      }
    }
  },
  startAgent2: (id: string, confirmationFile?: string, seedUrls?: string[]) =>
    apiFetch<{ session: SessionRecord }>(
      `/api/sessions/${encodeURIComponent(id)}/agent2/start`,
      {
        method: 'POST',
        body: JSON.stringify({ confirmationFile, seedUrls }),
      }
    ),
  messageAgent2Channel: (id: string, text: string) =>
    apiFetch<{ session: SessionRecord }>(
      `/api/sessions/${encodeURIComponent(id)}/agent2/message`,
      {
        method: 'POST',
        body: JSON.stringify({ text }),
      }
    ),

  listDevices: () => apiFetch<{ devices: AuthorizedDevice[] }>('/api/devices'),
  requestDevice: (label: string) =>
    apiFetch<{ device: AuthorizedDevice }>('/api/devices/request', {
      method: 'POST',
      body: JSON.stringify({ label }),
    }),
  approveDevice: (id: string) =>
    apiFetch<{ device: AuthorizedDevice }>(`/api/devices/${encodeURIComponent(id)}/approve`, {
      method: 'POST',
    }),
  revokeDevice: (id: string) =>
    apiFetch<{ device: AuthorizedDevice }>(`/api/devices/${encodeURIComponent(id)}/revoke`, {
      method: 'POST',
    }),

  listWorkstation: (dir = '') =>
    apiFetch<{ entries: WorkstationEntry[] }>(
      `/api/workstation${dir ? `?dir=${encodeURIComponent(dir)}` : ''}`
    ),
  readFile: (filePath: string) =>
    apiFetch<{ path: string; content: string }>(
      `/api/workstation/file?path=${encodeURIComponent(filePath)}`
    ),
  writeFile: (filePath: string, content: string) =>
    apiFetch<{ ok: boolean; path: string }>('/api/workstation/file', {
      method: 'PUT',
      body: JSON.stringify({ path: filePath, content }),
    }),
  deleteFile: (filePath: string) =>
    apiFetch<{ ok: boolean; path: string }>(
      `/api/workstation/file?path=${encodeURIComponent(filePath)}`,
      { method: 'DELETE' }
    ),

  listConfirmations: () =>
    apiFetch<{ confirmations: ConfirmationDocument[] }>('/api/confirmations'),
  listRuns: () => apiFetch<{ runs: AgentRunRecord[] }>('/api/runs'),
  runPlan: (task: string, seedUrls: string[]) =>
    apiFetch<{ confirmation: ConfirmationDocument }>('/api/agents/plan', {
      method: 'POST',
      body: JSON.stringify({ task, seedUrls }),
    }),
  runExecute: (confirmationFile: string, seedUrls: string[]) =>
    apiFetch<{ run: AgentRunRecord }>('/api/agents/execute', {
      method: 'POST',
      body: JSON.stringify({ confirmationFile, seedUrls }),
    }),

  listCrawls: () => apiFetch<{ crawls: CrawlSnapshot[] }>('/api/crawls'),
  crawlUrl: (url: string) =>
    apiFetch<{ snapshot: CrawlSnapshot }>('/api/crawl', {
      method: 'POST',
      body: JSON.stringify({ url }),
    }),

  listBlueprints: () => apiFetch<{ files: BlueprintFile[] }>('/api/blueprints'),
};
