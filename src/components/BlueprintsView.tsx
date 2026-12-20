import { useState } from 'react';
import type { BlueprintFile } from '../shared/types';

interface BlueprintsViewProps {
  files: BlueprintFile[];
}

export function BlueprintsView({ files }: BlueprintsViewProps) {
  const [selectedId, setSelectedId] = useState<string>(files[0]?.id ?? '');
  const [copied, setCopied] = useState(false);

  const active = files.find((f) => f.id === selectedId) || files[0] || null;

  async function handleCopy() {
    if (!active) return;
    await navigator.clipboard.writeText(active.content);
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  }

  function handleDownload() {
    if (!active) return;
    const blob = new Blob([active.content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = active.filename;
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-6">
      <div className="border-b border-[#242424] pb-3">
        <h2 className="text-base font-medium text-white">الكود</h2>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-4 border border-[#242424] bg-[#0d0d0d] divide-y divide-[#1f1f1f]">
          {files.map((file) => (
            <button
              key={file.id}
              type="button"
              onClick={() => {
                setSelectedId(file.id);
                setCopied(false);
              }}
              className={`w-full text-right p-4 cursor-pointer ${
                active?.id === file.id
                  ? 'bg-[#1a1a1a] text-white'
                  : 'text-[#a3a3a3] hover:bg-[#141414]'
              }`}
            >
              <div dir="ltr" className="font-mono text-xs text-white text-left">
                {file.relativePath}
              </div>
              <div className="mt-1.5 text-xs text-[#737373] leading-relaxed">
                {file.description}
              </div>
            </button>
          ))}
        </div>

        {active && (
          <div className="lg:col-span-8 border border-[#242424] bg-[#050505]">
            <div className="px-4 py-3 border-b border-[#202020] bg-[#0d0d0d] flex flex-wrap items-center justify-between gap-3">
              <span dir="ltr" className="font-mono text-xs text-white">
                {active.relativePath}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleCopy()}
                  className="px-3 py-1 border border-[#404040] text-xs text-[#e5e5e5] hover:border-white cursor-pointer"
                >
                  {copied ? 'تم النسخ' : 'نسخ'}
                </button>
                <button
                  type="button"
                  onClick={handleDownload}
                  className="px-3 py-1 bg-white text-[#0a0a0a] text-xs font-medium border border-white cursor-pointer"
                >
                  تنزيل الملف
                </button>
              </div>
            </div>
            <pre
              dir="ltr"
              className="p-4 text-[11px] font-mono text-[#d4d4d4] overflow-auto max-h-[540px] leading-relaxed"
            >
              {active.content}
            </pre>
          </div>
        )}
      </div>
    </div>
  );
}
