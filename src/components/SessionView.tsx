import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api } from '../api/client';
import { isAgentCommand, isSessionCommand, parseTerminalCommand } from '../lib/terminal-parser';
import type {
  ConfirmationDocument,
  SessionRecord,
  ToolTraceEntry,
  WebSource,
} from '../shared/types';
import { GroupedTrace } from './GroupedTrace';
import { MarkdownContent } from './MarkdownContent';

interface SessionViewProps {
  sessions: SessionRecord[];
  activeSessionId: string | null;
  confirmations: ConfirmationDocument[];
  onSelectSession: (id: string) => void;
  onRefreshSessions: () => Promise<SessionRecord[]>;
}

interface LiveStreamDraft {
  thoughts: string[];
  thoughtLive: string;
  tools: ToolTraceEntry[];
  text: string;
  sources: WebSource[];
  status: string;
}

type OverlayPanel = null | 'sessions' | 'agent';

function upsertTool(list: ToolTraceEntry[], tool: ToolTraceEntry): ToolTraceEntry[] {
  const idx = list.findIndex((t) => t.id === tool.id);
  if (idx === -1) return [...list, tool];
  const next = [...list];
  next[idx] = tool;
  return next;
}

export function SessionView({
  sessions,
  activeSessionId,
  confirmations,
  onSelectSession,
  onRefreshSessions,
}: SessionViewProps) {
  const [activeSession, setActiveSession] = useState<SessionRecord | null>(null);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [live, setLive] = useState<LiveStreamDraft | null>(null);
  const [overlay, setOverlay] = useState<OverlayPanel>(null);
  const [activeAgent, setActiveAgent] = useState<'agent1' | 'agent2'>('agent1');
  const [agent2Note, setAgent2Note] = useState('');
  const [agent2Tab, setAgent2Tab] = useState<'log' | 'sources' | 'report'>('log');
  const [error, setError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const found = sessions.find((s) => s.id === activeSessionId) || sessions[0] || null;
    setActiveSession(found);
  }, [sessions, activeSessionId]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'auto' });
  }, [activeSession?.messages.length, live?.text, live?.thoughtLive, live?.tools.length]);

  // Poll while Agent 2 is running OR Agent 1 automatic follow-up verification is running
  useEffect(() => {
    if (!activeSession) return;
    const needsPoll =
      activeSession.agent2.status === 'running' ||
      activeSession.agent2.followUpStatus === 'running';
    if (!needsPoll) return;
    const id = activeSession.id;
    const timer = window.setInterval(() => {
      api
        .getSession(id)
        .then((res) => {
          setActiveSession(res.session);
          const stillBusy =
            res.session.agent2.status === 'running' ||
            res.session.agent2.followUpStatus === 'running';
          if (!stillBusy) {
            void onRefreshSessions();
          }
        })
        .catch(() => {
          // Ignore transient poll errors
        });
    }, 1200);
    return () => window.clearInterval(timer);
  }, [
    activeSession?.id,
    activeSession?.agent2.status,
    activeSession?.agent2.followUpStatus,
    onRefreshSessions,
  ]);

  async function ensureSessionId(): Promise<string> {
    if (activeSession?.id) return activeSession.id;
    const created = await api.createSession('New Session');
    onSelectSession(created.session.id);
    setActiveSession(created.session);
    await onRefreshSessions();
    return created.session.id;
  }

  async function handleNewSession() {
    setError(null);
    try {
      const res = await api.createSession('New Session');
      await onRefreshSessions();
      onSelectSession(res.session.id);
      setActiveSession(res.session);
      setOverlay(null);
      setActiveAgent('agent1');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed');
    }
  }

  async function handleDeleteSession(id: string) {
    setError(null);
    try {
      await api.deleteSession(id);
      const list = await onRefreshSessions();
      onSelectSession(list[0]?.id ?? '');
      setActiveSession(list[0] ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed');
    }
  }

  async function handleStartAgent2() {
    setError(null);
    try {
      const sid = await ensureSessionId();
      const file =
        activeSession?.confirmationFile || confirmations[0]?.markdownPath || undefined;
      const res = await api.startAgent2(sid, file);
      setActiveSession(res.session);
      await onRefreshSessions();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No confirmation file');
    }
  }

  async function handleSendAgent2Note(text: string) {
    if (!text.trim()) return;
    setError(null);
    try {
      const sid = await ensureSessionId();
      const res = await api.messageAgent2Channel(sid, text.trim());
      setActiveSession(res.session);
      setAgent2Note('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed');
    }
  }

  async function handleSlashCommand(raw: string): Promise<boolean> {
    const parsed = parseTerminalCommand(raw);
    if (!parsed.name.startsWith('/')) return false;

    if (isSessionCommand(parsed.name)) {
      const sub = (parsed.args[0] || '').toLowerCase();
      if (sub === 'new') {
        const title = parsed.args.slice(1).join(' ') || 'New Session';
        const res = await api.createSession(title);
        await onRefreshSessions();
        onSelectSession(res.session.id);
        setActiveSession(res.session);
        setOverlay(null);
        setActiveAgent('agent1');
        return true;
      }
      if (sub === 'use' && parsed.args[1]) {
        const target = await api.getSession(parsed.args[1]);
        onSelectSession(target.session.id);
        setActiveSession(target.session);
        setOverlay(null);
        return true;
      }
      setOverlay((prev) => (prev === 'sessions' ? null : 'sessions'));
      return true;
    }

    if (isAgentCommand(parsed.name)) {
      const sub = (parsed.args[0] || '').toLowerCase();
      if (sub === '1' || sub === 'agent1') {
        setActiveAgent('agent1');
        setOverlay(null);
        return true;
      }
      if (sub === '2' || sub === 'agent2') {
        const action = (parsed.args[1] || '').toLowerCase();
        setActiveAgent('agent2');
        setOverlay('agent');
        if (action === 'start') {
          await handleStartAgent2();
        } else if (action === 'log') {
          setAgent2Tab('log');
        } else if (action === 'msg' && parsed.args.length > 2) {
          await handleSendAgent2Note(parsed.args.slice(2).join(' '));
        }
        return true;
      }
      setOverlay((prev) => (prev === 'agent' ? null : 'agent'));
      return true;
    }

    return false;
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const text = draft.trim();
    if (!text) return;
    setDraft('');
    setError(null);

    try {
      const handled = await handleSlashCommand(text);
      if (handled) return;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Command failed');
      return;
    }

    if (activeAgent === 'agent2') {
      await handleSendAgent2Note(text);
      return;
    }

    // Regular message -> live SSE streaming turn with Agent 1
    setSending(true);
    setOverlay(null);
    const localUserId = `tmp-u-${Date.now()}`;

    try {
      const sid = await ensureSessionId();
      setActiveSession((prev) =>
        prev
          ? {
              ...prev,
              messages: [
                ...prev.messages,
                {
                  id: localUserId,
                  sender: 'user',
                  channel: 'user_agent1',
                  text,
                  createdAt: new Date().toISOString(),
                },
              ],
            }
          : prev
      );

      setLive({
        thoughts: [],
        thoughtLive: '',
        tools: [],
        text: '',
        sources: [],
        status: '',
      });

      await api.streamSessionMessage(sid, text, (evt) => {
        if (evt.type === 'thought_delta') {
          setLive((prev) =>
            prev ? { ...prev, thoughtLive: prev.thoughtLive + evt.delta } : prev
          );
        } else if (evt.type === 'thought') {
          setLive((prev) =>
            prev
              ? {
                  ...prev,
                  thoughts: prev.thoughts.includes(evt.text)
                    ? prev.thoughts
                    : [...prev.thoughts, evt.text],
                  thoughtLive: '',
                }
              : prev
          );
        } else if (evt.type === 'tool_start' || evt.type === 'tool_end') {
          setLive((prev) =>
            prev ? { ...prev, tools: upsertTool(prev.tools, evt.tool) } : prev
          );
        } else if (evt.type === 'text_delta') {
          setLive((prev) =>
            prev ? { ...prev, text: prev.text + evt.delta } : prev
          );
        } else if (evt.type === 'sources') {
          setLive((prev) => (prev ? { ...prev, sources: evt.sources } : prev));
        } else if (evt.type === 'status') {
          setLive((prev) => (prev ? { ...prev, status: evt.text } : prev));
        } else if (evt.type === 'done') {
          setActiveSession(evt.session);
          setLive(null);
          void onRefreshSessions();
        } else if (evt.type === 'error') {
          setError(evt.error);
          setLive(null);
        }
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed');
      setLive(null);
    } finally {
      setSending(false);
    }
  }

  const a2 = activeSession?.agent2;
  const followUpRunning = a2?.followUpStatus === 'running';

  return (
    <div className="max-w-3xl mx-auto flex flex-col h-[calc(100vh-5.5rem)] min-h-[520px] border border-[#242424] bg-[#050505]">
      {/* Minimal top strip */}
      <div className="px-4 py-2 border-b border-[#202020] bg-[#0a0a0a] flex items-center justify-between gap-3 text-[11px] font-mono text-[#737373]">
        <div dir="ltr" className="truncate">
          {activeSession?.id || 'session'}
        </div>
        <div dir="ltr" className="flex items-center gap-3 shrink-0">
          {(a2?.status === 'running' || followUpRunning) && (
            <span className="text-[#d4d4d4]">
              {followUpRunning ? 'agent1 verifying...' : `agent2 ${a2.progress}%`}
            </span>
          )}
          <button
            type="button"
            onClick={() => setOverlay((v) => (v === 'sessions' ? null : 'sessions'))}
            className="hover:text-white cursor-pointer"
          >
            /sessions
          </button>
          <button
            type="button"
            onClick={() => setOverlay((v) => (v === 'agent' ? null : 'agent'))}
            className="text-white cursor-pointer"
          >
            /{activeAgent}
          </button>
        </div>
      </div>

      {/* Inline /sessions overlay */}
      {overlay === 'sessions' && (
        <div className="border-b border-[#303030] bg-[#0c0c0c] p-3 space-y-2 max-h-64 overflow-y-auto anim-panel">
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#1f1f1f]">
            <span className="text-xs font-mono text-[#a3a3a3]" dir="ltr">
              /sessions ({sessions.length})
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleNewSession()}
                className="px-2.5 py-1 bg-white text-[#0a0a0a] text-[11px] font-medium cursor-pointer"
              >
                جلسة جديدة
              </button>
              <button
                type="button"
                onClick={() => setOverlay(null)}
                className="px-2 py-1 border border-[#303030] text-[11px] text-[#a3a3a3] hover:text-white cursor-pointer"
              >
                ×
              </button>
            </div>
          </div>
          {sessions.length === 0 ? (
            <div className="text-xs text-[#525252]">—</div>
          ) : (
            <div className="divide-y divide-[#1a1a1a]">
              {sessions.map((s) => (
                <div
                  key={s.id}
                  className={`py-2 px-2 flex items-center justify-between gap-2 ${
                    activeSession?.id === s.id ? 'bg-[#1a1a1a] text-white' : 'text-[#a3a3a3]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      onSelectSession(s.id);
                      setActiveSession(s);
                      setOverlay(null);
                    }}
                    className="flex-1 text-right min-w-0 cursor-pointer"
                  >
                    <div className="text-xs truncate">{s.title}</div>
                    <div dir="ltr" className="text-[10px] font-mono text-[#737373] text-right">
                      {s.id} · {s.agent2.status} · {s.messages.length}
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDeleteSession(s.id)}
                    aria-label={`Delete ${s.id}`}
                    className="text-xs text-[#525252] hover:text-white px-1 cursor-pointer"
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Inline /agent selector & Agent 2 inspector */}
      {overlay === 'agent' && (
        <div className="border-b border-[#303030] bg-[#0c0c0c] p-3 space-y-3 max-h-80 overflow-y-auto anim-panel">
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#1f1f1f]">
            <div className="flex items-center gap-2 text-xs font-mono" dir="ltr">
              <button
                type="button"
                onClick={() => {
                  setActiveAgent('agent1');
                  setOverlay(null);
                }}
                className={`px-2.5 py-1 border cursor-pointer ${
                  activeAgent === 'agent1'
                    ? 'bg-white text-[#0a0a0a] border-white'
                    : 'border-[#303030] text-[#a3a3a3] hover:text-white'
                }`}
              >
                agent1
              </button>
              <button
                type="button"
                onClick={() => setActiveAgent('agent2')}
                className={`px-2.5 py-1 border cursor-pointer ${
                  activeAgent === 'agent2'
                    ? 'bg-white text-[#0a0a0a] border-white'
                    : 'border-[#303030] text-[#a3a3a3] hover:text-white'
                }`}
              >
                agent2
              </button>
            </div>
            <button
              type="button"
              onClick={() => setOverlay(null)}
              className="px-2 py-1 border border-[#303030] text-[11px] text-[#a3a3a3] hover:text-white cursor-pointer"
            >
              ×
            </button>
          </div>

          {activeAgent === 'agent2' && (
            <div className="space-y-2.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span dir="ltr" className="font-mono text-[11px] text-[#a3a3a3]">
                  {a2 ? `${a2.status} · ${a2.step} · ${a2.progress}%` : 'idle'}
                </span>
                <button
                  type="button"
                  onClick={() => void handleStartAgent2()}
                  disabled={a2?.status === 'running'}
                  className="px-2.5 py-1 border border-[#404040] text-[11px] text-white hover:border-white disabled:text-[#525252] cursor-pointer"
                >
                  {a2?.status === 'running' ? 'يعمل...' : 'تشغيل Agent 2'}
                </button>
              </div>
              <div className="h-1 w-full bg-[#1a1a1a]">
                <div className="h-full bg-[#e5e5e5] anim-progress" style={{ width: `${a2?.progress ?? 0}%` }} />
              </div>

              <div className="flex border border-[#202020] text-[11px]">
                {(['log', 'sources', 'report'] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setAgent2Tab(t)}
                    className={`flex-1 py-1.5 border-l border-[#202020] last:border-l-0 cursor-pointer ${
                      agent2Tab === t ? 'bg-[#1a1a1a] text-white' : 'text-[#737373]'
                    }`}
                  >
                    {t === 'log' ? 'A1↔A2' : t === 'sources' ? 'الروابط' : 'التقرير'}
                  </button>
                ))}
              </div>

              <div className="max-h-36 overflow-y-auto space-y-1.5">
                {agent2Tab === 'log' &&
                  ((activeSession?.agentChannel || []).length === 0 ? (
                    <div className="text-[#525252] font-mono">—</div>
                  ) : (
                    activeSession!.agentChannel.map((m) => (
                      <div
                        key={m.id}
                        dir="ltr"
                        className="font-mono text-[10px] text-[#d4d4d4] bg-[#050505] border border-[#1a1a1a] p-1.5 text-left"
                      >
                        <span className="text-white">{m.sender}:</span> {m.text}
                      </div>
                    ))
                  ))}

                {agent2Tab === 'sources' && (
                  <div className="space-y-1 font-mono text-[10px]" dir="ltr">
                    {(a2?.crawledPages || []).map((p, i) => (
                      <a
                        key={`c-${i}`}
                        href={p.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="block truncate text-[#d4d4d4] hover:text-white"
                      >
                        [scrape {p.status || 'ERR'}] {p.url}
                      </a>
                    ))}
                    {(a2?.searchSources || []).map((s, i) => (
                      <a
                        key={`s-${i}`}
                        href={s.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="block truncate text-[#737373] hover:text-white"
                      >
                        [search] {s.title || s.url}
                      </a>
                    ))}
                    {(!a2 ||
                      (a2.crawledPages.length === 0 &&
                        (a2.searchSources || []).length === 0)) && (
                      <div className="text-[#525252]">—</div>
                    )}
                  </div>
                )}

                {agent2Tab === 'report' && (
                  a2?.latestReport ? (
                    <MarkdownContent text={a2.latestReport} className="text-[11px] text-[#d4d4d4]" />
                  ) : (
                    <div className="text-[11px] text-[#525252]">—</div>
                  )
                )}
              </div>

              <div className="flex gap-2">
                <input
                  type="text"
                  dir="ltr"
                  value={agent2Note}
                  onChange={(e) => setAgent2Note(e.target.value)}
                  placeholder="note to agent2..."
                  className="flex-1 min-w-0 px-2.5 py-1 bg-[#050505] border border-[#303030] text-[11px] font-mono text-white placeholder-[#525252] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => void handleSendAgent2Note(agent2Note)}
                  className="px-3 py-1 border border-[#404040] text-[11px] font-mono text-white cursor-pointer"
                >
                  send
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Clean single-column Agent 1 conversation */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {!activeSession || activeSession.messages.length === 0 ? (
          <div className="h-full flex items-center justify-center text-xs text-[#525252]">
            اكتب رسالة لـ Agent 1 أو /session أو /agent
          </div>
        ) : (
          activeSession.messages.map((m) => (
            <div
              key={m.id}
              className={`p-3.5 text-sm leading-relaxed border anim-msg ${
                m.sender === 'user'
                  ? 'border-[#303030] bg-[#141414] text-white mr-10 whitespace-pre-wrap'
                  : 'border-[#202020] bg-[#0a0a0a] text-[#e5e5e5] ml-6'
              }`}
            >
              <div className="flex items-center justify-between gap-2 text-[10px] font-mono text-[#737373] mb-1.5" dir="ltr">
                <span>{m.sender}</span>
                {m.isFollowUp && <span className="text-[#a3a3a3]">verified</span>}
              </div>

              {m.sender !== 'user' && (
                <GroupedTrace thoughts={m.thoughts} tools={m.tools} />
              )}

              {m.sender === 'user' ? (
                <div>{m.text}</div>
              ) : (
                <MarkdownContent text={m.text} />
              )}

              {m.sources && m.sources.length > 0 && (
                <div
                  dir="ltr"
                  className="mt-3 pt-2 border-t border-[#1e1e1e] flex flex-wrap gap-x-3 gap-y-1 text-[10px] font-mono"
                >
                  {m.sources.map((src, idx) => (
                    <a
                      key={`${src.url}-${idx}`}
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
          ))
        )}

        {/* Live streaming Agent 1 bubble */}
        {live && (
          <div className="border border-[#303030] bg-[#0a0a0a] p-3.5 text-sm leading-relaxed text-[#e5e5e5] ml-6 anim-msg">
            <div className="text-[10px] font-mono text-[#737373] mb-1.5 flex items-center gap-2" dir="ltr">
              <span>agent1</span>
              <span className="inline-flex items-center gap-1" aria-hidden="true">
                <span className="anim-think-dot" />
                <span className="anim-think-dot" />
                <span className="anim-think-dot" />
              </span>
            </div>
            <GroupedTrace
              thoughts={live.thoughts}
              thoughtLive={live.thoughtLive}
              tools={live.tools}
              streaming
            />
            {live.text ? (
              <div>
                <MarkdownContent text={live.text} />
                <span className="anim-cursor" aria-hidden="true" />
              </div>
            ) : (
              <div className="flex items-center gap-1.5 py-1 text-xs font-mono text-[#737373]" dir="ltr">
                <span className="anim-think-dot" />
                <span className="anim-think-dot" />
                <span className="anim-think-dot" />
              </div>
            )}
            {live.status && (
              <div dir="ltr" className="mt-2 text-[10px] font-mono text-[#a3a3a3]">
                {live.status}
              </div>
            )}
            {live.sources.length > 0 && (
              <div
                dir="ltr"
                className="mt-3 pt-2 border-t border-[#1e1e1e] flex flex-wrap gap-x-3 gap-y-1 text-[10px] font-mono"
              >
                {live.sources.map((src, idx) => (
                  <a
                    key={`${src.url}-${idx}`}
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
        )}

        <div ref={endRef} />
      </div>

      {error && (
        <div role="alert" className="px-4 py-2 border-t border-[#525252] bg-[#141414] text-xs text-white">
          {error}
        </div>
      )}

      <form
        onSubmit={handleSubmit}
        className="border-t border-[#202020] bg-[#0a0a0a] p-3 flex gap-2"
      >
        <input
          type="text"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          disabled={sending}
          aria-label="رسالة"
          placeholder={
            activeAgent === 'agent2'
              ? 'ملاحظة لـ Agent 2 أو /agent 1...'
              : 'تحدث مع Agent 1 أو /session أو /agent...'
          }
          className="flex-1 min-w-0 px-3 py-2 bg-[#050505] border border-[#303030] text-sm text-white placeholder-[#525252] focus:border-[#a3a3a3] focus:outline-none"
        />
        <button
          type="submit"
          disabled={sending}
          className="px-4 py-2 bg-white text-[#0a0a0a] text-xs font-medium border border-white hover:bg-[#e5e5e5] disabled:bg-[#525252] cursor-pointer whitespace-nowrap shrink-0"
        >
          إرسال
        </button>
      </form>
    </div>
  );
}
