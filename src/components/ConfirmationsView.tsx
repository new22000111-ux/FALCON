import { useState } from 'react';
import { api } from '../api/client';
import type { ConfirmationDocument } from '../shared/types';

interface ConfirmationsViewProps {
  confirmations: ConfirmationDocument[];
  onRefresh: () => Promise<void>;
  onExecuted: () => void;
}

export function ConfirmationsView({
  confirmations,
  onRefresh,
  onExecuted,
}: ConfirmationsViewProps) {
  const [selectedId, setSelectedId] = useState<string>(
    confirmations[0]?.id ?? ''
  );
  const [execUrls, setExecUrls] = useState('');
  const [running, setRunning] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const selected =
    confirmations.find((c) => c.id === selectedId) || confirmations[0] || null;

  async function handleRunIsolated() {
    if (!selected) return;
    setError(null);
    setMessage(null);
    setRunning(true);
    try {
      const seeds = execUrls.trim()
        ? execUrls
            .split(/[\n,]/)
            .map((s) => s.trim())
            .filter(Boolean)
        : selected.targetUrls;
      const res = await api.runExecute(selected.markdownPath, seeds);
      setMessage(`تم التنفيذ المعزول وحفظ التقرير في: ${res.run.reportPath}`);
      await onRefresh();
      onExecuted();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل تشغيل الوكيل 2.');
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="border-b border-[#242424] pb-3">
        <h2 className="text-base font-medium text-white">Confirmations</h2>
      </div>

      {confirmations.length === 0 ? (
        <div className="border border-[#242424] bg-[#0d0d0d] p-8 text-sm text-[#a3a3a3]">
          لا توجد ملفات Confirmations حتى الآن. يمكنك توليد أول ملف من شاشة
          التشغيل أو عبر أمر <span className="font-mono text-white">confirm</span> في
          التيرمنال.
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-4 border border-[#242424] bg-[#0d0d0d] divide-y divide-[#1f1f1f]">
            {confirmations.map((doc) => {
              const isSelected = selected?.id === doc.id;
              return (
                <button
                  key={doc.id}
                  type="button"
                  onClick={() => {
                    setSelectedId(doc.id);
                    setError(null);
                    setMessage(null);
                  }}
                  className={`w-full text-right p-4 cursor-pointer ${
                    isSelected
                      ? 'bg-[#1a1a1a] text-white'
                      : 'bg-transparent text-[#a3a3a3] hover:bg-[#141414]'
                  }`}
                >
                  <div
                    dir="ltr"
                    className="font-mono text-xs text-white text-right"
                  >
                    {doc.id}
                  </div>
                  <div className="mt-1.5 text-sm leading-snug text-[#d4d4d4]">
                    {doc.sourceTaskSummary}
                  </div>
                  <div className="mt-2 text-xs text-[#737373] tabular-nums">
                    {doc.points.length} نقاط · {doc.targetUrls.length} روابط
                  </div>
                </button>
              );
            })}
          </div>

          {selected && (
            <div className="lg:col-span-8 space-y-6">
              <div className="border border-[#242424] bg-[#0d0d0d] p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1f1f1f] pb-4">
                  <div>
                    <div
                      dir="ltr"
                      className="font-mono text-xs text-[#737373] text-right"
                    >
                      {selected.markdownPath}
                    </div>
                    <h3 className="mt-1 text-base font-medium text-white">
                      {selected.sourceTaskSummary}
                    </h3>
                  </div>
                </div>

                <div className="text-xs text-[#a3a3a3] leading-relaxed">
                  حدود النطاق: {selected.scopeBoundary}
                </div>

                <div className="space-y-2">
                  <label
                    htmlFor="exec-override-urls"
                    className="block text-xs text-[#a3a3a3]"
                  >
                    روابط اختيارية إضافية (غير مطلوبة؛ Agent 2 يبحث ويسحب تلقائياً)
                  </label>
                  <input
                    id="exec-override-urls"
                    type="text"
                    dir="ltr"
                    value={execUrls}
                    onChange={(e) => setExecUrls(e.target.value)}
                    placeholder={selected.targetUrls.join(', ') || 'optional'}
                    className="w-full px-3 py-2 bg-[#050505] border border-[#303030] text-xs font-mono text-white placeholder-[#525252] focus:border-[#a3a3a3] focus:outline-none"
                  />
                </div>

                {error && (
                  <div
                    role="alert"
                    className="px-3 py-2 border border-[#737373] bg-[#141414] text-xs text-white"
                  >
                    خطأ: {error}
                  </div>
                )}
                {message && (
                  <div className="px-3 py-2 border border-[#525252] bg-[#121212] text-xs text-[#e5e5e5]">
                    {message}
                  </div>
                )}

                <button
                  type="button"
                  onClick={handleRunIsolated}
                  disabled={running}
                  className="px-4 py-2 bg-white text-[#0a0a0a] text-sm font-medium border border-white hover:bg-[#e5e5e5] disabled:bg-[#525252] disabled:border-[#525252] cursor-pointer whitespace-nowrap"
                >
                  {running
                    ? 'جاري تنفيذ الوكيل 2...'
                    : 'تشغيل الوكيل 2 المعزول على هذا الملف'}
                </button>
              </div>

              <div className="space-y-4">
                {selected.points.map((pt, idx) => (
                  <article
                    key={pt.id}
                    className="border border-[#242424] bg-[#0a0a0a] p-6 space-y-4"
                  >
                    <div className="flex items-baseline justify-between gap-4 border-b border-[#1f1f1f] pb-3">
                      <h4 className="text-base font-medium text-white">
                        {idx + 1}. {pt.title}
                      </h4>
                      <span
                        dir="ltr"
                        className="font-mono text-xs text-[#737373] shrink-0"
                      >
                        {pt.id}
                      </span>
                    </div>

                    <p className="text-sm text-[#d4d4d4] leading-7">
                      {pt.narrativeScenario}
                    </p>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-5 pt-2 border-t border-[#1a1a1a] text-xs">
                      <div>
                        <div className="text-[#a3a3a3] mb-2">
                          معايير التحقق والاستيثاق
                        </div>
                        <ul className="space-y-1.5 text-[#d4d4d4] list-disc list-inside">
                          {pt.verificationCriteria.map((c, i) => (
                            <li key={i}>{c}</li>
                          ))}
                        </ul>
                      </div>

                      <div>
                        <div className="text-[#a3a3a3] mb-2">
                          المسارات البديلة
                        </div>
                        <ul className="space-y-1.5 text-[#d4d4d4] list-disc list-inside">
                          {pt.fallbackPaths.map((f, i) => (
                            <li key={i}>{f}</li>
                          ))}
                        </ul>
                      </div>
                    </div>

                    <div className="pt-2 border-t border-[#1a1a1a] text-xs text-[#737373]">
                      الحقول المستهدفة:{' '}
                      <span dir="ltr" className="font-mono text-[#a3a3a3]">
                        {pt.expectedDataFields.join(' · ')}
                      </span>
                    </div>
                  </article>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
