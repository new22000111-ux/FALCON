import test from 'node:test';
import assert from 'node:assert/strict';
import { isAgentCommand, isSessionCommand, parseTerminalCommand } from './terminal-parser';

test('parseTerminalCommand parses quoted arguments and preserves rest string', () => {
  const cmd = parseTerminalCommand('confirm "تحليل صفحة توثيق رسمية" extra');
  assert.equal(cmd.name, 'confirm');
  assert.deepEqual(cmd.args, ['تحليل صفحة توثيق رسمية', 'extra']);
  assert.equal(cmd.rest, '"تحليل صفحة توثيق رسمية" extra');
});

test('parseTerminalCommand normalizes command names and handles empty input', () => {
  assert.equal(parseTerminalCommand('   ').name, '');
  assert.equal(parseTerminalCommand('CONFIG show').name, 'config');
  assert.deepEqual(parseTerminalCommand('CONFIG show').args, ['show']);
});

test('slash command matchers accept /session, /sessions, and /agent', () => {
  assert.equal(isSessionCommand('/session'), true);
  assert.equal(isSessionCommand('/sessions'), true);
  assert.equal(isSessionCommand('session'), true);
  assert.equal(isSessionCommand('sessions'), true);
  assert.equal(isSessionCommand('/agent'), false);
  assert.equal(isAgentCommand('/agent'), true);
  assert.equal(isAgentCommand('agent'), true);
  assert.equal(isAgentCommand('/session'), false);
});
