import { useCallback, useEffect, useState } from 'react';
import { Menu, X } from 'lucide-react';
import { api, setSessionToken } from './api/client';
import type {
  ActiveTab,
  AgentConfig,
  AuthStatus,
  AuthorizedDevice,
  BlueprintFile,
  ConfirmationDocument,
  CrawlSnapshot,
  SessionRecord,
  WorkstationEntry,
} from './shared/types';
import { AuthGate } from './components/AuthGate';
import { SessionView } from './components/SessionView';
import { ConfirmationsView } from './components/ConfirmationsView';
import { WorkstationView } from './components/WorkstationView';
import { CrawlerView } from './components/CrawlerView';
import { TerminalView } from './components/TerminalView';
import { SettingsView } from './components/SettingsView';
import { BlueprintsView } from './components/BlueprintsView';

const NAV_ITEMS: Array<{ id: ActiveTab; label: string }> = [
  { id: 'session', label: 'الجلسة' },
  { id: 'terminal', label: 'التيرمنال' },
  { id: 'confirmations', label: 'التأكيدات' },
  { id: 'workstation', label: 'workstation' },
  { id: 'crawler', label: 'الزحف' },
  { id: 'settings', label: 'الإعدادات' },
  { id: 'blueprints', label: 'الكود' },
];

export default function App() {
  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null);
  const [activeTab, setActiveTab] = useState<ActiveTab>('session');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [config, setConfig] = useState<AgentConfig | null>(null);
  const [geminiConfigured, setGeminiConfigured] = useState(false);
  const [sessions, setSessions] = useState<SessionRecord[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [confirmations, setConfirmations] = useState<ConfirmationDocument[]>([]);
  const [workstationEntries, setWorkstationEntries] = useState<WorkstationEntry[]>([]);
  const [crawls, setCrawls] = useState<CrawlSnapshot[]>([]);
  const [devices, setDevices] = useState<AuthorizedDevice[]>([]);
  const [blueprints, setBlueprints] = useState<BlueprintFile[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);

  const refreshAuth = useCallback(async () => {
    const status = await api.authStatus();
    setAuthStatus(status);
    return status;
  }, []);

  const refreshSessions = useCallback(async (): Promise<SessionRecord[]> => {
    const res = await api.listSessions();
    setSessions(res.sessions);
    setActiveSessionId((prev) => {
      if (prev && res.sessions.some((s) => s.id === prev)) return prev;
      return res.sessions[0]?.id ?? null;
    });
    return res.sessions;
  }, []);

  const refreshAllData = useCallback(async () => {
    setLoadError(null);
    try {
      const [statusRes, sesRes, cfmRes, wsRes, crwRes, devRes, bpRes] =
        await Promise.all([
          api.getStatus(),
          api.listSessions(),
          api.listConfirmations(),
          api.listWorkstation(),
          api.listCrawls(),
          api.listDevices(),
          api.listBlueprints(),
        ]);
      setConfig(statusRes.config);
      setGeminiConfigured(statusRes.geminiConfigured);
      setSessions(sesRes.sessions);
      setActiveSessionId((prev) => {
        if (prev && sesRes.sessions.some((s) => s.id === prev)) return prev;
        return sesRes.sessions[0]?.id ?? null;
      });
      setConfirmations(cfmRes.confirmations);
      setWorkstationEntries(wsRes.entries);
      setCrawls(crwRes.crawls);
      setDevices(devRes.devices);
      setBlueprints(bpRes.files);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Failed to load');
    }
  }, []);

  useEffect(() => {
    refreshAuth().catch(() => {
      setAuthStatus({
        setupRequired: false,
        envPasswordActive: false,
        authenticated: false,
        deviceApproved: false,
        deviceId: null,
        deviceLabel: null,
        pendingDeviceRequest: false,
      });
    });
  }, [refreshAuth]);

  const handleAuthenticated = useCallback(async () => {
    await refreshAuth();
    await refreshAllData();
  }, [refreshAuth, refreshAllData]);

  const handleLogout = useCallback(async () => {
    try {
      await api.logout();
    } catch {
      // Ignore
    }
    setSessionToken(null);
    setConfig(null);
    await refreshAuth();
  }, [refreshAuth]);

  if (!authStatus) {
    return (
      <div className="min-h-screen bg-[#0a0a0a] text-[#a3a3a3] flex items-center justify-center text-sm font-mono">
        ...
      </div>
    );
  }

  if (!authStatus.authenticated || !authStatus.deviceApproved) {
    return (
      <AuthGate
        authStatus={authStatus}
        onAuthenticated={() => void handleAuthenticated()}
      />
    );
  }

  const activeLabel = NAV_ITEMS.find((i) => i.id === activeTab)?.label ?? 'falcon Agent';

  return (
    <div className="min-h-screen bg-[#0a0a0a] text-[#e5e5e5] flex flex-col lg:flex-row">
      <aside className="hidden lg:flex lg:flex-col w-56 shrink-0 border-l border-[#242424] bg-[#080808]">
        <div className="px-5 py-4 border-b border-[#242424]">
          <div dir="ltr" className="text-base font-semibold tracking-tight text-white text-right">
            falcon Agent
          </div>
        </div>

        <nav className="flex-1 p-2.5 space-y-1" aria-label="التنقل الرئيسي">
          {NAV_ITEMS.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className={`w-full text-right px-3 py-2 text-sm border cursor-pointer whitespace-nowrap ${
                activeTab === item.id
                  ? 'bg-white text-[#0a0a0a] border-white font-medium'
                  : 'bg-transparent text-[#a3a3a3] border-transparent hover:text-white hover:bg-[#141414]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </nav>

        <div className="p-4 border-t border-[#242424] space-y-2.5 text-xs text-[#737373] tabular-nums">
          <div dir="ltr" className="font-mono text-[#d4d4d4] truncate text-right">
            {config?.model || '—'}
          </div>
          <button
            type="button"
            onClick={() => void handleLogout()}
            className="w-full py-1.5 border border-[#303030] text-[#a3a3a3] hover:text-white hover:border-[#737373] cursor-pointer"
          >
            خروج
          </button>
        </div>
      </aside>

      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-12 border-b border-[#242424] bg-[#0a0a0a] px-4 lg:px-6 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              aria-label="فتح القائمة"
              className="lg:hidden p-1 border border-[#303030] text-[#e5e5e5] cursor-pointer"
            >
              {mobileMenuOpen ? <X size={16} /> : <Menu size={16} />}
            </button>
            <h1 className="text-sm font-medium text-white truncate">{activeLabel}</h1>
          </div>

          <button
            type="button"
            onClick={() => setActiveTab('terminal')}
            className="px-3 py-1 border border-[#404040] text-xs font-mono text-white hover:border-white cursor-pointer whitespace-nowrap"
          >
            terminal
          </button>
        </header>

        {mobileMenuOpen && (
          <nav
            aria-label="تنقل الجوال"
            className="lg:hidden border-b border-[#242424] bg-[#080808] p-2.5 space-y-1 anim-panel"
          >
            {NAV_ITEMS.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActiveTab(item.id);
                  setMobileMenuOpen(false);
                }}
                className={`w-full text-right px-3 py-2 text-sm border cursor-pointer ${
                  activeTab === item.id
                    ? 'bg-white text-[#0a0a0a] border-white font-medium'
                    : 'text-[#a3a3a3] border-transparent hover:text-white'
                }`}
              >
                {item.label}
              </button>
            ))}
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="w-full text-right px-3 py-2 text-sm text-[#737373] border-t border-[#1f1f1f] mt-1 pt-2 cursor-pointer"
            >
              خروج
            </button>
          </nav>
        )}

        <main className="flex-1 p-4 lg:p-6 w-full">
          {loadError && (
            <div role="alert" className="mb-4 px-3 py-2 border border-[#737373] bg-[#141414] text-xs text-white anim-panel">
              {loadError}
            </div>
          )}

          <div key={activeTab} className="anim-view">
            {activeTab === 'session' && (
              <SessionView
                sessions={sessions}
                activeSessionId={activeSessionId}
                confirmations={confirmations}
                onSelectSession={setActiveSessionId}
                onRefreshSessions={refreshSessions}
              />
            )}

            {activeTab === 'confirmations' && (
              <ConfirmationsView
                confirmations={confirmations}
                onRefresh={refreshAllData}
                onExecuted={() => setActiveTab('session')}
              />
            )}

            {activeTab === 'workstation' && (
              <WorkstationView
                entries={workstationEntries}
                onRefresh={refreshAllData}
              />
            )}

            {activeTab === 'crawler' && (
              <CrawlerView crawls={crawls} onRefresh={refreshAllData} />
            )}

            {activeTab === 'terminal' && config && (
              <TerminalView
                config={config}
                sessions={sessions}
                activeSessionId={activeSessionId}
                onSelectSession={setActiveSessionId}
                onDataChanged={refreshAllData}
              />
            )}

            {activeTab === 'settings' && config && (
              <SettingsView
                config={config}
                devices={devices}
                geminiConfigured={geminiConfigured}
                onRefresh={refreshAllData}
              />
            )}

            {activeTab === 'blueprints' && <BlueprintsView files={blueprints} />}
          </div>
        </main>
      </div>
    </div>
  );
}
