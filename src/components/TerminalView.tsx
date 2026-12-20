import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { api } from '../api/client';
import { FALCON_COMPACT_BANNER } from '../shared/ascii';
import {
  isAgentCommand,
  isEffortCommand,
  isSessionCommand,
  normalizeThinkingLevel,
  parseTerminalCommand,
  TERMINAL_HELP_TEXT,
  TERMINAL_KNOWN_COMMANDS,
  THINKING_LEVELS,
} from '../lib/terminal-parser';
import type {
  AgentConfig,
  AIProvider,
  SessionRecord,
  TerminalEntry,
  ThinkingLevel,
  ToolTraceEntry,
} from '../shared/types';
import { GroupedTrace } from './GroupedTrace';
import { MarkdownContent } from './MarkdownContent';

interface TerminalViewProps {
  config: AgentConfig;
  sessions: SessionRecord[];
  activeSessionId: string | null;
  onSelectSession: (id: string) => void;
  onDataChanged: () => Promise<void>;
}

type SetupWizardState =
  | null
  | {
      step: 'provider' | 'model' | 'thinking' | 'depth' | 'pages';
      draft: Partial<AgentConfig>;
    };

function makeId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function upsertTool(list: ToolTraceEntry[] = [], tool: ToolTraceEntry): ToolTraceEntry[] {
  const idx = list.findIndex((t) => t.id === tool.id);
  if (idx === -1) return [...list, tool];
  const next = [...list];
  next[idx] = tool;
  return next;
}

export function TerminalView({
  config,
  sessions,
  activeSessionId,
  onSelectSession,
  onDataChanged,
}: TerminalViewProps) {
  const [entries, setEntries] = useState<TerminalEntry[]>([
    {
      id: makeId(),
      kind: 'banner',
      text: FALCON_COMPACT_BANNER,
      timestamp: new Date().toISOString(),
    },
  ]);
  const [thoughtLiveMap, setThoughtLiveMap] = useState<Record<string, string>>({});
  const [input, setInput] = useState('');
  const [history, setHistory] = useState<string[]>([]);
  const [historyIndex, setHistoryIndex] = useState<number>(-1);
  const [busy, setBusy] = useState(false);
  const [wizard, setWizard] = useState<SetupWizardState>(null);
  const [agentMenuOpen, setAgentMenuOpen] = useState(false);
  const [effortMenuOpen, setEffortMenuOpen] = useState(false);
  const [activeAgent, setActiveAgent] = useState<'agent1' | 'agent2'>('agent1');
  const [watchingAgent2, setWatchingAgent2] = useState(false);
  const seenFollowUpIds = useRef<Set<string>>(new Set());

  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'auto' });
  }, [entries, thoughtLiveMap]);

  // Poll session while Agent 2 or Agent 1 follow-up runs so follow-up appears live in terminal
  useEffect(() => {
    if (!watchingAgent2 || !activeSessionId) return;
    const timer = window.setInterval(() => {
      api
        .getSession(activeSessionId)
        .then((res) => {
          const s = res.session;
          const followUps = s.messages.filter((m) => m.isFollowUp);
          for (const fu of followUps) {
            if (!seenFollowUpIds.current.has(fu.id)) {
              seenFollowUpIds.current.add(fu.id);
              setEntries((prev) => [
                ...prev,
                {
                  id: makeId(),
                  kind: 'agent',
                  sender: 'agent1',
                  text: fu.text,
                  thoughts: fu.thoughts,
                  tools: fu.tools,
                  sources: fu.sources,
                  timestamp: fu.createdAt,
                },
              ]);
            }
          }
          const busyNow =
            s.agent2.status === 'running' || s.agent2.followUpStatus === 'running';
          if (!busyNow) {
            setWatchingAgent2(false);
            void onDataChanged();
          }
        })
        .catch(() => {
          // ignore transient poll errors
        });
    }, 1500);
    return () => window.clearInterval(timer);
  }, [watchingAgent2, activeSessionId, onDataChanged]);

  function push(kind: TerminalEntry['kind'], text: string) {
    setEntries((prev) => [
      ...prev,
      { id: makeId(), kind, text, timestamp: new Date().toISOString() },
    ]);
  }

  function startSetupWizard() {
    setWizard({ step: 'provider', draft: { ...config } });
    push(
      'output',
      [
        '1) gemini',
        '2) ollama',
        '3) openai_compatible',
        `provider [${config.provider}]:`,
      ].join('\n')
    );
  }

  async function handleWizardInput(raw: string) {
    if (!wizard) return;
    const val = raw.trim();
    push('command', `setup> ${val}`);
    if (val.toLowerCase() === 'cancel' || val.toLowerCase() === 'q') {
      setWizard(null);
      push('output', 'cancelled');
      return;
    }
    if (wizard.step === 'provider') {
      let provider: AIProvider = config.provider;
      if (val === '1' || val === 'gemini') provider = 'gemini';
      else if (val === '2' || val === 'ollama') provider = 'ollama';
      else if (val === '3' || val === 'openai_compatible') provider = 'openai_compatible';
      else if (val !== '') {
        push('error', '1 | 2 | 3 | cancel');
        return;
      }
      setWizard({ step: 'model', draft: { ...wizard.draft, provider } });
      push('output', `model [${config.model}]:`);
      return;
    }
    if (wizard.step === 'model') {
      setWizard({ step: 'thinking', draft: { ...wizard.draft, model: val || config.model } });
      push('output', `thinking (minimal|low|medium|high) [${config.thinkingLevel}]:`);
      return;
    }
    if (wizard.step === 'thinking') {
      const allowed: ThinkingLevel[] = ['minimal', 'low', 'medium', 'high'];
      const chosen = (val || config.thinkingLevel) as ThinkingLevel;
      if (!allowed.includes(chosen)) {
        push('error', 'minimal | low | medium | high');
        return;
      }
      setWizard({ step: 'depth', draft: { ...wizard.draft, thinkingLevel: chosen } });
      push('output', `crawl depth 1-5 [${config.maxCrawlDepth}]:`);
      return;
    }
    if (wizard.step === 'depth') {
      const depth = val ? Number(val) : config.maxCrawlDepth;
      if (!Number.isFinite(depth) || depth < 1 || depth > 5) {
        push('error', '1-5');
        return;
      }
      setWizard({ step: 'pages', draft: { ...wizard.draft, maxCrawlDepth: Math.round(depth) } });
      push('output', `max pages 1-15 [${config.maxPagesPerRun}]:`);
      return;
    }
    if (wizard.step === 'pages') {
      const pages = val ? Number(val) : config.maxPagesPerRun;
      if (!Number.isFinite(pages) || pages < 1 || pages > 15) {
        push('error', '1-15');
        return;
      }
      setWizard(null);
      setBusy(true);
      try {
        const res = await api.saveConfig({ ...wizard.draft, maxPagesPerRun: Math.round(pages) });
        push('output', JSON.stringify(res.config, null, 2));
        await onDataChanged();
      } catch (err) {
        push('error', err instanceof Error ? err.message : 'failed');
      } finally {
        setBusy(false);
      }
    }
  }

  async function ensureActiveSessionId(): Promise<string> {
    if (activeSessionId && sessions.some((s) => s.id === activeSessionId)) {
      return activeSessionId;
    }
    if (sessions[0]) {
      onSelectSession(sessions[0].id);
      return sessions[0].id;
    }
    const created = await api.createSession('CLI Session');
    onSelectSession(created.session.id);
    await onDataChanged();
    return created.session.id;
  }

  async function streamChatToAgent1(messageText: string) {
    const sid = await ensureActiveSessionId();
    const entryId = makeId();
    setEntries((prev) => [
      ...prev,
      {
        id: entryId,
        kind: 'agent',
        sender: 'agent1',
        text: '',
        thoughts: [],
        tools: [],
        sources: [],
        streaming: true,
        timestamp: new Date().toISOString(),
      },
    ]);

    await api.streamSessionMessage(sid, messageText, (evt) => {
      if (evt.type === 'thought_delta') {
        setThoughtLiveMap((prev) => ({
          ...prev,
          [entryId]: (prev[entryId] || '') + evt.delta,
        }));
      } else if (evt.type === 'thought') {
        setThoughtLiveMap((prev) => {
          const next = { ...prev };
          delete next[entryId];
          return next;
        });
        setEntries((prev) =>
          prev.map((e) =>
            e.id === entryId
              ? {
                  ...e,
                  thoughts: e.thoughts?.includes(evt.text)
                    ? e.thoughts
                    : [...(e.thoughts || []), evt.text],
                }
              : e
          )
        );
      } else if (evt.type === 'tool_start' || evt.type === 'tool_end') {
        setEntries((prev) =>
          prev.map((e) =>
            e.id === entryId ? { ...e, tools: upsertTool(e.tools, evt.tool) } : e
          )
        );
      } else if (evt.type === 'text_delta') {
        setEntries((prev) =>
          prev.map((e) =>
            e.id === entryId ? { ...e, text: e.text + evt.delta } : e
          )
        );
      } else if (evt.type === 'sources') {
        setEntries((prev) =>
          prev.map((e) => (e.id === entryId ? { ...e, sources: evt.sources } : e))
        );
      } else if (evt.type === 'status') {
        push('output', evt.text);
      } else if (evt.type === 'done') {
        setThoughtLiveMap((prev) => {
          const next = { ...prev };
          delete next[entryId];
          return next;
        });
        setEntries((prev) =>
          prev.map((e) =>
            e.id === entryId
              ? {
                  ...e,
                  text: evt.message.text,
                  thoughts: evt.message.thoughts,
                  tools: evt.message.tools,
                  sources: evt.message.sources,
                  streaming: false,
                }
              : e
          )
        );
        if (evt.spawnedAgent2 || evt.session.agent2.status === 'running') {
          setWatchingAgent2(true);
        }
        void onDataChanged();
      } else if (evt.type === 'error') {
        push('error', evt.error);
        setEntries((prev) =>
          prev.map((e) => (e.id === entryId ? { ...e, streaming: false } : e))
        );
      }
    });
  }

  async function executeCommand(raw: string) {
    const trimmed = raw.trim();
    if (!trimmed) return;

    if (wizard) {
      await handleWizardInput(trimmed);
      return;
    }

    if (effortMenuOpen) {
      setEffortMenuOpen(false);
      if (trimmed.toLowerCase() === 'q' || trimmed.toLowerCase() === 'cancel') {
        push('output', 'cancelled');
        return;
      }
      const chosen = normalizeThinkingLevel(trimmed);
      if (!chosen) {
        push('error', 'usage: minimal | low | medium | high');
        return;
      }
      setBusy(true);
      try {
        await api.saveConfig({ thinkingLevel: chosen });
        push('output', `effort: ${chosen}`);
        await onDataChanged();
      } catch (err) {
        push('error', err instanceof Error ? err.message : 'failed');
      } finally {
        setBusy(false);
      }
      return;
    }

    if (agentMenuOpen) {
      setAgentMenuOpen(false);
      if (trimmed === '1' || trimmed.toLowerCase() === 'agent1') {
        setActiveAgent('agent1');
        push('output', 'agent1 active');
        return;
      }
      if (trimmed === '2' || trimmed.toLowerCase() === 'agent2') {
        setActiveAgent('agent2');
        push('output', 'agent2 active (/agent 2 start | status | log | msg <note>)');
        return;
      }
    }

    const parsed = parseTerminalCommand(trimmed);
    const promptTag = `falcon[${activeAgent}]>`;
    push('command', `${promptTag} ${parsed.raw}`);
    setHistory((prev) => [parsed.raw, ...prev.slice(0, 40)]);
    setHistoryIndex(-1);

    if (parsed.name === 'clear' || parsed.name === 'cls') {
      setEntries([]);
      return;
    }
    if (parsed.name === 'banner') {
      push('banner', FALCON_COMPACT_BANNER);
      return;
    }
    if (parsed.name === 'help' || parsed.name === '?') {
      push('output', TERMINAL_HELP_TEXT);
      return;
    }
    if (parsed.name === 'config' || parsed.name === 'setup') {
      if (parsed.args[0] === 'show') {
        const res = await api.getConfig();
        push('output', JSON.stringify(res.config, null, 2));
        return;
      }
      startSetupWizard();
      return;
    }

    if (isEffortCommand(parsed.name)) {
      const arg = parsed.args[0];
      if (!arg) {
        setEffortMenuOpen(true);
        push(
          'output',
          [
            `current effort: ${config.thinkingLevel}`,
            ...THINKING_LEVELS.map((lvl, idx) => `${idx + 1}) ${lvl}`),
            'select effort (1-4 or name):',
          ].join('\n')
        );
        return;
      }
      const chosen = normalizeThinkingLevel(arg);
      if (!chosen) {
        push('error', 'usage: /effort [minimal|low|medium|high]');
        return;
      }
      setBusy(true);
      try {
        await api.saveConfig({ thinkingLevel: chosen });
        push('output', `effort: ${chosen}`);
        await onDataChanged();
      } catch (err) {
        push('error', err instanceof Error ? err.message : 'failed');
      } finally {
        setBusy(false);
      }
      return;
    }

    setBusy(true);
    try {
      // /session | /sessions
      if (isSessionCommand(parsed.name)) {
        const sub = (parsed.args[0] || 'list').toLowerCase();
        if (sub === 'new') {
          const title = parsed.args.slice(1).join(' ') || 'New Session';
          const res = await api.createSession(title);
          onSelectSession(res.session.id);
          await onDataChanged();
          push('output', `created ${res.session.id}`);
          return;
        }
        if (sub === 'use' && parsed.args[1]) {
          const target = await api.getSession(parsed.args[1]);
          onSelectSession(target.session.id);
          push('output', `active: ${target.session.id} (${target.session.title})`);
          return;
        }
        const list = await api.listSessions();
        const lines = list.sessions.map(
          (s) =>
            `${s.id === activeSessionId ? '*' : ' '} ${s.id}  ${s.agent2.status.padEnd(9)}  ${s.title}`
        );
        push(
          'output',
          (lines.join('\n') || '(none)') +
            '\n\n/session new [title] | /session use <id>'
        );
        return;
      }

      // /agent
      if (isAgentCommand(parsed.name)) {
        const sub = (parsed.args[0] || '').toLowerCase();
        if (!sub) {
          setAgentMenuOpen(true);
          push('output', '1) agent1\n2) agent2\nselect agent:');
          return;
        }
        if (sub === '1' || sub === 'agent1') {
          setActiveAgent('agent1');
          push('output', 'agent1 active');
          return;
        }
        if (sub === '2' || sub === 'agent2') {
          const sid = await ensureActiveSessionId();
          const action = (parsed.args[1] || 'status').toLowerCase();
          if (action === 'start') {
            const urls = parsed.args.slice(2);
            const res = await api.startAgent2(sid, undefined, urls.length > 0 ? urls : undefined);
            setWatchingAgent2(true);
            push('output', `agent2: ${res.session.agent2.status} (${res.session.agent2.step})`);
            await onDataChanged();
            return;
          }
          if (action === 'log') {
            const res = await api.getSession(sid);
            push(
              'output',
              res.session.agentChannel.map((m) => `${m.sender}: ${m.text}`).join('\n') || '(empty)'
            );
            return;
          }
          if (action === 'msg') {
            const note = parsed.args.slice(2).join(' ');
            if (!note) {
              push('error', 'usage: /agent 2 msg <note>');
              return;
            }
            await api.messageAgent2Channel(sid, note);
            push('output', 'sent to agent1_agent2');
            await onDataChanged();
            return;
          }
          setActiveAgent('agent2');
          const res = await api.getSession(sid);
          const a2 = res.session.agent2;
          push(
            'output',
            [
              `status  : ${a2.status}`,
              `followup: ${a2.followUpStatus || 'idle'}`,
              `step    : ${a2.step}`,
              `progress: ${a2.progress}%`,
              `scraped : ${a2.crawledPages.length}`,
              `sources : ${(a2.searchSources || []).length}`,
              `report  : ${a2.reportPath || '-'}`,
            ].join('\n')
          );
          return;
        }
        push('error', 'usage: /agent [1|2|2 start|2 status|2 log|2 msg <note>]');
        return;
      }

      if (parsed.name === 'ask' || parsed.name === 'chat') {
        if (!parsed.rest) {
          push('error', 'usage: ask <message>');
          return;
        }
        await streamChatToAgent1(parsed.rest);
        return;
      }

      if (parsed.name === 'a2') {
        const sid = await ensureActiveSessionId();
        const sub = parsed.args[0] || 'status';
        if (sub === 'start') {
          const urls = parsed.args.slice(1);
          const res = await api.startAgent2(sid, undefined, urls.length > 0 ? urls : undefined);
          setWatchingAgent2(true);
          push('output', `agent2: ${res.session.agent2.status} (${res.session.agent2.step})`);
          await onDataChanged();
          return;
        }
        if (sub === 'log') {
          const res = await api.getSession(sid);
          push(
            'output',
            res.session.agentChannel.map((m) => `${m.sender}: ${m.text}`).join('\n') || '(empty)'
          );
          return;
        }
        if (sub === 'msg') {
          const note = parsed.args.slice(1).join(' ');
          if (!note) {
            push('error', 'usage: a2 msg <note>');
            return;
          }
          await api.messageAgent2Channel(sid, note);
          push('output', 'sent to agent1_agent2');
          await onDataChanged();
          return;
        }
        const res = await api.getSession(sid);
        const a2 = res.session.agent2;
        push(
          'output',
          [
            `status  : ${a2.status}`,
            `followup: ${a2.followUpStatus || 'idle'}`,
            `step    : ${a2.step}`,
            `progress: ${a2.progress}%`,
            `scraped : ${a2.crawledPages.length}`,
            `sources : ${(a2.searchSources || []).length}`,
            `report  : ${a2.reportPath || '-'}`,
          ].join('\n')
        );
        return;
      }

      if (parsed.name === 'status') {
        const s = await api.getStatus();
        push(
          'output',
          [
            `provider  : ${s.config.provider}`,
            `model     : ${s.config.model}`,
            `sessions  : ${s.counts.sessions}`,
            `files     : ${s.counts.files}`,
            `crawls    : ${s.counts.crawls}`,
            `devices   : ${s.counts.approvedDevices}`,
            `gemini_env: ${s.geminiConfigured ? 'ok' : 'missing'}`,
          ].join('\n')
        );
        return;
      }

      if (parsed.name === 'ls') {
        const res = await api.listWorkstation(parsed.args[0] || '');
        push(
          'output',
          res.entries.map((e) => `${e.type === 'directory' ? 'D' : 'F'}  ${e.path}`).join('\n') ||
            '(empty)'
        );
        return;
      }

      if (parsed.name === 'cat') {
        if (!parsed.args[0]) {
          push('error', 'usage: cat <path>');
          return;
        }
        const res = await api.readFile(parsed.args[0]);
        push('output', res.content);
        return;
      }

      if (parsed.name === 'rm') {
        if (!parsed.args[0]) {
          push('error', 'usage: rm <path>');
          return;
        }
        await api.deleteFile(parsed.args[0]);
        push('output', `deleted ${parsed.args[0]}`);
        await onDataChanged();
        return;
      }

      if (parsed.name === 'crawl') {
        if (!parsed.args[0]) {
          push('error', 'usage: crawl <url>');
          return;
        }
        const res = await api.crawlUrl(parsed.args[0]);
        push('output', `${res.snapshot.statusCode} ${res.snapshot.title}\n${res.snapshot.snapshotPath}`);
        await onDataChanged();
        return;
      }

      if (parsed.name === 'confirm') {
        if (!parsed.rest) {
          push('error', 'usage: confirm <context>');
          return;
        }
        const res = await api.runPlan(parsed.rest, []);
        push('output', `saved ${res.confirmation.markdownPath}`);
        await onDataChanged();
        return;
      }

      if (parsed.name === 'exec') {
        if (!parsed.args[0]) {
          push('error', 'usage: exec <confirmation-file> [url]');
          return;
        }
        const res = await api.runExecute(parsed.args[0], parsed.args.slice(1));
        push('output', `${res.run.reportPath}\n${res.run.executorOutput.slice(0, 1200)}`);
        await onDataChanged();
        return;
      }

      if (parsed.name === 'auth') {
        const sub = parsed.args[0] || 'list';
        if (sub === 'list') {
          const res = await api.listDevices();
          push(
            'output',
            res.devices.map((d) => `${d.id}  ${d.approved ? 'OK' : 'PENDING'}  ${d.label}`).join('\n') ||
              '(none)'
          );
          return;
        }
        if (sub === 'approve' && parsed.args[1]) {
          await api.approveDevice(parsed.args[1]);
          push('output', `approved ${parsed.args[1]}`);
          await onDataChanged();
          return;
        }
        if (sub === 'revoke' && parsed.args[1]) {
          await api.revokeDevice(parsed.args[1]);
          push('output', `revoked ${parsed.args[1]}`);
          await onDataChanged();
          return;
        }
        push('error', 'usage: auth [list|approve <id>|revoke <id>]');
        return;
      }

      // Unknown slash command vs regular chat message
      if (parsed.name.startsWith('/') && !TERMINAL_KNOWN_COMMANDS.has(parsed.name)) {
        push('error', `unknown command: ${parsed.name}`);
        return;
      }

      if (activeAgent === 'agent2') {
        const sid = await ensureActiveSessionId();
        await api.messageAgent2Channel(sid, trimmed);
        push('output', 'sent to agent1_agent2');
        await onDataChanged();
        return;
      }

      // Default: plain message streams live directly to Agent 1!
      await streamChatToAgent1(trimmed);
    } catch (err) {
      push('error', err instanceof Error ? err.message : 'failed');
    } finally {
      setBusy(false);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const current = input;
    setInput('');
    await executeCommand(current);
  }

  function handleKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowUp' && !wizard) {
      e.preventDefault();
      if (history.length === 0) return;
      const next = Math.min(historyIndex + 1, history.length - 1);
      setHistoryIndex(next);
      setInput(history[next]);
    } else if (e.key === 'ArrowDown' && !wizard) {
      e.preventDefault();
      if (historyIndex <= 0) {
        setHistoryIndex(-1);
        setInput('');
      } else {
        const next = historyIndex - 1;
        setHistoryIndex(next);
        setInput(history[next]);
      }
    }
  }

  return (
    <div
      dir="ltr"
      onClick={() => inputRef.current?.focus()}
      className="border border-[#303030] bg-[#000000] text-[#e5e5e5] font-mono text-xs flex flex-col h-[calc(100vh-5.5rem)] min-h-[520px]"
    >
      <div className="px-4 py-2 border-b border-[#202020] bg-[#0a0a0a] flex items-center justify-between text-[11px] text-[#737373]">
        <span>{activeSessionId || 'session'}</span>
        <span className="flex items-center gap-3">
          {watchingAgent2 && (
            <span className="text-[#d4d4d4] inline-flex items-center gap-1.5">
              <span>agent2 running</span>
              <span className="anim-think-dot" aria-hidden="true" />
            </span>
          )}
          <button
            type="button"
            onClick={() => void executeCommand('/effort')}
            className="text-[#a3a3a3] hover:text-white cursor-pointer"
          >
            effort:{config.thinkingLevel}
          </button>
          <span className="text-white">{activeAgent}</span>
          <span>{config.model}</span>
        </span>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
        {entries.map((entry) => {
          if (entry.kind === 'banner') {
            return (
              <pre
                key={entry.id}
                className="text-[10px] sm:text-[11px] leading-[1.05] text-[#f5f5f5] whitespace-pre overflow-x-auto pb-2"
              >
                {entry.text}
              </pre>
            );
          }
          if (entry.kind === 'command') {
            return (
              <div key={entry.id} className="text-white pt-1 whitespace-pre-wrap">
                {entry.text}
              </div>
            );
          }
          if (entry.kind === 'error') {
            return (
              <pre
                key={entry.id}
                className="text-[#d4d4d4] bg-[#141414] border border-[#525252] px-2.5 py-1.5 whitespace-pre-wrap"
              >
                {entry.text}
              </pre>
            );
          }
          if (entry.kind === 'agent') {
            return (
              <div
                key={entry.id}
                className="border border-[#1f1f1f] bg-[#070707] p-3 space-y-2 anim-msg"
              >
                <div className="text-[10px] text-[#737373] flex items-center gap-2">
                  <span className="text-[#d4d4d4]">{entry.sender || 'agent1'}</span>
                  {entry.streaming && (
                    <span className="inline-flex items-center gap-1" aria-hidden="true">
                      <span className="anim-think-dot" />
                      <span className="anim-think-dot" />
                      <span className="anim-think-dot" />
                    </span>
                  )}
                </div>
                <GroupedTrace
                  thoughts={entry.thoughts}
                  thoughtLive={thoughtLiveMap[entry.id] || ''}
                  tools={entry.tools}
                  streaming={entry.streaming}
                  mono
                />
                <div className="text-[#e5e5e5] break-words leading-relaxed">
                  {entry.text ? (
                    <div dir="auto">
                      <MarkdownContent text={entry.text} mono />
                      {entry.streaming && <span className="anim-cursor" aria-hidden="true" />}
                    </div>
                  ) : entry.streaming ? (
                    <span className="inline-flex items-center gap-1 py-0.5" aria-hidden="true">
                      <span className="anim-think-dot" />
                      <span className="anim-think-dot" />
                      <span className="anim-think-dot" />
                    </span>
                  ) : null}
                </div>
                {entry.sources && entry.sources.length > 0 && (
                  <div className="pt-1.5 border-t border-[#191919] flex flex-wrap gap-x-3 gap-y-1 text-[10px]">
                    {entry.sources.map((src, i) => (
                      <a
                        key={`${src.url}-${i}`}
                        href={src.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[#a3a3a3] underline decoration-[#404040] hover:text-white break-all"
                      >
                        {src.title || src.url}
                      </a>
                    ))}
                  </div>
                )}
              </div>
            );
          }
          return (
            <pre
              key={entry.id}
              className="text-[#b3b3b3] whitespace-pre-wrap break-words leading-relaxed"
            >
              {entry.text}
            </pre>
          );
        })}
        <div ref={endRef} />
      </div>

      <form
        onSubmit={handleSubmit}
        className="border-t border-[#202020] bg-[#050505] px-4 py-2.5 flex items-center gap-2"
      >
        <span className="text-white shrink-0 select-none">
          {wizard
            ? 'setup>'
            : effortMenuOpen
            ? 'effort>'
            : agentMenuOpen
            ? 'agent>'
            : `falcon[${activeAgent}]>`}
        </span>
        <input
          ref={inputRef}
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
          disabled={busy}
          autoComplete="off"
          spellCheck={false}
          aria-label="terminal input"
          placeholder={wizard || effortMenuOpen ? '' : '/session  /agent  /effort  help'}
          className="flex-1 bg-transparent text-white placeholder-[#404040] focus:outline-none text-xs font-mono"
        />
        <button
          type="submit"
          disabled={busy}
          className="px-3 py-1 border border-[#404040] text-[#e5e5e5] hover:border-white text-[11px] cursor-pointer"
        >
          run
        </button>
      </form>
    </div>
  );
}
