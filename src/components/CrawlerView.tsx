import { useState, type FormEvent } from 'react';
import { api } from '../api/client';
import type { CrawlSnapshot } from '../shared/types';

interface CrawlerViewProps {
  crawls: CrawlSnapshot[];
  onRefresh: () => Promise<void>;
}

type InspectTab = 'text' | 'headings' | 'links' | 'tables' | 'structured';

export function CrawlerView({ crawls, onRefresh }: CrawlerViewProps) {
  const [urlInput, setUrlInput] = useState('https://example.com');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string>(crawls[0]?.id ?? '');
  const [inspectTab, setInspectTab] = useState<InspectTab>('text');

  const active = crawls.find((c) => c.id === selectedId) || crawls[0] || null;

  async function handleCrawl(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!urlInput.trim()) {
      setError('يرجى إدخال رابط صحيح.');
      return;
    }
    setBusy(true);
    try {
      const res = await api.crawlUrl(urlInput.trim());
      setSelectedId(res.snapshot.id);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل جلب الصفحة.');
    } finally {
      setBusy(false);
    }
  }

  const tabs: Array<{ id: InspectTab; label: string }> = [
    { id: 'text', label: 'النص المقروء' },
    { id: 'headings', label: 'العناوين' },
    { id: 'links', label: 'الروابط' },
    { id: 'tables', label: 'الجداول' },
    { id: 'structured', label: 'البيانات المهيكلة' },
  ];

  return (
    <div className="space-y-6">
      <div className="border-b border-[#242424] pb-4">
        <h2 className="text-base font-medium text-white">الزحف</h2>

        <form onSubmit={handleCrawl} className="mt-3 flex flex-col sm:flex-row gap-2">
          <input
            type="url"
            dir="ltr"
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
            placeholder="https://example.com"
            aria-label="رابط الصفحة المراد زحفها"
            className="flex-1 px-3 py-2.5 bg-[#050505] border border-[#303030] text-sm font-mono text-white placeholder-[#525252] focus:border-[#a3a3a3] focus:outline-none"
          />
          <button
            type="submit"
            disabled={busy}
            className="px-5 py-2.5 bg-white text-[#0a0a0a] text-sm font-medium border border-white hover:bg-[#e5e5e5] disabled:bg-[#525252] disabled:border-[#525252] cursor-pointer whitespace-nowrap shrink-0"
          >
            {busy ? 'جاري الجلب والتحليل...' : 'بدء الزحف والاستخراج'}
          </button>
        </form>

        {error && (
          <div
            role="alert"
            className="mt-3 px-3 py-2 border border-[#737373] bg-[#141414] text-xs text-white"
          >
            خطأ: {error}
          </div>
        )}
      </div>

      {crawls.length === 0 ? (
        <div className="border border-[#242424] bg-[#0d0d0d] p-8 text-sm text-[#a3a3a3]">
          لم يتم حفظ أي لقطات زحف بعد. أدخل رابطاً عاماً بالأعلى ثم اضغط &quot;بدء الزحف والاستخراج&quot;.
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-4 border border-[#242424] bg-[#0d0d0d] divide-y divide-[#1f1f1f] max-h-[540px] overflow-y-auto">
            {crawls.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => setSelectedId(c.id)}
                className={`w-full text-right p-4 cursor-pointer ${
                  active?.id === c.id
                    ? 'bg-[#1a1a1a] text-white'
                    : 'text-[#a3a3a3] hover:bg-[#141414]'
                }`}
              >
                <div className="text-sm text-[#e5e5e5] truncate">{c.title}</div>
                <div
                  dir="ltr"
                  className="mt-1 font-mono text-[11px] text-[#737373] truncate text-left"
                >
                  {c.url}
                </div>
                <div className="mt-2 text-[11px] text-[#737373] tabular-nums">
                  HTTP {c.statusCode} · {c.wordCount} كلمة · {c.links.length} رابط
                </div>
              </button>
            ))}
          </div>

          {active && (
            <div className="lg:col-span-8 space-y-4">
              <div className="border border-[#242424] bg-[#0d0d0d] p-5 space-y-2">
                <h3 className="text-base font-medium text-white">
                  {active.title}
                </h3>
                <div
                  dir="ltr"
                  className="font-mono text-xs text-[#a3a3a3] break-all text-left"
                >
                  {active.url}
                </div>
                <div className="text-xs text-[#737373] tabular-nums">
                  HTTP {active.statusCode} · {active.wordCount} كلمة ·{' '}
                  {active.headings.length} عنوان · {active.links.length} رابط ·{' '}
                  {active.structuredData.length} كتل JSON-LD
                </div>
                {active.description && (
                  <p className="pt-2 text-xs text-[#d4d4d4] leading-relaxed">
                    {active.description}
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 border-b border-[#242424] pb-3">
                {tabs.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setInspectTab(t.id)}
                    className={`px-3 py-1.5 text-xs border cursor-pointer whitespace-nowrap shrink-0 ${
                      inspectTab === t.id
                        ? 'bg-white text-[#0a0a0a] border-white'
                        : 'bg-transparent text-[#a3a3a3] border-[#303030] hover:border-[#737373]'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              <div className="border border-[#242424] bg-[#050505] p-5 max-h-[420px] overflow-auto">
                {inspectTab === 'text' && (
                  <pre className="text-xs text-[#d4d4d4] leading-7 whitespace-pre-wrap font-sans">
                    {active.textContent || 'لا يوجد نص مقروء مستخرج.'}
                  </pre>
                )}

                {inspectTab === 'headings' && (
                  <ul className="space-y-2 text-xs">
                    {active.headings.length === 0 ? (
                      <li className="text-[#737373]">لم يتم العثور على عناوين.</li>
                    ) : (
                      active.headings.map((h, i) => (
                        <li
                          key={i}
                          className="flex items-baseline gap-3 border-b border-[#181818] pb-2"
                        >
                          <span
                            dir="ltr"
                            className="font-mono text-[#737373] shrink-0"
                          >
                            H{h.level}
                          </span>
                          <span className="text-[#e5e5e5]">{h.text}</span>
                        </li>
                      ))
                    )}
                  </ul>
                )}

                {inspectTab === 'links' && (
                  <ul className="space-y-2 text-xs">
                    {active.links.length === 0 ? (
                      <li className="text-[#737373]">لم يتم العثور على روابط.</li>
                    ) : (
                      active.links.map((l, i) => (
                        <li
                          key={i}
                          className="border-b border-[#181818] pb-2 flex flex-col gap-1"
                        >
                          <div className="flex items-center justify-between gap-3">
                            <span className="text-[#d4d4d4] truncate">
                              {l.text || '(بدون نص)'}
                            </span>
                            <span className="text-[11px] text-[#737373] shrink-0">
                              {l.internal ? 'داخلي' : 'خارجي'}
                            </span>
                          </div>
                          <span
                            dir="ltr"
                            className="font-mono text-[11px] text-[#737373] break-all text-left"
                          >
                            {l.url}
                          </span>
                        </li>
                      ))
                    )}
                  </ul>
                )}

                {inspectTab === 'tables' && (
                  <div className="space-y-4 text-xs">
                    {active.tables.length === 0 ? (
                      <div className="text-[#737373]">لم يتم العثور على جداول HTML.</div>
                    ) : (
                      active.tables.map((tbl, i) => (
                        <div key={i} className="overflow-x-auto border border-[#202020]">
                          <table className="w-full text-right">
                            {tbl.headers.length > 0 && (
                              <thead className="border-b border-[#242424] text-[#a3a3a3]">
                                <tr>
                                  {tbl.headers.map((h, hi) => (
                                    <th key={hi} className="p-2 font-medium">
                                      {h}
                                    </th>
                                  ))}
                                </tr>
                              </thead>
                            )}
                            <tbody>
                              {tbl.rows.map((row, ri) => (
                                <tr key={ri} className="border-b border-[#1a1a1a]">
                                  {row.map((cell, ci) => (
                                    <td key={ci} className="p-2 text-[#d4d4d4]">
                                      {cell}
                                    </td>
                                  ))}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      ))
                    )}
                  </div>
                )}

                {inspectTab === 'structured' && (
                  <div className="space-y-3">
                    {active.structuredData.length === 0 ? (
                      <div className="text-xs text-[#737373]">
                        لا توجد كتل JSON-LD مهيكلة في هذه الصفحة.
                      </div>
                    ) : (
                      active.structuredData.map((block, i) => (
                        <pre
                          key={i}
                          dir="ltr"
                          className="text-[11px] font-mono text-[#d4d4d4] border border-[#202020] p-3 overflow-x-auto whitespace-pre-wrap"
                        >
                          {block}
                        </pre>
                      ))
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
