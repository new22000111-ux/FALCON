export type InlineToken =
  | { type: 'text'; value: string }
  | { type: 'bold'; value: string }
  | { type: 'italic'; value: string }
  | { type: 'bold_italic'; value: string }
  | { type: 'code'; value: string }
  | { type: 'strike'; value: string }
  | { type: 'link'; label: string; url: string };

export type MarkdownBlock =
  | { type: 'heading'; level: number; tokens: InlineToken[] }
  | { type: 'paragraph'; tokens: InlineToken[] }
  | { type: 'list'; ordered: boolean; items: InlineToken[][] }
  | { type: 'blockquote'; tokens: InlineToken[] }
  | { type: 'code'; language: string; content: string }
  | { type: 'hr' };

function sanitizeLinkUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return null;
}

/**
 * Cleans stray unmatched markdown asterisks/markers while preserving valid
 * math expressions like "3 * 4" or literal filenames.
 */
export function stripStrayMarkdownMarkers(text: string): string {
  // Remove leading bullet markers only handled at block level; here focus on leftover ** or * wrappers
  return text
    .replace(/\*{3}([^*\n]+?)\*{3}/g, '$1')
    .replace(/\*{2}([^*\n]+?)\*{2}/g, '$1')
    .replace(/(^|[\s(\["'«])\*([^*\s][^*\n]*?[^*\s]|[^*\s])\*(?=[\s).,!?:;\]"'»]|$)/g, '$1$2')
    // Drop dangling double asterisks left by partial streaming chunks or broken LLM output
    .replace(/\*\*/g, '')
    // Drop solitary unmatched asterisk hugging word boundaries (e.g. "*كلمة" or "كلمة*")
    .replace(/(^|[\s(\[«])\*([^\s*])/g, '$1$2')
    .replace(/([^\s*])\*(?=[\s).,!?:;\]»]|$)/g, '$1');
}

/**
 * Parses inline markdown safely into structured tokens so UI components render
 * real React/DOM nodes without raw HTML injection.
 */
export function parseInlineMarkdown(input: string): InlineToken[] {
  const tokens: InlineToken[] = [];
  const pattern =
    /(`[^`\n]+`)|(\*\*\*[^*\n]+\*\*\*)|(\*\*[^*\n]+\*\*)|(~~[^~\n]+~~)|(\[[^\]\n]+\]\(https?:\/\/[^\s)]+\))|(\*(?!\s)[^*\n]+?(?<!\s)\*)|(__[^_\n]+__)|((?<!\w)_(?!\s)[^_\n]+?(?<!\s)_(?!\w))/g;

  let lastIndex = 0;
  let match: RegExpExecArray | null;

  const pushText = (raw: string) => {
    if (!raw) return;
    const cleaned = raw.replace(/\*\*/g, '');
    if (cleaned) {
      tokens.push({ type: 'text', value: cleaned });
    }
  };

  while ((match = pattern.exec(input)) !== null) {
    if (match.index > lastIndex) {
      pushText(input.slice(lastIndex, match.index));
    }
    const full = match[0];

    if (match[1]) {
      tokens.push({ type: 'code', value: full.slice(1, -1) });
    } else if (match[2]) {
      tokens.push({ type: 'bold_italic', value: full.slice(3, -3) });
    } else if (match[3]) {
      tokens.push({ type: 'bold', value: full.slice(2, -2) });
    } else if (match[4]) {
      tokens.push({ type: 'strike', value: full.slice(2, -2) });
    } else if (match[5]) {
      const m = full.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
      const safeUrl = m ? sanitizeLinkUrl(m[2]) : null;
      if (m && safeUrl) {
        tokens.push({ type: 'link', label: m[1], url: safeUrl });
      } else {
        pushText(full);
      }
    } else if (match[6]) {
      tokens.push({ type: 'italic', value: full.slice(1, -1) });
    } else if (match[7]) {
      tokens.push({ type: 'bold', value: full.slice(2, -2) });
    } else if (match[8]) {
      tokens.push({ type: 'italic', value: full.slice(1, -1) });
    } else {
      pushText(full);
    }

    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < input.length) {
    pushText(input.slice(lastIndex));
  }

  // Final pass: strip any solitary leading/trailing orphan * hugging words inside text tokens
  return tokens.map((tok) => {
    if (tok.type !== 'text') return tok;
    const cleaned = tok.value
      .replace(/(^|[\s(\[«])\*([^\s*])/g, '$1$2')
      .replace(/([^\s*])\*(?=[\s).,!?:;\]»]|$)/g, '$1');
    return { type: 'text', value: cleaned };
  });
}

/**
 * Parses markdown text into blocks (headings, code fences, lists, blockquotes,
 * horizontal rules, and paragraphs). Handles Arabic & English seamlessly.
 */
export function parseMarkdownBlocks(raw: string): MarkdownBlock[] {
  if (!raw) return [];
  const normalized = raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = normalized.split('\n');
  const blocks: MarkdownBlock[] = [];

  let i = 0;
  let paragraphLines: string[] = [];

  const flushParagraph = () => {
    if (paragraphLines.length === 0) return;
    const joined = paragraphLines.join('\n').trim();
    paragraphLines = [];
    if (joined) {
      blocks.push({ type: 'paragraph', tokens: parseInlineMarkdown(joined) });
    }
  };

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    // Fenced code block
    const fenceMatch = trimmed.match(/^```([a-zA-Z0-9_-]*)\s*$/);
    if (fenceMatch) {
      flushParagraph();
      const language = fenceMatch[1] || '';
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++; // skip closing fence
      blocks.push({ type: 'code', language, content: codeLines.join('\n') });
      continue;
    }

    // Blank line
    if (!trimmed) {
      flushParagraph();
      i++;
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      flushParagraph();
      blocks.push({ type: 'hr' });
      i++;
      continue;
    }

    // Heading (# through ####)
    const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      flushParagraph();
      blocks.push({
        type: 'heading',
        level: headingMatch[1].length,
        tokens: parseInlineMarkdown(headingMatch[2].trim()),
      });
      i++;
      continue;
    }

    // Blockquote
    if (/^>\s?/.test(trimmed)) {
      flushParagraph();
      const quoteLines: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i].trim())) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i++;
      }
      blocks.push({
        type: 'blockquote',
        tokens: parseInlineMarkdown(quoteLines.join('\n')),
      });
      continue;
    }

    // Unordered list (*, -, •)
    if (/^[*•-]\s+/.test(trimmed)) {
      flushParagraph();
      const items: InlineToken[][] = [];
      while (i < lines.length && /^[*•-]\s+/.test(lines[i].trim())) {
        items.push(parseInlineMarkdown(lines[i].trim().replace(/^[*•-]\s+/, '')));
        i++;
      }
      blocks.push({ type: 'list', ordered: false, items });
      continue;
    }

    // Ordered list (1. 2. ...)
    if (/^\d+[.)]\s+/.test(trimmed)) {
      flushParagraph();
      const items: InlineToken[][] = [];
      while (i < lines.length && /^\d+[.)]\s+/.test(lines[i].trim())) {
        items.push(parseInlineMarkdown(lines[i].trim().replace(/^\d+[.)]\s+/, '')));
        i++;
      }
      blocks.push({ type: 'list', ordered: true, items });
      continue;
    }

    paragraphLines.push(line);
    i++;
  }

  flushParagraph();
  return blocks;
}

/**
 * Flattens markdown into clean plain text (useful for previews, titles, or CLI fallback).
 */
export function markdownToPlainText(raw: string): string {
  const blocks = parseMarkdownBlocks(raw);
  return blocks
    .map((block) => {
      if (block.type === 'code') return block.content;
      if (block.type === 'hr') return '---';
      if (block.type === 'list') {
        return block.items
          .map((item, idx) => `${block.ordered ? `${idx + 1}.` : '•'} ${flattenTokens(item)}`)
          .join('\n');
      }
      return flattenTokens(block.tokens);
    })
    .join('\n\n')
    .trim();
}

function flattenTokens(tokens: InlineToken[]): string {
  return tokens
    .map((t) => {
      if (t.type === 'link') return `${t.label} (${t.url})`;
      return t.value;
    })
    .join('');
}
