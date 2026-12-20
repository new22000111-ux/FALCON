import { useEffect, useState, type FormEvent } from 'react';
import { api } from '../api/client';
import type { AgentConfig, AIProvider, AuthorizedDevice, ThinkingLevel } from '../shared/types';

interface SettingsViewProps {
  config: AgentConfig;
  devices: AuthorizedDevice[];
  geminiConfigured: boolean;
  onRefresh: () => Promise<void>;
}

export function SettingsView({
  config,
  devices,
  geminiConfigured,
  onRefresh,
}: SettingsViewProps) {
  const [draft, setDraft] = useState<AgentConfig>(config);
  const [saving, setSaving] = useState(false);
  const [newDeviceLabel, setNewDeviceLabel] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setDraft(config);
  }, [config]);

  async function handleSaveConfig(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setNotice(null);
    setError(null);
    try {
      await api.saveConfig({
        provider: draft.provider,
        model: draft.model,
        thinkingLevel: draft.thinkingLevel,
        maxCrawlDepth: draft.maxCrawlDepth,
        maxPagesPerRun: draft.maxPagesPerRun,
        requestTimeoutMs: draft.requestTimeoutMs,
        respectRobotsTxt: draft.respectRobotsTxt,
        ollamaBaseUrl: draft.ollamaBaseUrl,
        compatibleBaseUrl: draft.compatibleBaseUrl,
      });
      setNotice('تم حفظ الإعدادات في workstation/config/agent.json');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل حفظ الإعدادات.');
    } finally {
      setSaving(false);
    }
  }

  async function handleRequestDevice() {
    if (!newDeviceLabel.trim()) return;
    setError(null);
    setNotice(null);
    try {
      const res = await api.requestDevice(newDeviceLabel.trim());
      setNewDeviceLabel('');
      setNotice(`تم تسجيل طلب جهاز بانتظار الموافقة: ${res.device.id}`);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تسجيل الجهاز.');
    }
  }

  async function handleApprove(id: string) {
    try {
      await api.approveDevice(id);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر الموافقة.');
    }
  }

  async function handleRevoke(id: string) {
    try {
      await api.revokeDevice(id);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر الإلغاء.');
    }
  }

  return (
    <div className="space-y-8">
      <section className="border-b border-[#242424] pb-6">
        <h2 className="text-base font-medium text-white">الإعدادات</h2>

        <form onSubmit={handleSaveConfig} className="mt-4 max-w-2xl space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="cfg-provider"
                className="block text-xs text-[#a3a3a3] mb-1.5"
              >
                المزود (Provider)
              </label>
              <select
                id="cfg-provider"
                value={draft.provider}
                onChange={(e) =>
                  setDraft({ ...draft, provider: e.target.value as AIProvider })
                }
                className="w-full px-3 py-2 bg-[#050505] border border-[#303030] text-sm font-mono text-white focus:border-[#a3a3a3] focus:outline-none"
              >
                <option value="gemini">gemini</option>
                <option value="ollama">ollama</option>
                <option value="openai_compatible">openai_compatible</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="cfg-model"
                className="block text-xs text-[#a3a3a3] mb-1.5"
              >
                النموذج (Model)
              </label>
              <input
                id="cfg-model"
                type="text"
                dir="ltr"
                value={draft.model}
                onChange={(e) => setDraft({ ...draft, model: e.target.value })}
                className="w-full px-3 py-2 bg-[#050505] border border-[#303030] text-sm font-mono text-white focus:border-[#a3a3a3] focus:outline-none"
              />
            </div>
          </div>

          <div className="text-xs text-[#737373]">
            حالة مفتاح الخادم (GEMINI_API_KEY):{' '}
            <span className="text-[#d4d4d4]">
              {geminiConfigured ? 'مهيأ على الخادم' : 'غير مهيأ حالياً'}
            </span>
          </div>

          {draft.provider === 'ollama' && (
            <div>
              <label
                htmlFor="cfg-ollama-url"
                className="block text-xs text-[#a3a3a3] mb-1.5"
              >
                عنوان خادم Ollama
              </label>
              <input
                id="cfg-ollama-url"
                type="url"
                dir="ltr"
                value={draft.ollamaBaseUrl}
                onChange={(e) =>
                  setDraft({ ...draft, ollamaBaseUrl: e.target.value })
                }
                className="w-full px-3 py-2 bg-[#050505] border border-[#303030] text-xs font-mono text-white focus:border-[#a3a3a3] focus:outline-none"
              />
            </div>
          )}

          {draft.provider === 'openai_compatible' && (
            <div>
              <label
                htmlFor="cfg-compat-url"
                className="block text-xs text-[#a3a3a3] mb-1.5"
              >
                عنوان الخادم المتوافق (Base URL)
              </label>
              <input
                id="cfg-compat-url"
                type="url"
                dir="ltr"
                value={draft.compatibleBaseUrl}
                onChange={(e) =>
                  setDraft({ ...draft, compatibleBaseUrl: e.target.value })
                }
                placeholder="https://your-server.example/v1"
                className="w-full px-3 py-2 bg-[#050505] border border-[#303030] text-xs font-mono text-white focus:border-[#a3a3a3] focus:outline-none"
              />
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label
                htmlFor="cfg-thinking"
                className="block text-xs text-[#a3a3a3] mb-1.5"
              >
                مستوى التفكير
              </label>
              <select
                id="cfg-thinking"
                value={draft.thinkingLevel}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    thinkingLevel: e.target.value as ThinkingLevel,
                  })
                }
                className="w-full px-3 py-2 bg-[#050505] border border-[#303030] text-xs font-mono text-white focus:border-[#a3a3a3] focus:outline-none"
              >
                <option value="minimal">minimal</option>
                <option value="low">low</option>
                <option value="medium">medium</option>
                <option value="high">high</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="cfg-depth"
                className="block text-xs text-[#a3a3a3] mb-1.5"
              >
                أقصى عمق للزحف
              </label>
              <input
                id="cfg-depth"
                type="number"
                min={1}
                max={5}
                value={draft.maxCrawlDepth}
                onChange={(e) =>
                  setDraft({ ...draft, maxCrawlDepth: Number(e.target.value) })
                }
                className="w-full px-3 py-2 bg-[#050505] border border-[#303030] text-xs font-mono text-white tabular-nums focus:border-[#a3a3a3] focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="cfg-pages"
                className="block text-xs text-[#a3a3a3] mb-1.5"
              >
                أقصى صفحات / تشغيل
              </label>
              <input
                id="cfg-pages"
                type="number"
                min={1}
                max={15}
                value={draft.maxPagesPerRun}
                onChange={(e) =>
                  setDraft({ ...draft, maxPagesPerRun: Number(e.target.value) })
                }
                className="w-full px-3 py-2 bg-[#050505] border border-[#303030] text-xs font-mono text-white tabular-nums focus:border-[#a3a3a3] focus:outline-none"
              />
            </div>
          </div>

          <label className="flex items-center gap-2.5 text-xs text-[#d4d4d4] cursor-pointer">
            <input
              type="checkbox"
              checked={draft.respectRobotsTxt}
              onChange={(e) =>
                setDraft({ ...draft, respectRobotsTxt: e.target.checked })
              }
              className="accent-white"
            />
            احترام سياسات الفهرسة العامة (robots.txt)
          </label>

          {error && (
            <div
              role="alert"
              className="px-3 py-2 border border-[#737373] bg-[#141414] text-xs text-white"
            >
              خطأ: {error}
            </div>
          )}
          {notice && (
            <div className="px-3 py-2 border border-[#525252] bg-[#121212] text-xs text-[#e5e5e5]">
              {notice}
            </div>
          )}

          <button
            type="submit"
            disabled={saving}
            className="px-5 py-2.5 bg-white text-[#0a0a0a] text-sm font-medium border border-white hover:bg-[#e5e5e5] disabled:bg-[#525252] cursor-pointer"
          >
            {saving ? 'جاري الحفظ...' : 'حفظ الإعدادات'}
          </button>
        </form>
      </section>

      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <h3 className="text-base font-medium text-white">
            الأجهزة المخوّلة بالوصول
          </h3>
          <div className="flex gap-2">
            <input
              type="text"
              value={newDeviceLabel}
              onChange={(e) => setNewDeviceLabel(e.target.value)}
              placeholder="اسم جهاز جديد للطلب"
              aria-label="اسم جهاز جديد"
              className="px-3 py-1.5 bg-[#050505] border border-[#303030] text-xs text-white placeholder-[#525252] focus:border-[#a3a3a3] focus:outline-none"
            />
            <button
              type="button"
              onClick={handleRequestDevice}
              className="px-3 py-1.5 border border-[#404040] text-xs text-[#e5e5e5] hover:border-white cursor-pointer whitespace-nowrap"
            >
              إضافة طلب
            </button>
          </div>
        </div>

        <div className="border border-[#242424] bg-[#0d0d0d] overflow-x-auto">
          <table className="w-full text-xs text-right tabular-nums">
            <thead className="border-b border-[#202020] text-[#737373]">
              <tr>
                <th className="py-2.5 px-4 font-medium">المعرّف</th>
                <th className="py-2.5 px-4 font-medium">الاسم</th>
                <th className="py-2.5 px-4 font-medium">المتصفح / IP</th>
                <th className="py-2.5 px-4 font-medium">الحالة</th>
                <th className="py-2.5 px-4 font-medium">إجراء</th>
              </tr>
            </thead>
            <tbody>
              {devices.map((d) => (
                <tr
                  key={d.id}
                  className="border-b border-[#1a1a1a] last:border-b-0"
                >
                  <td dir="ltr" className="py-2.5 px-4 font-mono text-[#d4d4d4] text-left">
                    {d.id}
                  </td>
                  <td className="py-2.5 px-4 text-white">
                    {d.label} {d.current ? '(الجهاز الحالي)' : ''}
                  </td>
                  <td dir="ltr" className="py-2.5 px-4 font-mono text-[#737373] text-left">
                    {d.userAgentSummary} · {d.ipMasked}
                  </td>
                  <td className="py-2.5 px-4 text-[#d4d4d4]">
                    {d.approved ? 'مخوّل' : 'بانتظار الموافقة'}
                  </td>
                  <td className="py-2.5 px-4">
                    {!d.approved ? (
                      <button
                        type="button"
                        onClick={() => void handleApprove(d.id)}
                        className="px-2.5 py-1 bg-white text-[#0a0a0a] text-[11px] font-medium cursor-pointer"
                      >
                        موافقة
                      </button>
                    ) : !d.current ? (
                      <button
                        type="button"
                        onClick={() => void handleRevoke(d.id)}
                        className="px-2.5 py-1 border border-[#404040] text-[#a3a3a3] hover:text-white text-[11px] cursor-pointer"
                      >
                        إلغاء التخويل
                      </button>
                    ) : (
                      <span className="text-[#525252]">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
