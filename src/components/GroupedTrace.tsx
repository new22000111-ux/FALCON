import { useState } from 'react';
import type { ToolTraceEntry } from '../shared/types';

interface GroupedTraceProps {
  thoughts?: string[];
  thoughtLive?: string;
  tools?: ToolTraceEntry[];
  streaming?: boolean;
  mono?: boolean;
}

/**
 * Collapses ALL thoughts from a turn into ONE single toggleable block,
 * and ALL tool calls/results from a turn into ONE single toggleable block.
 * Works identically during live streaming and after completion.
 */
export function GroupedTrace({
  thoughts = [],
  thoughtLive = '',
  tools = [],
  streaming = false,
  mono = false,
}: GroupedTraceProps) {
  const [thoughtsOpen, setThoughtsOpen] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);

  const mergedThoughts = [
    ...thoughts,
    ...(thoughtLive.trim() ? [thoughtLive.trim()] : []),
  ];

  if (mergedThoughts.length === 0 && tools.length === 0) {
    return null;
  }

  return (
    <div className={mono ? 'space-y-1 mb-1.5 font-mono text-[11px]' : 'space-y-1.5 mb-2.5 text-xs'}>
      {mergedThoughts.length > 0 && (
        <div className="border border-[#242424] bg-[#070707]">
          <button
            type="button"
            onClick={() => setThoughtsOpen((v) => !v)}
            className="w-full px-2.5 py-1 flex items-center justify-between gap-2 text-[#a3a3a3] hover:text-white cursor-pointer text-right"
          >
            <span dir="ltr" className="font-mono text-[10px]">
              {thoughtsOpen ? '▾' : '▸'} {mono ? 'thinking' : 'تفكير'} ({mergedThoughts.length})
              {streaming && thoughtLive ? ' ...' : ''}
            </span>
          </button>
          {thoughtsOpen && (
            <div className="px-2.5 py-2 border-t border-[#1e1e1e] space-y-2 text-[#9e9e9e] leading-relaxed whitespace-pre-wrap break-words">
              {mergedThoughts.map((item, idx) => (
                <div key={idx} className={idx > 0 ? 'pt-2 border-t border-[#161616]' : ''}>
                  {item}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tools.length > 0 && (
        <div className="border border-[#242424] bg-[#070707]">
          <button
            type="button"
            onClick={() => setToolsOpen((v) => !v)}
            className="w-full px-2.5 py-1 flex items-center justify-between gap-2 text-[#a3a3a3] hover:text-white cursor-pointer text-right"
          >
            <span dir="ltr" className="font-mono text-[10px]">
              {toolsOpen ? '▾' : '▸'} {mono ? 'tools' : 'أدوات'} ({tools.length})
              {tools.some((t) => t.status === 'running') ? ' ...' : ''}
            </span>
          </button>
          {toolsOpen && (
            <div
              dir="ltr"
              className="px-2.5 py-2 border-t border-[#1e1e1e] space-y-2 font-mono text-[10px] text-left"
            >
              {tools.map((tool, idx) => (
                <div
                  key={`${tool.id}-${idx}`}
                  className={idx > 0 ? 'pt-2 border-t border-[#161616]' : ''}
                >
                  <div className="flex items-center justify-between gap-2 text-[#d4d4d4]">
                    <span>{tool.name}</span>
                    <span className="text-[#737373]">{tool.status}</span>
                  </div>
                  {tool.input && tool.input !== '{}' && (
                    <div className="mt-0.5 text-[#737373] break-all whitespace-pre-wrap">
                      in: {tool.input}
                    </div>
                  )}
                  {tool.output && (
                    <div className="mt-0.5 text-[#a3a3a3] break-all whitespace-pre-wrap">
                      out: {tool.output}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
