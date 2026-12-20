export interface ParsedCommand {
  raw: string;
  name: string;
  args: string[];
  rest: string;
}

export function parseTerminalCommand(input: string): ParsedCommand {
  const raw = input.trim();
  if (!raw) {
    return { raw: '', name: '', args: [], rest: '' };
  }

  const tokens: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }

    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }

    if (/\s/.test(ch)) {
      if (current.length > 0) {
        tokens.push(current);
        current = '';
      }
      continue;
    }

    current += ch;
  }

  if (current.length > 0) {
    tokens.push(current);
  }

  const name = (tokens[0] ?? '').toLowerCase();
  const args = tokens.slice(1);
  const firstSpace = raw.search(/\s/);
  const rest = firstSpace === -1 ? '' : raw.slice(firstSpace).trim();

  return { raw, name, args, rest };
}

export const TERMINAL_KNOWN_COMMANDS = new Set([
  'help',
  '?',
  'banner',
  'status',
  'config',
  'setup',
  'effort',
  '/effort',
  'thinking',
  '/thinking',
  'session',
  'sessions',
  '/session',
  '/sessions',
  'agent',
  '/agent',
  'ask',
  'chat',
  'a2',
  'ls',
  'cat',
  'rm',
  'crawl',
  'confirm',
  'exec',
  'auth',
  'clear',
  'cls',
]);

export function isSessionCommand(name: string): boolean {
  return name === '/session' || name === '/sessions' || name === 'session' || name === 'sessions';
}

export function isAgentCommand(name: string): boolean {
  return name === '/agent' || name === 'agent';
}

export function isEffortCommand(name: string): boolean {
  return name === '/effort' || name === 'effort' || name === '/thinking' || name === 'thinking';
}

export const THINKING_LEVELS = ['minimal', 'low', 'medium', 'high'] as const;

export function normalizeThinkingLevel(
  raw: string
): (typeof THINKING_LEVELS)[number] | null {
  const v = raw.trim().toLowerCase();
  if (v === '1' || v === 'min' || v === 'minimal' || v === 'off') return 'minimal';
  if (v === '2' || v === 'low' || v === 'fast') return 'low';
  if (v === '3' || v === 'med' || v === 'medium' || v === 'balanced') return 'medium';
  if (v === '4' || v === 'high' || v === 'max' || v === 'deep') return 'high';
  return null;
}

export const TERMINAL_HELP_TEXT = [
  '/session | /sessions       list, new, or switch sessions',
  '/agent [1|2|start|log]     select agent or inspect agent 2',
  '/effort [min|low|med|high] set reasoning / thinking effort',
  'crawl <url>                crawl public url',
  'ls [dir]                   list workstation',
  'cat <path>                 read file',
  'rm <path>                  delete file',
  'config | setup             model setup',
  'status                     system status',
  'auth [list|approve|revoke] devices',
  'banner                     show falcon banner',
  'clear                      clear screen',
].join('\n');
