import { Fragment, type ReactNode } from 'react';
import {
  parseMarkdownBlocks,
  type InlineToken,
} from '../lib/markdown';

interface MarkdownContentProps {
  text: string;
  mono?: boolean;
  className?: string;
}

function renderInline(tokens: InlineToken[], mono: boolean): ReactNode[] {
  return tokens.map((token, idx) => {
    switch (token.type) {
      case 'bold':
        return (
          <strong key={idx} className="font-semibold text-white">
            {token.value}
          </strong>
        );
      case 'italic':
        return (
          <em key={idx} className="italic text-[#d4d4d4]">
            {token.value}
          </em>
        );
      case 'bold_italic':
        return (
          <strong key={idx} className="font-semibold italic text-white">
            {token.value}
          </strong>
        );
      case 'strike':
        return (
          <del key={idx} className="line-through text-[#737373]">
            {token.value}
          </del>
        );
      case 'code':
        return (
          <code
            key={idx}
            dir="ltr"
            className={`px-1 py-0.5 bg-[#151515] border border-[#2a2a2a] text-[#f5f5f5] font-mono ${
              mono ? 'text-[11px]' : 'text-[0.88em]'
            }`}
          >
            {token.value}
          </code>
        );
      case 'link':
        return (
          <a
            key={idx}
            href={token.url}
            target="_blank"
            rel="noopener noreferrer"
            className="text-white underline decoration-[#525252] hover:decoration-white break-all"
          >
            {token.label}
          </a>
        );
      case 'text':
      default:
        return <Fragment key={idx}>{token.value}</Fragment>;
    }
  });
}

/**
 * Safely renders markdown (headings, bold/italic, code fences, inline code,
 * lists, quotes, links) into pure monochrome React elements while stripping
 * raw/dangling `*` markers. Zero dangerouslySetInnerHTML.
 */
export function MarkdownContent({
  text,
  mono = false,
  className = '',
}: MarkdownContentProps) {
  const blocks = parseMarkdownBlocks(text);
  if (blocks.length === 0) return null;

  return (
    <div className={`${mono ? 'space-y-2' : 'space-y-2.5'} break-words ${className}`}>
      {blocks.map((block, idx) => {
        if (block.type === 'hr') {
          return <hr key={idx} className="border-t border-[#242424] my-2" />;
        }

        if (block.type === 'code') {
          return (
            <div
              key={idx}
              dir="ltr"
              className="border border-[#262626] bg-[#040404] overflow-x-auto text-left"
            >
              {block.language && (
                <div className="px-2.5 py-1 border-b border-[#1c1c1c] text-[10px] font-mono text-[#737373]">
                  {block.language}
                </div>
              )}
              <pre className="p-2.5 font-mono text-[11px] leading-relaxed text-[#e5e5e5] whitespace-pre">
                {block.content}
              </pre>
            </div>
          );
        }

        if (block.type === 'heading') {
          const sizeClass =
            block.level === 1
              ? mono
                ? 'text-xs font-semibold text-white'
                : 'text-base font-semibold text-white'
              : block.level === 2
              ? mono
                ? 'text-xs font-semibold text-white'
                : 'text-sm font-semibold text-white'
              : 'text-xs font-semibold text-[#f5f5f5]';
          return (
            <div key={idx} className={`${sizeClass} pt-1`}>
              {renderInline(block.tokens, mono)}
            </div>
          );
        }

        if (block.type === 'blockquote') {
          return (
            <blockquote
              key={idx}
              className="border-r-2 border-[#404040] pr-3 text-[#b3b3b3] whitespace-pre-wrap leading-relaxed"
            >
              {renderInline(block.tokens, mono)}
            </blockquote>
          );
        }

        if (block.type === 'list') {
          if (block.ordered) {
            return (
              <ol
                key={idx}
                className="list-decimal list-inside space-y-1 leading-relaxed text-[#e5e5e5]"
              >
                {block.items.map((item, j) => (
                  <li key={j} className="leading-relaxed">
                    {renderInline(item, mono)}
                  </li>
                ))}
              </ol>
            );
          }
          return (
            <ul
              key={idx}
              className="space-y-1 leading-relaxed text-[#e5e5e5]"
            >
              {block.items.map((item, j) => (
                <li key={j} className="flex items-start gap-2">
                  <span className="text-[#737373] select-none shrink-0 mt-[1px]">•</span>
                  <span className="min-w-0 flex-1">{renderInline(item, mono)}</span>
                </li>
              ))}
            </ul>
          );
        }

        return (
          <p key={idx} className="whitespace-pre-wrap leading-relaxed">
            {renderInline(block.tokens, mono)}
          </p>
        );
      })}
    </div>
  );
}
