import type { ConfirmationDocument, ExecutorInputPayload, SessionRecord, WebSource } from '../shared/types';

const PRIVATE_HOST_PATTERNS: RegExp[] = [
  /^localhost$/i,
  /\.local$/i,
  /\.internal$/i,
  /^0\.0\.0\.0$/,
  /^127\./,
  /^10\./,
  /^169\.254\./,
  /^192\.168\./,
  /^172\.(1[6-9]|2\d|3[0-1])\./,
  /^\[?::1\]?$/,
  /^\[?fe80:/i,
  /^\[?fc00:/i,
  /^\[?fd[0-9a-f]{2}:/i,
];

export function normalizeRelativePath(input: string): string {
  if (typeof input !== 'string') {
    throw new Error('Invalid path');
  }
  const trimmed = input.trim();
  if (!trimmed) return '';
  if (trimmed.includes('\0') || trimmed.includes('\\')) {
    throw new Error('Invalid characters in path');
  }
  const withoutLeading = trimmed.replace(/^\/+/, '');
  const segments = withoutLeading.split('/').filter(Boolean);
  for (const seg of segments) {
    if (seg === '.' || seg === '..') {
      throw new Error('Path outside workstation is blocked');
    }
    if (!/^[a-zA-Z0-9._\-\u0600-\u06FF]+$/.test(seg)) {
      throw new Error(`Invalid segment: ${seg}`);
    }
  }
  return segments.join('/');
}

export function validatePublicCrawlUrl(
  rawUrl: string
): { ok: true; url: URL } | { ok: false; reason: string } {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    return { ok: false, reason: 'Invalid URL' };
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { ok: false, reason: 'Malformed URL' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, reason: 'Only http/https allowed' };
  }
  const hostname = parsed.hostname.toLowerCase();
  if (!hostname) {
    return { ok: false, reason: 'Missing hostname' };
  }
  for (const pattern of PRIVATE_HOST_PATTERNS) {
    if (pattern.test(hostname)) {
      return { ok: false, reason: 'Private or local addresses are blocked' };
    }
  }
  if (/^\d+$/.test(hostname) || /^0x[0-9a-f]+$/i.test(hostname)) {
    return { ok: false, reason: 'Numeric host format blocked' };
  }
  return { ok: true, url: parsed };
}

export function formatConfirmationMarkdown(doc: ConfirmationDocument): string {
  const lines: string[] = [
    `# Confirmations — ${doc.id}`,
    '',
    `- Created: ${doc.createdAt}`,
    `- Summary: ${doc.sourceTaskSummary}`,
    `- Scope: ${doc.scopeBoundary}`,
    `- URLs: ${doc.targetUrls.length > 0 ? doc.targetUrls.join(', ') : 'live search & scrape'}`,
    '',
    '---',
    '',
  ];

  doc.points.forEach((point, index) => {
    lines.push(`## ${index + 1}. ${point.title} (${point.id})`);
    lines.push('');
    lines.push(point.narrativeScenario);
    lines.push('');
    lines.push('### التحقق');
    for (const criterion of point.verificationCriteria) {
      lines.push(`- ${criterion}`);
    }
    lines.push('');
    lines.push('### الحقول');
    lines.push(point.expectedDataFields.join(' · ') || '—');
    lines.push('');
    lines.push('### البدائل');
    for (const fallback of point.fallbackPaths) {
      lines.push(`- ${fallback}`);
    }
    lines.push('');
    lines.push('---');
    lines.push('');
  });

  return lines.join('\n');
}

export function buildExecutorPayload(params: {
  confirmationFile: string;
  confirmationContent: string;
  seedUrls: string[];
  workstationFilesAvailable: string[];
  agent1Notes?: string[];
}): ExecutorInputPayload {
  return {
    mode: 'ISOLATED_EXECUTOR_AGENT_2',
    confirmationFile: params.confirmationFile,
    confirmationContent: params.confirmationContent,
    seedUrls: [...params.seedUrls],
    workstationFilesAvailable: [...params.workstationFilesAvailable],
    agent1Notes: params.agent1Notes ? [...params.agent1Notes] : [],
    isolationNotice: 'Isolated from user chat.',
  };
}

export function verifyExecutorIsolation(
  payload: ExecutorInputPayload,
  originalUserTask: string
): { isolated: boolean; hasRawUserPromptField: boolean } {
  const keys = Object.keys(payload as unknown as Record<string, unknown>);
  const forbiddenKeys = ['rawUserTask', 'userPrompt', 'originalPrompt', 'userMessage', 'messages'];
  const hasRawUserPromptField = keys.some((k) => forbiddenKeys.includes(k));
  const trimmedTask = originalUserTask.trim();
  const serialized = JSON.stringify(payload);
  const containsExactPrompt = trimmedTask.length >= 24 && serialized.includes(trimmedTask);

  return {
    isolated: !hasRawUserPromptField && !containsExactPrompt,
    hasRawUserPromptField,
  };
}

/**
 * Formats Agent 2 live state into a concise status summary that Agent 1 reads
 * during user conversation so Agent 1 always knows where Agent 2 is.
 */
export function summarizeAgent2ForAgent1(session: SessionRecord): string {
  const a2 = session.agent2;
  const recentChannel = session.agentChannel.slice(-8).map(
    (m) => `[${m.sender}] ${m.text}`
  );
  return JSON.stringify(
    {
      status: a2.status,
      followUpStatus: a2.followUpStatus || 'idle',
      step: a2.step,
      progress: a2.progress,
      confirmationFile: a2.confirmationFile,
      crawledPagesCount: a2.crawledPages.length,
      crawledUrls: a2.crawledPages.map((p) => `${p.status} ${p.url}`).slice(0, 8),
      searchSourcesCount: (a2.searchSources || []).length,
      searchSourceUrls: (a2.searchSources || []).map((s) => s.url).slice(0, 8),
      reportPath: a2.reportPath,
      reportExcerpt: a2.latestReport ? a2.latestReport.slice(0, 1200) : '',
      error: a2.error || null,
      recentChannelMessages: recentChannel,
    },
    null,
    2
  );
}

/**
 * Extracts public http(s) URLs mentioned inside free-form text.
 */
export function extractPublicUrls(text: string): string[] {
  const matches = text.match(/https?:\/\/[^\s<>)"'،]+/gi) || [];
  const valid: string[] = [];
  const seen = new Set<string>();
  for (const raw of matches) {
    const cleaned = raw.replace(/[.,;!?]+$/, '');
    if (validatePublicCrawlUrl(cleaned).ok && !seen.has(cleaned)) {
      seen.add(cleaned);
      valid.push(cleaned);
    }
  }
  return valid;
}

/**
 * Extracts deduplicated public url_citation annotations from Gemini Interactions steps.
 */
export function extractUrlCitations(steps: unknown): WebSource[] {
  if (!Array.isArray(steps)) return [];
  const result: WebSource[] = [];
  const seen = new Set<string>();
  for (const step of steps) {
    if (!step || typeof step !== 'object') continue;
    const s = step as { type?: string; content?: unknown };
    if (s.type !== 'model_output' || !Array.isArray(s.content)) continue;
    for (const block of s.content) {
      if (!block || typeof block !== 'object') continue;
      const b = block as { type?: string; annotations?: unknown };
      if (b.type !== 'text' || !Array.isArray(b.annotations)) continue;
      for (const ann of b.annotations) {
        if (!ann || typeof ann !== 'object') continue;
        const a = ann as { type?: string; url?: string; title?: string };
        if (a.type === 'url_citation' && typeof a.url === 'string') {
          const checked = validatePublicCrawlUrl(a.url);
          if (checked.ok && !seen.has(checked.url.toString())) {
            seen.add(checked.url.toString());
            result.push({
              url: checked.url.toString(),
              title: typeof a.title === 'string' && a.title.trim() ? a.title.trim() : undefined,
            });
          }
        }
      }
    }
  }
  return result;
}

/**
 * Merges and deduplicates grounded WebSource arrays while filtering non-public URLs.
 */
export function mergeWebSources(...groups: Array<WebSource[] | undefined>): WebSource[] {
  const map = new Map<string, WebSource>();
  for (const group of groups) {
    if (!group) continue;
    for (const src of group) {
      if (!src || typeof src.url !== 'string') continue;
      const checked = validatePublicCrawlUrl(src.url);
      if (!checked.ok) continue;
      const normalized = checked.url.toString();
      const existing = map.get(normalized);
      if (!existing) {
        map.set(normalized, { url: normalized, title: src.title });
      } else if (!existing.title && src.title) {
        map.set(normalized, { url: normalized, title: src.title });
      }
    }
  }
  return Array.from(map.values());
}

export function maskIpAddress(ip: string | undefined): string {
  if (!ip) return 'unknown';
  const cleaned = ip.replace(/^::ffff:/, '').trim();
  if (cleaned.includes(':')) {
    const parts = cleaned.split(':');
    return `${parts.slice(0, 2).join(':')}:*:*`;
  }
  const parts = cleaned.split('.');
  if (parts.length === 4) {
    return `${parts[0]}.${parts[1]}.*.*`;
  }
  return cleaned.slice(0, 6) + '***';
}
