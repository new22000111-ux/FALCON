import crypto from 'node:crypto';
import { GoogleGenAI } from '@google/genai';
import type {
  Agent2CrawlAction,
  AgentConfig,
  AgentRunRecord,
  ConfirmationDocument,
  ConfirmationPoint,
  CrawlSnapshot,
  SessionMessage,
  SessionRecord,
  StreamEvent,
  ToolTraceEntry,
  WebSource,
} from '../shared/types';
import {
  buildExecutorPayload,
  extractPublicUrls,
  extractUrlCitations,
  mergeWebSources,
  summarizeAgent2ForAgent1,
  validatePublicCrawlUrl,
  verifyExecutorIsolation,
} from '../lib/workstation-utils';
import { crawlPublicUrl, searchPublicWeb } from './crawler';
import {
  getSessionRecord,
  listWorkstationFiles,
  readWorkstationFile,
  saveConfirmation,
  saveRunRecord,
  saveSessionRecord,
  writeWorkstationFile,
} from './storage';

const GEMINI_DEFAULT_MODEL = 'gemini-helium';
const activeAgent2Jobs = new Set<string>();

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function resolveEffectiveModel(config: AgentConfig): string {
  const allowed = new Set([
    'gemini-helium',
    'gemini-4-hydrogen',
    'gemini-3.5-flash-lite',
  ]);
  if (config.provider === 'gemini') {
    return allowed.has(config.model) ? config.model : GEMINI_DEFAULT_MODEL;
  }
  return config.model || GEMINI_DEFAULT_MODEL;
}

function resolveThinkingLevel(config: AgentConfig, model: string) {
  return config.thinkingLevel === 'minimal' && model === 'gemini-4-hydrogen'
    ? 'low'
    : config.thinkingLevel;
}

function msgId(prefix: string): string {
  return `${prefix}-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
}

function toCrawlAction(snap: CrawlSnapshot): Agent2CrawlAction {
  return {
    url: snap.url,
    status: snap.statusCode,
    title: snap.title,
    bytes: snap.textContent.length,
    linksFound: snap.links.length,
    snapshotPath: snap.snapshotPath,
  };
}

function formatScrapeToolResult(snap: CrawlSnapshot) {
  return {
    ok: true,
    url: snap.url,
    statusCode: snap.statusCode,
    title: snap.title,
    description: snap.description,
    language: snap.language,
    headings: snap.headings.slice(0, 20),
    tables: snap.tables.slice(0, 3),
    structuredData: snap.structuredData.slice(0, 3),
    links: snap.links.slice(0, 25).map((l) => ({
      url: l.url,
      text: l.text,
      internal: l.internal,
    })),
    textExcerpt: snap.textContent.slice(0, 6000),
    snapshotPath: snap.snapshotPath,
  };
}

function parseJsonSafe(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim();
  const candidates = [trimmed];
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) candidates.push(fenced[1].trim());
  for (const c of candidates) {
    try {
      const parsed = JSON.parse(c);
      if (parsed && typeof parsed === 'object') return parsed as Record<string, unknown>;
    } catch {
      // try next
    }
  }
  return null;
}

function extractThoughtSummaryText(step: unknown): string {
  if (!step || typeof step !== 'object') return '';
  const s = step as { type?: string; summary?: unknown; content?: unknown };
  if (s.type !== 'thought') return '';
  if (Array.isArray(s.summary)) {
    return s.summary
      .filter((c): c is { type: string; text?: string } => Boolean(c && typeof c === 'object' && (c as { type?: string }).type === 'text'))
      .map((c) => c.text || '')
      .join('')
      .trim();
  }
  if (typeof s.summary === 'string') return s.summary.trim();
  if (Array.isArray(s.content)) {
    return s.content
      .filter((c): c is { type: string; text?: string } => Boolean(c && typeof c === 'object' && (c as { type?: string }).type === 'text'))
      .map((c) => c.text || '')
      .join('')
      .trim();
  }
  return '';
}

const SCRAPE_URL_TOOL = {
  type: 'function' as const,
  name: 'scrape_url',
  description:
    'Scrape and extract structured HTML data (title, headings, tables, JSON-LD, links, readable body text) from a verified public http/https URL returned by web search or provided by the user. Saves snapshot into workstation/crawls/. Never invent or guess URLs.',
  parameters: {
    type: 'object',
    properties: {
      url: {
        type: 'string',
        description: 'Exact verified public http/https URL to scrape.',
      },
    },
    required: ['url'],
  },
};

const WEB_SEARCH_TOOL = {
  type: 'function' as const,
  name: 'web_search',
  description:
    'Search the live public web for real URLs, titles, and snippets matching a query. Always use this before calling scrape_url when native search grounding is unavailable. Never guess URLs.',
  parameters: {
    type: 'object',
    properties: {
      query: { type: 'string', description: 'Search query string.' },
      maxResults: { type: 'number', description: 'Max results (1-8).' },
    },
    required: ['query'],
  },
};

async function callModel(params: {
  config: AgentConfig;
  systemInstruction: string;
  input: string;
  jsonSchema?: Record<string, unknown>;
}): Promise<{ text: string; modelUsed: string; providerUsed: string }> {
  if (params.config.provider === 'ollama') {
    const base = params.config.ollamaBaseUrl.replace(/\/+$/, '');
    const valid = validatePublicCrawlUrl(base);
    if (!valid.ok) throw new Error('Ollama base URL is unreachable from this server.');
    const res = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: params.config.model,
        stream: false,
        format: params.jsonSchema ? 'json' : undefined,
        messages: [
          { role: 'system', content: params.systemInstruction },
          { role: 'user', content: params.input },
        ],
      }),
    });
    if (!res.ok) throw new Error(`Ollama error (${res.status})`);
    const data = (await res.json()) as { message?: { content?: string } };
    return {
      text: data.message?.content || '',
      modelUsed: params.config.model,
      providerUsed: 'ollama',
    };
  }

  if (params.config.provider === 'openai_compatible') {
    const base = params.config.compatibleBaseUrl.replace(/\/+$/, '');
    const valid = validatePublicCrawlUrl(base);
    if (!valid.ok) throw new Error('Invalid compatible server URL.');
    const apiKey = process.env.OPENAI_COMPATIBLE_API_KEY || '';
    const res = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify({
        model: params.config.model,
        messages: [
          { role: 'system', content: params.systemInstruction },
          { role: 'user', content: params.input },
        ],
      }),
    });
    if (!res.ok) throw new Error(`Compatible API error (${res.status})`);
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    return {
      text: data.choices?.[0]?.message?.content || '',
      modelUsed: params.config.model,
      providerUsed: 'openai_compatible',
    };
  }

  const ai = getGeminiClient();
  const model = resolveEffectiveModel(params.config);
  const thinkingLevel = resolveThinkingLevel(params.config, model);

  const interaction = await ai.interactions.create({
    model,
    system_instruction: params.systemInstruction,
    input: params.input,
    generation_config: { thinking_level: thinkingLevel },
    ...(params.jsonSchema
      ? {
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: params.jsonSchema,
          },
        }
      : {}),
    store: false,
  });

  return {
    text: interaction.output_text || '',
    modelUsed: model,
    providerUsed: 'gemini',
  };
}

interface AgentToolLoopResult {
  text: string;
  modelUsed: string;
  providerUsed: string;
  sources: WebSource[];
  thoughts: string[];
  tools: ToolTraceEntry[];
  crawlActions: Agent2CrawlAction[];
  snapshots: CrawlSnapshot[];
}

/**
 * Runs an interaction turn using SSE streaming when on Gemini (`stream: true`)
 * so thoughts, tool calls, sources, and response text arrive live.
 * Combines built-in `google_search` and real `scrape_url` in the same loop.
 */
async function runAgentWithSearchAndScrape(params: {
  config: AgentConfig;
  systemInstruction: string;
  input: string;
  extraTools?: Array<{
    type: 'function';
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  }>;
  onExtraToolCall?: (
    name: string,
    args: Record<string, unknown>,
    context: { sources: WebSource[]; snapshots: CrawlSnapshot[] }
  ) => Promise<unknown>;
  onScraped?: (snap: CrawlSnapshot, action: Agent2CrawlAction) => void;
  onScrapeError?: (url: string, error: string) => void;
  onSourcesUpdated?: (sources: WebSource[], round: number) => void;
  onEvent?: (event: StreamEvent) => void;
  maxRounds?: number;
  maxScrapes?: number;
  existingSnapshots?: CrawlSnapshot[];
}): Promise<AgentToolLoopResult> {
  const crawlActions: Agent2CrawlAction[] = (params.existingSnapshots || []).map(toCrawlAction);
  const snapshots: CrawlSnapshot[] = [...(params.existingSnapshots || [])];
  const scrapedMap = new Map<string, CrawlSnapshot>(snapshots.map((s) => [s.url, s]));
  const collectedThoughts: string[] = [];
  const collectedTools: ToolTraceEntry[] = [];
  let allSources: WebSource[] = [];

  if (params.config.provider !== 'gemini') {
    const out = await callModel({
      config: params.config,
      systemInstruction: params.systemInstruction,
      input: params.input,
    });
    if (out.text) params.onEvent?.({ type: 'text_delta', delta: out.text });
    return {
      text: out.text,
      modelUsed: out.modelUsed,
      providerUsed: out.providerUsed,
      sources: [],
      thoughts: [],
      tools: [],
      crawlActions,
      snapshots,
    };
  }

  const ai = getGeminiClient();
  const model = resolveEffectiveModel(params.config);
  const thinkingLevel = resolveThinkingLevel(params.config, model);
  const maxRounds = Math.max(1, Math.min(params.maxRounds ?? 5, 8));
  const maxScrapes = Math.max(1, Math.min(params.maxScrapes ?? params.config.maxPagesPerRun, 8));

  let useNativeGrounding = true;
  const activeTools = () => [
    useNativeGrounding ? { type: 'google_search' as const } : WEB_SEARCH_TOOL,
    SCRAPE_URL_TOOL,
    ...(params.extraTools || []),
  ];

  const history: unknown[] = [
    {
      type: 'user_input',
      content: [{ type: 'text', text: params.input }],
    },
  ];

  let lastText = '';

  const pushUniqueThought = (text: string) => {
    const clean = text.trim();
    if (!clean) return;
    if (!collectedThoughts.includes(clean)) {
      collectedThoughts.push(clean);
      params.onEvent?.({ type: 'thought', text: clean });
    }
  };

  let round = 0;
  while (round < maxRounds) {
    let stream: Awaited<ReturnType<typeof ai.interactions.create>>;
    try {
      stream = await ai.interactions.create({
        model,
        system_instruction: params.systemInstruction,
        input: history as Parameters<typeof ai.interactions.create>[0]['input'],
        tools: activeTools() as Parameters<typeof ai.interactions.create>[0]['tools'],
        generation_config: { thinking_level: thinkingLevel },
        stream: true,
        store: false,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (useNativeGrounding && (msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED'))) {
        // Free-tier API keys often return 429 on built-in google_search grounding.
        // Fall back seamlessly to live public web_search + scrape_url function tools.
        useNativeGrounding = false;
        continue;
      }
      throw err;
    }
    round += 1;

    let completedSteps: unknown[] = [];
    let roundText = '';
    const seenSearchStepIds = new Set<string>();

    for await (const rawEvent of stream as AsyncIterable<Record<string, unknown>>) {
      const eventType = String(rawEvent.event_type || '');

      if (eventType === 'step.delta') {
        const delta = (rawEvent.delta || {}) as Record<string, unknown>;
        const deltaType = String(delta.type || '');
        if (deltaType === 'text' && typeof delta.text === 'string' && delta.text) {
          roundText += delta.text;
          params.onEvent?.({ type: 'text_delta', delta: delta.text });
        } else if (deltaType === 'thought_summary') {
          const content = delta.content as { type?: string; text?: string } | undefined;
          const thoughtChunk =
            typeof delta.text === 'string'
              ? delta.text
              : content?.type === 'text' && typeof content.text === 'string'
                ? content.text
                : '';
          if (thoughtChunk) {
            params.onEvent?.({ type: 'thought_delta', delta: thoughtChunk });
          }
        }
      } else if (eventType === 'step.start') {
        const step = (rawEvent.step || {}) as Record<string, unknown>;
        if (step.type === 'google_search_call') {
          const searchId = String(step.id || `gsearch-${round}-${seenSearchStepIds.size}`);
          if (!seenSearchStepIds.has(searchId)) {
            seenSearchStepIds.add(searchId);
            const trace: ToolTraceEntry = {
              id: searchId,
              name: 'google_search',
              input: typeof step.arguments === 'string' ? step.arguments : JSON.stringify(step.arguments || {}),
              status: 'running',
            };
            collectedTools.push(trace);
            params.onEvent?.({ type: 'tool_start', tool: trace });
          }
        }
      } else if (eventType === 'step.stop') {
        const step = (rawEvent.step || {}) as Record<string, unknown>;
        if (step.type === 'thought') {
          const thoughtText = extractThoughtSummaryText(step);
          if (thoughtText) pushUniqueThought(thoughtText);
        } else if (step.type === 'google_search_result') {
          const lastRunning = [...collectedTools].reverse().find((t) => t.name === 'google_search' && t.status === 'running');
          if (lastRunning) {
            lastRunning.status = 'ok';
            lastRunning.output = 'search results received';
            params.onEvent?.({ type: 'tool_end', tool: { ...lastRunning } });
          }
        }
      } else if (eventType === 'interaction.completed') {
        const interaction = (rawEvent.interaction || {}) as Record<string, unknown>;
        if (Array.isArray(interaction.steps)) {
          completedSteps = interaction.steps;
        }
        if (typeof interaction.output_text === 'string' && interaction.output_text.trim()) {
          roundText = interaction.output_text.trim();
        }
      }
    }

    // Mark any lingering google_search tool as finished
    for (const t of collectedTools) {
      if (t.name === 'google_search' && t.status === 'running') {
        t.status = 'ok';
        params.onEvent?.({ type: 'tool_end', tool: { ...t } });
      }
    }

    // Capture any thought summaries from completedSteps (fallback when deltas were absent)
    for (const step of completedSteps) {
      const thoughtText = extractThoughtSummaryText(step);
      if (thoughtText) pushUniqueThought(thoughtText);
      if (step && typeof step === 'object') {
        const s = step as { type?: string; id?: string; arguments?: unknown };
        if (s.type === 'google_search_call') {
          const sid = String(s.id || '');
          const exists = sid && collectedTools.some((t) => t.id === sid);
          if (!exists) {
            const trace: ToolTraceEntry = {
              id: sid || `gsearch-${round}-${collectedTools.length}`,
              name: 'google_search',
              input: JSON.stringify(s.arguments || {}),
              output: 'completed',
              status: 'ok',
            };
            collectedTools.push(trace);
            params.onEvent?.({ type: 'tool_end', tool: trace });
          }
        }
      }
    }

    if (completedSteps.length > 0) {
      history.push(...completedSteps);
    }

    const roundCitations = extractUrlCitations(completedSteps);
    if (roundCitations.length > 0) {
      allSources = mergeWebSources(allSources, roundCitations);
      params.onSourcesUpdated?.(allSources, round);
      params.onEvent?.({ type: 'sources', sources: allSources });
    }

    if (roundText.trim()) {
      lastText = roundText.trim();
    }

    const functionCalls = completedSteps.filter(
      (step): step is { type: 'function_call'; id: string; name: string; arguments?: Record<string, unknown> } =>
        Boolean(step && typeof step === 'object' && (step as { type?: string }).type === 'function_call')
    );

    if (functionCalls.length === 0) {
      return {
        text: lastText,
        modelUsed: model,
        providerUsed: 'gemini',
        sources: allSources,
        thoughts: collectedThoughts,
        tools: collectedTools,
        crawlActions,
        snapshots,
      };
    }

    const resultSteps: Array<{
      type: 'function_result';
      call_id: string;
      name: string;
      result: string;
    }> = [];

    for (const call of functionCalls) {
      const args =
        call.arguments && typeof call.arguments === 'object'
          ? call.arguments
          : {};

      const trace: ToolTraceEntry = {
        id: call.id || msgId('tool'),
        name: call.name,
        input: JSON.stringify(args).slice(0, 300),
        status: 'running',
      };
      collectedTools.push(trace);
      params.onEvent?.({ type: 'tool_start', tool: { ...trace } });

      let output: unknown;
      if (call.name === 'web_search') {
        const query = typeof args.query === 'string' ? args.query.trim() : '';
        const limit = typeof args.maxResults === 'number' ? args.maxResults : 6;
        try {
          const found = await searchPublicWeb(query, params.config, limit);
          if (found.length > 0) {
            allSources = mergeWebSources(
              allSources,
              found.map((f) => ({ url: f.url, title: f.title }))
            );
            params.onSourcesUpdated?.(allSources, round);
            params.onEvent?.({ type: 'sources', sources: allSources });
          }
          output = { ok: true, count: found.length, results: found };
          trace.status = 'ok';
          trace.output = `${found.length} live result(s)`;
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'search failed';
          output = { ok: false, error: msg, results: [] };
          trace.status = 'error';
          trace.output = msg;
        }
      } else if (call.name === 'scrape_url') {
        const rawUrl = typeof args.url === 'string' ? args.url.trim() : '';
        const checked = validatePublicCrawlUrl(rawUrl);
        if (!checked.ok) {
          output = { ok: false, url: rawUrl, error: checked.reason };
          trace.status = 'error';
          trace.output = checked.reason;
          params.onScrapeError?.(rawUrl, checked.reason);
        } else {
          const normalized = checked.url.toString();
          const cached = scrapedMap.get(normalized);
          if (cached) {
            output = formatScrapeToolResult(cached);
            trace.status = 'ok';
            trace.output = `cached ${cached.statusCode} ${cached.title}`;
          } else if (snapshots.length >= maxScrapes) {
            const msg = `Scrape limit reached (${maxScrapes})`;
            output = { ok: false, url: normalized, error: msg };
            trace.status = 'error';
            trace.output = msg;
          } else {
            try {
              const snap = await crawlPublicUrl(normalized, params.config);
              scrapedMap.set(snap.url, snap);
              snapshots.push(snap);
              const action = toCrawlAction(snap);
              crawlActions.push(action);
              allSources = mergeWebSources(allSources, [{ url: snap.url, title: snap.title }]);
              params.onEvent?.({ type: 'sources', sources: allSources });
              params.onScraped?.(snap, action);
              output = formatScrapeToolResult(snap);
              trace.status = 'ok';
              trace.output = `${snap.statusCode} · ${snap.title} (${snap.links.length} links)`;
            } catch (err) {
              const msg = err instanceof Error ? err.message : 'scrape failed';
              crawlActions.push({
                url: normalized,
                status: 0,
                title: msg,
                bytes: 0,
                linksFound: 0,
                snapshotPath: '',
              });
              params.onScrapeError?.(normalized, msg);
              output = { ok: false, url: normalized, error: msg };
              trace.status = 'error';
              trace.output = msg;
            }
          }
        }
      } else if (params.onExtraToolCall) {
        try {
          output = await params.onExtraToolCall(call.name, args, {
            sources: allSources,
            snapshots,
          });
          const okFlag = (output as { ok?: boolean } | null)?.ok !== false;
          trace.status = okFlag ? 'ok' : 'error';
          trace.output = JSON.stringify(output).slice(0, 300);
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'tool execution failed';
          output = { ok: false, error: msg };
          trace.status = 'error';
          trace.output = msg;
        }
      } else {
        output = { ok: false, error: `Unknown tool: ${call.name}` };
        trace.status = 'error';
        trace.output = `Unknown tool: ${call.name}`;
      }

      params.onEvent?.({ type: 'tool_end', tool: { ...trace } });

      resultSteps.push({
        type: 'function_result',
        call_id: call.id,
        name: call.name,
        result: JSON.stringify(output),
      });
    }

    history.push(...resultSteps);
  }

  if (!lastText) {
    const finalInteraction = await ai.interactions.create({
      model,
      system_instruction: params.systemInstruction,
      input: [
        ...history,
        {
          type: 'user_input',
          content: [{ type: 'text', text: 'قدّم الخلاصة النهائية الآن بناءً على نتائج البحث والصفحات المسحوبة فقط.' }],
        },
      ] as Parameters<typeof ai.interactions.create>[0]['input'],
      ...(useNativeGrounding
        ? { tools: [{ type: 'google_search' }] as Parameters<typeof ai.interactions.create>[0]['tools'] }
        : {}),
      generation_config: { thinking_level: thinkingLevel },
      store: false,
    });
    const extraCitations = extractUrlCitations(finalInteraction.steps ?? []);
    allSources = mergeWebSources(allSources, extraCitations);
    lastText = (finalInteraction.output_text || '').trim();
    if (lastText) params.onEvent?.({ type: 'text_delta', delta: lastText });
  }

  return {
    text: lastText,
    modelUsed: model,
    providerUsed: 'gemini',
    sources: allSources,
    thoughts: collectedThoughts,
    tools: collectedTools,
    crawlActions,
    snapshots,
  };
}

/**
 * Posts a coordination note onto the session's isolated Agent1 <-> Agent2 channel.
 */
export function postAgentChannelMessage(
  sessionId: string,
  sender: 'agent1' | 'agent2',
  text: string
): SessionRecord | null {
  const session = getSessionRecord(sessionId);
  if (!session) return null;
  const message: SessionMessage = {
    id: msgId(sender),
    sender,
    channel: 'agent1_agent2',
    text: text.trim().slice(0, 2000),
    createdAt: new Date().toISOString(),
  };
  session.agentChannel.push(message);
  if (session.agentChannel.length > 60) {
    session.agentChannel = session.agentChannel.slice(-60);
  }
  saveSessionRecord(session);
  return session;
}

/**
 * Generates an expanded Confirmations document and persists it in workstation/confirmations/.
 * NEVER guesses or invents URLs.
 */
export async function runAgent1Confirmations(params: {
  rawUserTask: string;
  seedUrls: string[];
  config: AgentConfig;
  groundedContext?: string;
}): Promise<ConfirmationDocument> {
  let verifiedSources: WebSource[] = params.seedUrls
    .filter((u) => validatePublicCrawlUrl(u).ok)
    .map((u) => ({ url: u }));
  let researchNotes = params.groundedContext || '';

  if (!researchNotes && params.config.provider === 'gemini') {
    const research = await runAgentWithSearchAndScrape({
      config: params.config,
      systemInstruction: [
        'أنت Agent 1 داخل falcon Agent.',
        'لديك أداة البحث الحي في الإنترنت (google_search) وأداة سحب الصفحات (scrape_url).',
        'ابحث عن الموضوع واسحب الصفحات الفعلية اللازمة قبل صياغة نقاط التأكيد.',
        'ممنوع تماماً تخمين أو اقتراح روابط من ذاكرتك.',
      ].join('\n'),
      input: JSON.stringify({
        context: params.rawUserTask,
        explicitUrls: verifiedSources.map((s) => s.url),
      }),
      maxRounds: 3,
      maxScrapes: Math.min(params.config.maxPagesPerRun, 3),
    });
    researchNotes = research.text;
    verifiedSources = mergeWebSources(verifiedSources, research.sources);
  }

  const schema = {
    type: 'object',
    properties: {
      sourceTaskSummary: { type: 'string' },
      scopeBoundary: { type: 'string' },
      points: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            title: { type: 'string' },
            narrativeScenario: { type: 'string' },
            verificationCriteria: { type: 'array', items: { type: 'string' } },
            fallbackPaths: { type: 'array', items: { type: 'string' } },
            expectedDataFields: { type: 'array', items: { type: 'string' } },
          },
          required: [
            'id',
            'title',
            'narrativeScenario',
            'verificationCriteria',
            'fallbackPaths',
            'expectedDataFields',
          ],
        },
      },
    },
    required: ['sourceTaskSummary', 'scopeBoundary', 'points'],
  };

  const systemInstruction = [
    'أنت Agent 1 داخل falcon Agent.',
    'حوّل السياق والمعلومات الفعلية إلى ملف Confirmations باللغة العربية الواضحة.',
    'كل نقطة يجب أن تكون سيناريو تفصيلياً طويلاً يغطي الاحتمالات ومعايير التحقق والمسارات البديلة، دون نسخ كلام المستخدم حرفياً.',
    'أنتج من 3 إلى 4 نقاط متعمقة.',
    'لا تخترع أو تخمّن أي روابط.',
  ].join('\n');

  const { text } = await callModel({
    config: params.config,
    systemInstruction,
    input: JSON.stringify({
      context: params.rawUserTask,
      verified_sources: verifiedSources,
      live_research_notes: researchNotes,
      maxPages: params.config.maxPagesPerRun,
      maxDepth: params.config.maxCrawlDepth,
    }),
    jsonSchema: schema,
  });

  const parsed = (parseJsonSafe(text) || {}) as {
    sourceTaskSummary?: string;
    scopeBoundary?: string;
    points?: ConfirmationPoint[];
  };

  const id = `cfm-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(2).toString('hex')}`;
  const doc: ConfirmationDocument = {
    id,
    createdAt: new Date().toISOString(),
    sourceTaskSummary: parsed.sourceTaskSummary || params.rawUserTask.slice(0, 120),
    rawUserTask: params.rawUserTask,
    targetUrls: verifiedSources.map((s) => s.url).slice(0, 8),
    scopeBoundary: parsed.scopeBoundary || 'Live web search & scraping scope.',
    points: (parsed.points || []).map((pt, i) => ({
      id: pt.id || `C${i + 1}`,
      title: pt.title,
      narrativeScenario: pt.narrativeScenario,
      verificationCriteria: pt.verificationCriteria || [],
      fallbackPaths: pt.fallbackPaths || [],
      expectedDataFields: pt.expectedDataFields || [],
    })),
    markdownPath: `confirmations/${id}.md`,
    jsonPath: `confirmations/${id}.json`,
  };

  saveConfirmation(doc);
  return doc;
}

/**
 * Multi-turn Agent 1 session chat with live SSE streaming support.
 */
export async function handleAgent1SessionTurn(params: {
  sessionId: string;
  userText: string;
  config: AgentConfig;
  onEvent?: (event: StreamEvent) => void;
}): Promise<{
  session: SessionRecord;
  spawnedAgent2: boolean;
  message: SessionMessage;
}> {
  const session = getSessionRecord(params.sessionId);
  if (!session) throw new Error('Session not found');

  const userMsg: SessionMessage = {
    id: msgId('usr'),
    sender: 'user',
    channel: 'user_agent1',
    text: params.userText.trim(),
    createdAt: new Date().toISOString(),
  };
  session.messages.push(userMsg);

  if (session.messages.length === 1 && session.title === 'New Session') {
    session.title = params.userText.trim().slice(0, 42);
  }
  saveSessionRecord(session);

  const detectedUrls = extractPublicUrls(params.userText);
  const agent2Summary = summarizeAgent2ForAgent1(session);
  const historySlice = session.messages.slice(-16).map((m) => ({
    sender: m.sender,
    text: m.text,
  }));

  let createdConfirmationPath: string | null = null;
  let createdConfirmationUrls: string[] = [];
  let spawnedAgent2 = false;
  const pendingStart: { value: { confirmationFile: string; seedUrls: string[] } | null } = {
    value: null,
  };
  const pendingChannelNotes: string[] = [];

  const agent1Tools = [
    {
      type: 'function' as const,
      name: 'create_confirmations',
      description:
        'Generate and save an expanded Confirmations document in workstation/confirmations/ for Agent 2. Provide a clean synthesized brief (NOT verbatim user chat). Do not invent URLs.',
      parameters: {
        type: 'object',
        properties: {
          brief: {
            type: 'string',
            description: 'Clean high-level synthesis describing what Agent 2 should research, verify, and extract.',
          },
          verifiedUrls: {
            type: 'array',
            items: { type: 'string' },
            description: 'Optional URLs strictly copied from user message or actual search/scrape results.',
          },
        },
        required: ['brief'],
      },
    },
    {
      type: 'function' as const,
      name: 'send_note_to_agent2',
      description:
        'Send a concise structured coordination note to Agent 2 on the isolated agent1_agent2 channel (no raw user messages).',
      parameters: {
        type: 'object',
        properties: {
          note: { type: 'string', description: 'Structured operational note for Agent 2.' },
        },
        required: ['note'],
      },
    },
    {
      type: 'function' as const,
      name: 'start_agent2',
      description:
        'Launch Agent 2 asynchronously in the background so it can search the internet and scrape pages while this chat continues. Agent 1 will automatically review and summarize when Agent 2 finishes.',
      parameters: {
        type: 'object',
        properties: {
          confirmationFile: {
            type: 'string',
            description: 'Path to the Confirmations markdown file (defaults to session confirmationFile).',
          },
        },
      },
    },
  ];

  const systemInstruction = [
    'أنت Agent 1 داخل falcon Agent في جلسة محادثة مستمرة بذاكرة كاملة.',
    'لديك مباشرة قدرتا البحث الحي في الإنترنت (google_search) وسحب الصفحات الفعلية (scrape_url) في نفس الوقت.',
    'ممنوع تماماً تخمين أو اقتراح روابط من ذاكرتك؛ ابحث فعلياً بأداة google_search واسحب الصفحة بأداة scrape_url.',
    'يمكنك الرد مباشرة، أو إنشاء ملف Confirmations وتشغيل Agent 2 في الخلفية للمهام الأوسع (وستعود تلقائياً للتحقق وتلخيص تقريره عند انتهائه).',
    'إذا سألك المستخدم أين وصل Agent 2، أجب بدقة اعتماداً على live_agent2_state.',
    'عند إرسال ملاحظة لـ Agent 2 أو إنشاء brief، لا تنسخ رسالة المستخدم حرفياً.',
    'كن مباشراً ومختصراً وواضحاً بالعربية.',
  ].join('\n');

  const modelInput = JSON.stringify({
    session_id: session.id,
    conversation_memory: historySlice,
    detected_urls_in_latest_message: detectedUrls,
    current_confirmation_file: session.confirmationFile,
    live_agent2_state: JSON.parse(agent2Summary),
  });

  const result = await runAgentWithSearchAndScrape({
    config: params.config,
    systemInstruction,
    input: modelInput,
    extraTools: agent1Tools,
    onEvent: params.onEvent,
    maxRounds: 5,
    maxScrapes: Math.min(params.config.maxPagesPerRun, 5),
    onExtraToolCall: async (name, args, ctx) => {
      const allowedUrlSet = new Set([
        ...detectedUrls,
        ...ctx.sources.map((s) => s.url),
        ...ctx.snapshots.map((s) => s.url),
      ]);

      if (name === 'create_confirmations') {
        const brief = typeof args.brief === 'string' ? args.brief.trim() : '';
        if (!brief) return { ok: false, error: 'brief is required' };
        const rawProvided = Array.isArray(args.verifiedUrls)
          ? args.verifiedUrls.filter((u): u is string => typeof u === 'string')
          : [];
        const verifiedUrls = Array.from(
          new Set(
            [...detectedUrls, ...rawProvided.filter((u) => allowedUrlSet.has(u))]
              .filter((u) => validatePublicCrawlUrl(u).ok)
          )
        );
        const groundedSummary = ctx.snapshots
          .map((s) => `[${s.url}] ${s.title}: ${s.textContent.slice(0, 600)}`)
          .join('\n');
        const doc = await runAgent1Confirmations({
          rawUserTask: brief,
          seedUrls: verifiedUrls,
          config: params.config,
          groundedContext:
            groundedSummary ||
            ctx.sources.map((s) => `${s.title || ''} ${s.url}`).join('\n') ||
            'Use live google_search and scrape_url during Agent 2 execution.',
        });
        createdConfirmationPath = doc.markdownPath;
        createdConfirmationUrls = doc.targetUrls;
        pendingChannelNotes.push(
          `Confirmations updated: ${doc.markdownPath} (${doc.points.length} scenarios)`
        );
        return {
          ok: true,
          confirmationFile: doc.markdownPath,
          pointsCount: doc.points.length,
          verifiedUrls: doc.targetUrls,
        };
      }

      if (name === 'send_note_to_agent2') {
        const note = typeof args.note === 'string' ? args.note.trim() : '';
        if (!note) return { ok: false, error: 'note is required' };
        pendingChannelNotes.push(note.slice(0, 1200));
        return { ok: true, queued: true };
      }

      if (name === 'start_agent2') {
        const file =
          (typeof args.confirmationFile === 'string' && args.confirmationFile.trim()) ||
          createdConfirmationPath ||
          session.confirmationFile ||
          '';
        if (!file) {
          return { ok: false, error: 'No confirmationFile available. Call create_confirmations first.' };
        }
        const verifiedSeeds = Array.from(
          new Set([...detectedUrls, ...createdConfirmationUrls].filter((u) => validatePublicCrawlUrl(u).ok))
        );
        pendingStart.value = { confirmationFile: file, seedUrls: verifiedSeeds };
        return { ok: true, scheduled: true, confirmationFile: file };
      }

      return { ok: false, error: `Unknown tool: ${name}` };
    },
  });

  const fresh = getSessionRecord(params.sessionId) || session;

  if (createdConfirmationPath) {
    fresh.confirmationFile = createdConfirmationPath;
    fresh.agent2.confirmationFile = createdConfirmationPath;
    fresh.agent2.targetUrls = createdConfirmationUrls;
  }

  for (const note of pendingChannelNotes) {
    fresh.agentChannel.push({
      id: msgId('a1'),
      sender: 'agent1',
      channel: 'agent1_agent2',
      text: note,
      createdAt: new Date().toISOString(),
    });
  }

  const agent1Msg: SessionMessage = {
    id: msgId('a1'),
    sender: 'agent1',
    channel: 'user_agent1',
    text: result.text || 'تم.',
    thoughts: result.thoughts.length > 0 ? result.thoughts : undefined,
    tools: result.tools.length > 0 ? result.tools : undefined,
    sources: result.sources.length > 0 ? result.sources : undefined,
    createdAt: new Date().toISOString(),
  };
  fresh.messages.push(agent1Msg);
  saveSessionRecord(fresh);

  if (pendingStart.value && !activeAgent2Jobs.has(fresh.id)) {
    startAgent2InBackground({
      sessionId: fresh.id,
      confirmationFile: pendingStart.value.confirmationFile,
      seedUrls: pendingStart.value.seedUrls,
      config: params.config,
    });
    spawnedAgent2 = true;
    params.onEvent?.({ type: 'status', text: 'agent2 started in background' });
  }

  const finalSession = getSessionRecord(fresh.id) || fresh;
  params.onEvent?.({
    type: 'done',
    session: finalSession,
    spawnedAgent2,
    message: agent1Msg,
  });

  return {
    session: finalSession,
    spawnedAgent2,
    message: agent1Msg,
  };
}

/**
 * Automatically wakes Agent 1 after Agent 2 finishes (completed or failed)
 * so Agent 1 audits the report against Confirmations, verifies sources,
 * summarizes the outcome clearly, and messages the user automatically.
 */
async function triggerAgent1FollowUpAfterAgent2(params: {
  sessionId: string;
  config: AgentConfig;
}): Promise<void> {
  const session = getSessionRecord(params.sessionId);
  if (!session) return;

  session.agent2.followUpStatus = 'running';
  session.agentChannel.push({
    id: msgId('a1'),
    sender: 'agent1',
    channel: 'agent1_agent2',
    text: 'reviewing agent2 output and verifying against confirmations',
    createdAt: new Date().toISOString(),
  });
  saveSessionRecord(session);

  try {
    let confirmationsText = '';
    if (session.agent2.confirmationFile) {
      try {
        confirmationsText = readWorkstationFile(session.agent2.confirmationFile);
      } catch {
        confirmationsText = '';
      }
    }

    const systemInstruction = [
      'أنت Agent 1 داخل falcon Agent. لقد أنهى Agent 2 عمله الآن في الخلفية.',
      'مهمتك التلقائية الآن: راجع تقرير Agent 2 وقارنه بملف Confirmations وبالمحادثة السابقة مع المستخدم.',
      'تحقق مما إذا كانت جميع النقاط مغطاة بدقة ومسنودة بروابط فعلية.',
      'إذا كان هناك نقص أو فشل، وضّحه بصراحة.',
      'قدّم للمستخدم تقريراً موجزاً ومباشراً وواضحاً بالعربية يلخص أهم النتائج والخطوة التالية إن لزم.',
      'لا تخترع أي روابط، واستخدم google_search أو scrape_url فقط إذا احتجت التحقق من نقطة ناقصة.',
    ].join('\n');

    const input = JSON.stringify({
      session_id: session.id,
      conversation_memory: session.messages.slice(-10).map((m) => ({
        sender: m.sender,
        text: m.text,
      })),
      confirmation_file: session.agent2.confirmationFile,
      confirmations_content: confirmationsText.slice(0, 6000),
      agent2_status: session.agent2.status,
      agent2_error: session.agent2.error || null,
      agent2_report_path: session.agent2.reportPath,
      agent2_report: session.agent2.latestReport.slice(0, 8000),
      agent2_scraped_pages: session.agent2.crawledPages,
      agent2_search_sources: session.agent2.searchSources || [],
    });

    const result = await runAgentWithSearchAndScrape({
      config: params.config,
      systemInstruction,
      input,
      maxRounds: 3,
      maxScrapes: 2,
    });

    const mergedSources = mergeWebSources(
      session.agent2.searchSources,
      result.sources
    );

    const fresh = getSessionRecord(params.sessionId) || session;
    const followUpMsg: SessionMessage = {
      id: msgId('a1'),
      sender: 'agent1',
      channel: 'user_agent1',
      text: result.text || 'تم التحقق من تقرير Agent 2.',
      thoughts: result.thoughts.length > 0 ? result.thoughts : undefined,
      tools: result.tools.length > 0 ? result.tools : undefined,
      sources: mergedSources.length > 0 ? mergedSources : undefined,
      isFollowUp: true,
      createdAt: new Date().toISOString(),
    };
    fresh.messages.push(followUpMsg);
    fresh.agent2.followUpStatus = 'done';
    fresh.agentChannel.push({
      id: msgId('a1'),
      sender: 'agent1',
      channel: 'agent1_agent2',
      text: `verified and delivered summary to user (${fresh.agent2.reportPath || fresh.agent2.status})`,
      createdAt: new Date().toISOString(),
    });
    saveSessionRecord(fresh);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'follow-up failed';
    const fresh = getSessionRecord(params.sessionId);
    if (fresh) {
      fresh.agent2.followUpStatus = 'failed';
      fresh.agentChannel.push({
        id: msgId('a1'),
        sender: 'agent1',
        channel: 'agent1_agent2',
        text: `follow-up error: ${msg}`,
        createdAt: new Date().toISOString(),
      });
      saveSessionRecord(fresh);
    }
  }
}

/**
 * Starts Agent 2 asynchronously in the background for a session.
 * Agent 2 is strictly isolated from raw user chat messages, has BOTH live
 * web search and real scraping, and automatically triggers Agent 1 follow-up on completion.
 */
export function startAgent2InBackground(params: {
  sessionId: string;
  confirmationFile: string;
  seedUrls: string[];
  config: AgentConfig;
}): SessionRecord {
  const session = getSessionRecord(params.sessionId);
  if (!session) throw new Error('Session not found');
  if (activeAgent2Jobs.has(params.sessionId)) {
    return session;
  }

  activeAgent2Jobs.add(params.sessionId);
  session.confirmationFile = params.confirmationFile;
  session.agent2 = {
    status: 'running',
    followUpStatus: 'idle',
    step: 'initializing',
    progress: 10,
    startedAt: new Date().toISOString(),
    finishedAt: undefined,
    confirmationFile: params.confirmationFile,
    targetUrls: params.seedUrls,
    crawledPages: [],
    searchSources: [],
    reportPath: null,
    latestReport: '',
    error: undefined,
  };
  session.agentChannel.push({
    id: msgId('a2'),
    sender: 'agent2',
    channel: 'agent1_agent2',
    text: `started reading ${params.confirmationFile}`,
    createdAt: new Date().toISOString(),
  });
  saveSessionRecord(session);

  void (async () => {
    try {
      const confirmationContent = readWorkstationFile(params.confirmationFile);
      const validSeeds = params.seedUrls
        .filter((u) => validatePublicCrawlUrl(u).ok)
        .slice(0, params.config.maxPagesPerRun);

      const initialSnapshots: CrawlSnapshot[] = [];
      const initialActions: Agent2CrawlAction[] = [];

      if (validSeeds.length > 0) {
        let current = getSessionRecord(params.sessionId);
        if (current) {
          current.agent2.step = 'scraping';
          current.agent2.progress = 20;
          saveSessionRecord(current);
        }

        for (const seedUrl of validSeeds) {
          try {
            const snap = await crawlPublicUrl(seedUrl, params.config);
            initialSnapshots.push(snap);
            initialActions.push(toCrawlAction(snap));

            current = getSessionRecord(params.sessionId);
            if (current) {
              current.agent2.crawledPages = [...initialActions];
              current.agent2.progress = Math.min(45, 20 + initialActions.length * 8);
              current.agentChannel.push({
                id: msgId('a2'),
                sender: 'agent2',
                channel: 'agent1_agent2',
                text: `scraped ${snap.statusCode} ${snap.url} (${snap.links.length} links)`,
                createdAt: new Date().toISOString(),
              });
              saveSessionRecord(current);
            }
          } catch (err) {
            const msg = err instanceof Error ? err.message : 'scrape failed';
            initialActions.push({
              url: seedUrl,
              status: 0,
              title: msg,
              bytes: 0,
              linksFound: 0,
              snapshotPath: '',
            });
            current = getSessionRecord(params.sessionId);
            if (current) {
              current.agent2.crawledPages = [...initialActions];
              current.agentChannel.push({
                id: msgId('a2'),
                sender: 'agent2',
                channel: 'agent1_agent2',
                text: `scrape error on ${seedUrl}: ${msg}`,
                createdAt: new Date().toISOString(),
              });
              saveSessionRecord(current);
            }
          }
        }
      }

      let current = getSessionRecord(params.sessionId);
      const agent1Notes = (current?.agentChannel || [])
        .filter((m) => m.sender === 'agent1')
        .slice(-10)
        .map((m) => m.text);

      if (current) {
        current.agent2.step = 'searching_and_scraping';
        current.agent2.progress = 50;
        current.agentChannel.push({
          id: msgId('a2'),
          sender: 'agent2',
          channel: 'agent1_agent2',
          text: `live search + scrape active (${agent1Notes.length} notes from agent1)`,
          createdAt: new Date().toISOString(),
        });
        saveSessionRecord(current);
      }

      const availableFiles = listWorkstationFiles()
        .filter((f) => f.type === 'file')
        .map((f) => f.path);

      const executorPayload = buildExecutorPayload({
        confirmationFile: params.confirmationFile,
        confirmationContent,
        seedUrls: validSeeds,
        workstationFilesAvailable: availableFiles,
        agent1Notes,
      });

      const systemInstruction = [
        'أنت Agent 2 المنفّذ المعزول داخل falcon Agent.',
        'مصدرك الوحيد هو ملف Confirmations وملاحظات agent1_notes وما تجمعه بنفسك عبر أدوات البحث والسكرابينغ.',
        'لا تفترض أي رسالة مستخدم.',
        'لديك قدرتان معاً: البحث الحي في الإنترنت (google_search) وسحب الصفحات الفعلية (scrape_url).',
        'استخدم google_search للعثور على المصادر الحية ثم استدعِ scrape_url لقراءة الصفحات واستخراج البيانات المنظمة منها.',
        'ممنوع تماماً تخمين أي روابط من ذاكرتك.',
        'اكتب تقريراً واضحاً ومنظماً باللغة العربية يسند كل معلومة إلى رابط فعلي.',
      ].join('\n');

      const runResult = await runAgentWithSearchAndScrape({
        config: params.config,
        systemInstruction,
        input: JSON.stringify({
          executor_context: executorPayload,
          pre_scraped_snapshots: initialSnapshots.map((s) => ({
            url: s.url,
            statusCode: s.statusCode,
            title: s.title,
            description: s.description,
            headings: s.headings.slice(0, 20),
            tables: s.tables.slice(0, 3),
            structuredData: s.structuredData.slice(0, 3),
            textExcerpt: s.textContent.slice(0, 4500),
          })),
        }),
        existingSnapshots: initialSnapshots,
        maxRounds: 6,
        maxScrapes: Math.max(1, Math.min(params.config.maxPagesPerRun, 6)),
        onSourcesUpdated: (sources, round) => {
          const live = getSessionRecord(params.sessionId);
          if (!live) return;
          live.agent2.searchSources = sources;
          live.agent2.progress = Math.min(82, 50 + round * 7);
          live.agentChannel.push({
            id: msgId('a2'),
            sender: 'agent2',
            channel: 'agent1_agent2',
            text: `search round ${round}: ${sources.length} grounded source(s)`,
            createdAt: new Date().toISOString(),
          });
          saveSessionRecord(live);
        },
        onScraped: (snap, action) => {
          const live = getSessionRecord(params.sessionId);
          if (!live) return;
          live.agent2.crawledPages = [...live.agent2.crawledPages, action];
          live.agent2.progress = Math.min(88, live.agent2.progress + 8);
          live.agentChannel.push({
            id: msgId('a2'),
            sender: 'agent2',
            channel: 'agent1_agent2',
            text: `scraped ${snap.statusCode} ${snap.url} (${snap.links.length} links)`,
            createdAt: new Date().toISOString(),
          });
          saveSessionRecord(live);
        },
        onScrapeError: (url, error) => {
          const live = getSessionRecord(params.sessionId);
          if (!live) return;
          live.agentChannel.push({
            id: msgId('a2'),
            sender: 'agent2',
            channel: 'agent1_agent2',
            text: `scrape error on ${url}: ${error}`,
            createdAt: new Date().toISOString(),
          });
          saveSessionRecord(live);
        },
      });

      const mergedSources = mergeWebSources(
        runResult.sources,
        runResult.snapshots.map((s) => ({ url: s.url, title: s.title }))
      );
      const sourcesFooter =
        mergedSources.length > 0
          ? `\n\n## المصادر الفعلية\n${mergedSources.map((s) => `- ${s.title ? `${s.title}: ` : ''}${s.url}`).join('\n')}`
          : '';

      const runId = `run-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(2).toString('hex')}`;
      const reportPath = `reports/${runId}.md`;
      writeWorkstationFile(
        reportPath,
        `# Report ${runId}\n\n- Confirmation: ${params.confirmationFile}\n- Model: ${runResult.providerUsed}/${runResult.modelUsed}\n- Scraped pages: ${runResult.crawlActions.length}\n- Search sources: ${mergedSources.length}\n\n---\n\n${runResult.text}${sourcesFooter}`
      );

      const isolationCheck = verifyExecutorIsolation(executorPayload, '');
      const runRecord: AgentRunRecord = {
        id: runId,
        createdAt: new Date().toISOString(),
        status: 'completed',
        confirmationId: params.confirmationFile.replace(/^confirmations\//, '').replace(/\.(md|json)$/, ''),
        confirmationFile: params.confirmationFile,
        originalUserTask: '(isolated session run)',
        executorPayload,
        isolationCheck,
        crawlActions: runResult.crawlActions,
        searchSources: mergedSources,
        executorOutput: runResult.text,
        reportPath,
        modelUsed: runResult.modelUsed,
        providerUsed: runResult.providerUsed,
      };
      saveRunRecord(runRecord);

      current = getSessionRecord(params.sessionId);
      if (current) {
        current.agent2.status = 'completed';
        current.agent2.step = 'done';
        current.agent2.progress = 100;
        current.agent2.finishedAt = new Date().toISOString();
        current.agent2.reportPath = reportPath;
        current.agent2.latestReport = runResult.text;
        current.agent2.crawledPages = runResult.crawlActions;
        current.agent2.searchSources = mergedSources;
        current.agentChannel.push({
          id: msgId('a2'),
          sender: 'agent2',
          channel: 'agent1_agent2',
          text: `done. report saved to ${reportPath} (${mergedSources.length} sources, ${runResult.crawlActions.length} scraped)`,
          createdAt: new Date().toISOString(),
        });
        saveSessionRecord(current);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Agent 2 execution failed';
      const current = getSessionRecord(params.sessionId);
      if (current) {
        current.agent2.status = 'failed';
        current.agent2.step = 'error';
        current.agent2.error = msg;
        current.agent2.finishedAt = new Date().toISOString();
        current.agentChannel.push({
          id: msgId('a2'),
          sender: 'agent2',
          channel: 'agent1_agent2',
          text: `failed: ${msg}`,
          createdAt: new Date().toISOString(),
        });
        saveSessionRecord(current);
      }
    } finally {
      activeAgent2Jobs.delete(params.sessionId);
      // Automatically wake Agent 1 to verify, summarize, and reply to the user
      await triggerAgent1FollowUpAfterAgent2({
        sessionId: params.sessionId,
        config: params.config,
      });
    }
  })();

  return getSessionRecord(params.sessionId) || session;
}

/**
 * Synchronous isolated execution for direct Confirmation file runs.
 */
export async function runAgent2IsolatedExecutor(params: {
  confirmationFile: string;
  seedUrls: string[];
  config: AgentConfig;
}): Promise<AgentRunRecord> {
  const confirmationContent = readWorkstationFile(params.confirmationFile);
  const availableFiles = listWorkstationFiles()
    .filter((f) => f.type === 'file')
    .map((f) => f.path);
  const validSeeds = params.seedUrls
    .filter((u) => validatePublicCrawlUrl(u).ok)
    .slice(0, params.config.maxPagesPerRun);

  const executorPayload = buildExecutorPayload({
    confirmationFile: params.confirmationFile,
    confirmationContent,
    seedUrls: validSeeds,
    workstationFilesAvailable: availableFiles,
  });

  const initialSnapshots: CrawlSnapshot[] = [];
  for (const u of validSeeds) {
    try {
      const snap = await crawlPublicUrl(u, params.config);
      initialSnapshots.push(snap);
    } catch {
      // Agent 2 can still search and scrape alternatives
    }
  }

  const runResult = await runAgentWithSearchAndScrape({
    config: params.config,
    systemInstruction: [
      'أنت Agent 2 المنفّذ المعزول.',
      'لديك قدرتا البحث الحي في الإنترنت (google_search) وسحب الصفحات الفعلية (scrape_url).',
      'اعتمد فقط على ملف Confirmations ونتائج البحث والصفحات المسحوبة فعلياً.',
      'ممنوع تماماً تخمين أي روابط.',
    ].join('\n'),
    input: JSON.stringify({
      executor_context: executorPayload,
      pre_scraped_snapshots: initialSnapshots.map((s) => ({
        url: s.url,
        statusCode: s.statusCode,
        title: s.title,
        headings: s.headings.slice(0, 20),
        textExcerpt: s.textContent.slice(0, 4500),
      })),
    }),
    existingSnapshots: initialSnapshots,
    maxRounds: 6,
    maxScrapes: Math.max(1, Math.min(params.config.maxPagesPerRun, 6)),
  });

  const mergedSources = mergeWebSources(
    runResult.sources,
    runResult.snapshots.map((s) => ({ url: s.url, title: s.title }))
  );

  const runId = `run-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(2).toString('hex')}`;
  const reportPath = `reports/${runId}.md`;
  writeWorkstationFile(reportPath, runResult.text);

  const record: AgentRunRecord = {
    id: runId,
    createdAt: new Date().toISOString(),
    status: 'completed',
    confirmationId: params.confirmationFile.replace(/^confirmations\//, '').replace(/\.(md|json)$/, ''),
    confirmationFile: params.confirmationFile,
    originalUserTask: '(confirmation run)',
    executorPayload,
    isolationCheck: verifyExecutorIsolation(executorPayload, ''),
    crawlActions: runResult.crawlActions,
    searchSources: mergedSources,
    executorOutput: runResult.text,
    reportPath,
    modelUsed: runResult.modelUsed,
    providerUsed: runResult.providerUsed,
  };
  saveRunRecord(record);
  return record;
}
