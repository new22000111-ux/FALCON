import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeRelativePath,
  validatePublicCrawlUrl,
  buildExecutorPayload,
  verifyExecutorIsolation,
  extractPublicUrls,
  extractUrlCitations,
  mergeWebSources,
  summarizeAgent2ForAgent1,
  maskIpAddress,
} from './workstation-utils';
import type { SessionRecord } from '../shared/types';

test('normalizeRelativePath blocks traversal and allows safe paths', () => {
  assert.equal(normalizeRelativePath('sessions/ses-1.json'), 'sessions/ses-1.json');
  assert.throws(() => normalizeRelativePath('../secret'));
  assert.throws(() => normalizeRelativePath('a\\b'));
});

test('validatePublicCrawlUrl allows public http(s) and blocks private hosts', () => {
  assert.equal(validatePublicCrawlUrl('https://example.com').ok, true);
  assert.equal(validatePublicCrawlUrl('http://127.0.0.1').ok, false);
  assert.equal(validatePublicCrawlUrl('http://localhost:8080').ok, false);
  assert.equal(validatePublicCrawlUrl('http://169.254.169.254').ok, false);
});

test('extractPublicUrls pulls unique safe public URLs from chat text', () => {
  const urls = extractPublicUrls('شوف https://example.com و http://127.0.0.1 وكذلك https://example.org/docs.');
  assert.deepEqual(urls, ['https://example.com', 'https://example.org/docs']);
});

test('verifyExecutorIsolation detects raw user prompt field and verbatim leaks', () => {
  const task = 'هذا نص رسالة المستخدم الأصلية الكاملة التي يجب ألا تتسرب للوكيل الثاني';
  const payload = buildExecutorPayload({
    confirmationFile: 'confirmations/c1.md',
    confirmationContent: '# Confirmations\nاستخرج البيانات المنظمة من الصفحة العامة.',
    seedUrls: ['https://example.com'],
    workstationFilesAvailable: ['confirmations/c1.md'],
    agent1Notes: ['focus on pricing table'],
  });
  assert.equal(verifyExecutorIsolation(payload, task).isolated, true);
  const leaked = { ...payload, agent1Notes: [task] };
  assert.equal(verifyExecutorIsolation(leaked, task).isolated, false);
});

test('summarizeAgent2ForAgent1 includes progress and recent agent channel', () => {
  const session: SessionRecord = {
    id: 'ses-1',
    title: 'Test',
    createdAt: '',
    updatedAt: '',
    messages: [],
    agentChannel: [
      { id: 'm1', sender: 'agent1', channel: 'agent1_agent2', text: 'check tables', createdAt: '' },
      { id: 'm2', sender: 'agent2', channel: 'agent1_agent2', text: 'crawling started', createdAt: '' },
    ],
    confirmationFile: 'confirmations/c1.md',
    agent2: {
      status: 'running',
      step: 'crawling',
      progress: 45,
      confirmationFile: 'confirmations/c1.md',
      targetUrls: ['https://example.com'],
      crawledPages: [],
      reportPath: null,
      latestReport: '',
    },
  };
  const summary = JSON.parse(summarizeAgent2ForAgent1(session));
  assert.equal(summary.status, 'running');
  assert.equal(summary.progress, 45);
  assert.equal(summary.recentChannelMessages.length, 2);
});

test('maskIpAddress masks trailing segments', () => {
  assert.equal(maskIpAddress('192.168.10.42'), '192.168.*.*');
});

test('extractUrlCitations returns only unique public grounded citations', () => {
  const steps = [
    {
      type: 'model_output',
      content: [
        {
          type: 'text',
          text: 'result',
          annotations: [
            { type: 'url_citation', url: 'https://example.com/a', title: 'Example A' },
            { type: 'url_citation', url: 'http://127.0.0.1/secret', title: 'Local' },
            { type: 'url_citation', url: 'https://example.com/a', title: 'Dup' },
          ],
        },
      ],
    },
  ];
  assert.deepEqual(extractUrlCitations(steps), [
    { url: 'https://example.com/a', title: 'Example A' },
  ]);
});

test('mergeWebSources deduplicates and preserves titles', () => {
  const merged = mergeWebSources(
    [{ url: 'https://example.com/a' }],
    [{ url: 'https://example.com/a', title: 'Filled' }, { url: 'https://example.org/b', title: 'Org' }]
  );
  assert.deepEqual(merged, [
    { url: 'https://example.com/a', title: 'Filled' },
    { url: 'https://example.org/b', title: 'Org' },
  ]);
});
