import test from 'node:test';
import assert from 'node:assert/strict';
import {
  markdownToPlainText,
  parseInlineMarkdown,
  parseMarkdownBlocks,
  stripStrayMarkdownMarkers,
} from './markdown';

test('parses bold, italic, bold-italic, code, and links cleanly without raw asterisks', () => {
  const tokens = parseInlineMarkdown('مرحبا **عالم** و *سريع* و ***مهم*** و `cmd` و [docs](https://example.com)');
  assert.deepEqual(tokens, [
    { type: 'text', value: 'مرحبا ' },
    { type: 'bold', value: 'عالم' },
    { type: 'text', value: ' و ' },
    { type: 'italic', value: 'سريع' },
    { type: 'text', value: ' و ' },
    { type: 'bold_italic', value: 'مهم' },
    { type: 'text', value: ' و ' },
    { type: 'code', value: 'cmd' },
    { type: 'text', value: ' و ' },
    { type: 'link', label: 'docs', url: 'https://example.com' },
  ]);
});

test('removes dangling stray asterisks left during streaming or bad output', () => {
  const tokens = parseInlineMarkdown('**بداية بدون نهاية و *كلمة');
  const joined = tokens.map((t) => (t.type === 'link' ? t.label : t.value)).join('');
  assert.equal(joined.includes('*'), false);
  assert.equal(stripStrayMarkdownMarkers('**مرحبا** *تجربة* **نص'), 'مرحبا تجربة نص');
});

test('rejects unsafe javascript: links and keeps plain text', () => {
  const tokens = parseInlineMarkdown('[click](javascript:alert(1))');
  assert.equal(tokens.some((t) => t.type === 'link'), false);
});

test('parses headings, asterisk bullet lists, numbered lists, and fenced code blocks', () => {
  const md = [
    '## العنوان',
    '',
    '* نقطة أولى مع **تأكيد**',
    '* نقطة ثانية',
    '',
    '1. خطوة واحد',
    '2. خطوة اثنين',
    '',
    '```bash',
    'flacon gateway',
    '```',
  ].join('\n');

  const blocks = parseMarkdownBlocks(md);
  assert.equal(blocks[0].type, 'heading');
  assert.equal(blocks[1].type, 'list');
  if (blocks[1].type === 'list') {
    assert.equal(blocks[1].ordered, false);
    assert.equal(blocks[1].items.length, 2);
  }
  assert.equal(blocks[2].type, 'list');
  if (blocks[2].type === 'list') {
    assert.equal(blocks[2].ordered, true);
    assert.equal(blocks[2].items.length, 2);
  }
  assert.equal(blocks[3].type, 'code');
  if (blocks[3].type === 'code') {
    assert.equal(blocks[3].language, 'bash');
    assert.equal(blocks[3].content, 'flacon gateway');
  }

  const plain = markdownToPlainText(md);
  assert.equal(plain.includes('*'), false);
  assert.equal(plain.includes('• نقطة أولى مع تأكيد'), true);
});
