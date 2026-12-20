import { useEffect, useState } from 'react';
import { api } from '../api/client';
import type { WorkstationEntry } from '../shared/types';

interface WorkstationViewProps {
  entries: WorkstationEntry[];
  onRefresh: () => Promise<void>;
}

export function WorkstationView({ entries, onRefresh }: WorkstationViewProps) {
  const files = entries.filter((e) => e.type === 'file');
  const [selectedPath, setSelectedPath] = useState<string>(files[0]?.path ?? '');
  const [filterDir, setFilterDir] = useState<string>('all');
  const [content, setContent] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [newPath, setNewPath] = useState('');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const visibleFiles =
    filterDir === 'all'
      ? files
      : files.filter((f) => f.path.startsWith(`${filterDir}/`));

  useEffect(() => {
    if (!selectedPath && files.length > 0) {
      setSelectedPath(files[0].path);
    }
  }, [files, selectedPath]);

  useEffect(() => {
    if (!selectedPath) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    api
      .readFile(selectedPath)
      .then((res) => {
        if (!cancelled) setContent(res.content);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'تعذر قراءة الملف');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedPath]);

  const isReadOnly =
    selectedPath.startsWith('system/') || selectedPath === 'config/agent.json';

  async function handleSave() {
    if (!selectedPath) return;
    setSaving(true);
    setError(null);
    setStatusMsg(null);
    try {
      await api.writeFile(selectedPath, content);
      setStatusMsg(`تم حفظ الملف: ${selectedPath}`);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل حفظ الملف');
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!selectedPath || isReadOnly) return;
    setError(null);
    setStatusMsg(null);
    try {
      await api.deleteFile(selectedPath);
      setStatusMsg(`تم حذف الملف: ${selectedPath}`);
      setSelectedPath('');
      setContent('');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل حذف الملف');
    }
  }

  async function handleCreateFile() {
    const trimmed = newPath.trim();
    if (!trimmed) return;
    setError(null);
    setStatusMsg(null);
    try {
      await api.writeFile(trimmed, '# ملف عمل جديد\n');
      setNewPath('');
      await onRefresh();
      setSelectedPath(trimmed);
      setStatusMsg(`تم إنشاء الملف: ${trimmed}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر إنشاء الملف');
    }
  }

  const dirs = ['all', 'sessions', 'confirmations', 'crawls', 'reports', 'config', 'system'];

  return (
    <div className="space-y-4">
      <div className="border-b border-[#242424] pb-3 flex flex-wrap items-center justify-between gap-3">
        <h2 dir="ltr" className="text-base font-mono font-medium text-white">
          workstation/
        </h2>
        <div className="flex flex-wrap items-center gap-1.5">
          {dirs.map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => setFilterDir(d)}
              dir={d === 'all' ? 'rtl' : 'ltr'}
              className={`px-3 py-1.5 text-xs border cursor-pointer whitespace-nowrap shrink-0 ${
                filterDir === d
                  ? 'bg-white text-[#0a0a0a] border-white'
                  : 'bg-transparent text-[#a3a3a3] border-[#303030] hover:border-[#737373]'
              } ${d !== 'all' ? 'font-mono' : ''}`}
            >
              {d === 'all' ? 'الكل' : `${d}/`}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-4 space-y-4">
          <div className="border border-[#242424] bg-[#0d0d0d] p-3 flex gap-2">
            <input
              type="text"
              dir="ltr"
              value={newPath}
              onChange={(e) => setNewPath(e.target.value)}
              placeholder="confirmations/note.md"
              aria-label="مسار ملف جديد"
              className="flex-1 min-w-0 px-2.5 py-1.5 bg-[#050505] border border-[#303030] text-xs font-mono text-white placeholder-[#525252] focus:border-[#a3a3a3] focus:outline-none"
            />
            <button
              type="button"
              onClick={handleCreateFile}
              className="px-3 py-1.5 bg-white text-[#0a0a0a] text-xs font-medium border border-white cursor-pointer whitespace-nowrap shrink-0"
            >
              إنشاء
            </button>
          </div>

          <div className="border border-[#242424] bg-[#0d0d0d] divide-y divide-[#1a1a1a] max-h-[520px] overflow-y-auto">
            {visibleFiles.length === 0 ? (
              <div className="p-4 text-xs text-[#737373]">
                لا توجد ملفات في هذا المسار.
              </div>
            ) : (
              visibleFiles.map((file) => (
                <button
                  key={file.path}
                  type="button"
                  onClick={() => {
                    setSelectedPath(file.path);
                    setStatusMsg(null);
                  }}
                  className={`w-full text-left px-3 py-2.5 cursor-pointer flex items-center justify-between gap-3 ${
                    selectedPath === file.path
                      ? 'bg-[#1f1f1f] text-white'
                      : 'text-[#a3a3a3] hover:bg-[#141414]'
                  }`}
                  dir="ltr"
                >
                  <span className="font-mono text-xs truncate">{file.path}</span>
                  <span className="font-mono text-[11px] text-[#737373] shrink-0 tabular-nums">
                    {file.size}B
                  </span>
                </button>
              ))
            )}
          </div>
        </div>

        <div className="lg:col-span-8 space-y-3">
          {error && (
            <div
              role="alert"
              className="px-3 py-2 border border-[#737373] bg-[#141414] text-xs text-white"
            >
              خطأ: {error}
            </div>
          )}
          {statusMsg && (
            <div className="px-3 py-2 border border-[#525252] bg-[#121212] text-xs text-[#e5e5e5]">
              {statusMsg}
            </div>
          )}

          <div className="border border-[#242424] bg-[#050505]">
            <div className="px-4 py-3 border-b border-[#202020] flex flex-wrap items-center justify-between gap-3">
              <span dir="ltr" className="font-mono text-xs text-white">
                {selectedPath || 'لم يتم اختيار ملف'}
              </span>
              <div className="flex items-center gap-2">
                {!isReadOnly && selectedPath && (
                  <>
                    <button
                      type="button"
                      onClick={handleSave}
                      disabled={saving}
                      className="px-3 py-1.5 bg-white text-[#0a0a0a] text-xs font-medium border border-white cursor-pointer whitespace-nowrap"
                    >
                      {saving ? 'جاري الحفظ...' : 'حفظ التغييرات'}
                    </button>
                    <button
                      type="button"
                      onClick={handleDelete}
                      className="px-3 py-1.5 text-xs text-[#a3a3a3] border border-[#303030] hover:border-[#737373] hover:text-white cursor-pointer whitespace-nowrap"
                    >
                      حذف
                    </button>
                  </>
                )}
                {isReadOnly && (
                  <span className="text-xs text-[#737373]">للقراءة فقط</span>
                )}
              </div>
            </div>

            {loading ? (
              <div className="p-6 text-xs text-[#737373]">جاري التحميل...</div>
            ) : (
              <textarea
                aria-label="محتوى الملف"
                dir="auto"
                rows={22}
                readOnly={isReadOnly}
                value={content}
                onChange={(e) => setContent(e.target.value)}
                className="w-full p-4 bg-[#050505] text-xs font-mono text-[#e5e5e5] leading-relaxed focus:outline-none resize-y"
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
