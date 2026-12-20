import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  AgentConfig,
  AgentRunRecord,
  AuthorizedDevice,
  BlueprintFile,
  ConfirmationDocument,
  CrawlSnapshot,
  SessionRecord,
  WorkstationEntry,
} from '../shared/types';
import {
  formatConfirmationMarkdown,
  maskIpAddress,
  normalizeRelativePath,
} from '../lib/workstation-utils';

export const WORKSTATION_ROOT = path.resolve(process.cwd(), 'workstation');

const SUBDIRS = ['sessions', 'confirmations', 'crawls', 'reports', 'config', 'system'] as const;
const CONFIG_FILE = path.join(WORKSTATION_ROOT, 'config', 'agent.json');
const AUTH_FILE = path.join(WORKSTATION_ROOT, 'system', 'auth.json');
const DEVICES_FILE = path.join(WORKSTATION_ROOT, 'system', 'devices.json');
const RUNS_FILE = path.join(WORKSTATION_ROOT, 'system', 'runs.json');
const SESSIONS_DIR = path.join(WORKSTATION_ROOT, 'sessions');

interface StoredAuth {
  salt: string;
  hash: string;
  claimedAt: string;
}

export const DEFAULT_CONFIG: AgentConfig = {
  provider: 'gemini',
  model: 'gemini-helium',
  thinkingLevel: 'medium',
  maxCrawlDepth: 2,
  maxPagesPerRun: 5,
  requestTimeoutMs: 15000,
  respectRobotsTxt: true,
  userAgent: 'falcon-Agent/1.0 (+public-research-crawler)',
  ollamaBaseUrl: 'http://localhost:11434',
  compatibleBaseUrl: '',
  updatedAt: new Date().toISOString(),
};

export function resolveSafeWorkstationPath(relPath: string): string {
  const normalized = normalizeRelativePath(relPath);
  const resolved = path.resolve(WORKSTATION_ROOT, normalized);
  if (
    resolved !== WORKSTATION_ROOT &&
    !resolved.startsWith(WORKSTATION_ROOT + path.sep)
  ) {
    throw new Error('مسار غير مسموح خارج مجلد workstation');
  }
  return resolved;
}

export function ensureWorkstationInitialized(): void {
  if (!fs.existsSync(WORKSTATION_ROOT)) {
    fs.mkdirSync(WORKSTATION_ROOT, { recursive: true });
  }
  for (const dir of SUBDIRS) {
    const full = path.join(WORKSTATION_ROOT, dir);
    if (!fs.existsSync(full)) {
      fs.mkdirSync(full, { recursive: true });
    }
  }
  if (!fs.existsSync(CONFIG_FILE)) {
    fs.writeFileSync(CONFIG_FILE, JSON.stringify(DEFAULT_CONFIG, null, 2), 'utf-8');
  }
  if (!fs.existsSync(DEVICES_FILE)) {
    fs.writeFileSync(DEVICES_FILE, JSON.stringify([], null, 2), 'utf-8');
  }
  if (!fs.existsSync(RUNS_FILE)) {
    fs.writeFileSync(RUNS_FILE, JSON.stringify([], null, 2), 'utf-8');
  }

  seedInitialConfirmationIfEmpty();
}

function seedInitialConfirmationIfEmpty(): void {
  const confirmationsDir = path.join(WORKSTATION_ROOT, 'confirmations');
  const existing = fs.readdirSync(confirmationsDir).filter((f) => f.endsWith('.json'));
  if (existing.length > 0) return;

  const sampleDoc: ConfirmationDocument = {
    id: 'cfm-baseline-01',
    createdAt: new Date().toISOString(),
    sourceTaskSummary: 'استكشاف وتحليل صفحات التوثيق المفتوحة لمقارنة الخصائص التقنية وبنية المخرجات',
    rawUserTask: 'نموذج مرجعي داخلي يوضح كيف تُصاغ نقاط Confirmations كسيناريوهات طويلة ومفصلة.',
    targetUrls: ['https://example.com'],
    scopeBoundary: 'الصفحات العامة المتاحة عبر HTTP/HTTPS فقط دون تجاوز أي قيود وصول أو حسابات خاصة.',
    markdownPath: 'confirmations/cfm-baseline-01.md',
    jsonPath: 'confirmations/cfm-baseline-01.json',
    points: [
      {
        id: 'C1',
        title: 'استيعاب السياق الكامل للصفحة قبل استخراج أي حقيقة',
        narrativeScenario:
          'عند فتح أي صفحة هدف، لا تكتفِ بقراءة أول فقرة أو العنوان الرئيسي وحده، بل قم بتفكيك البنية الدلالية كاملةً: العناوين الهرمية (H1-H3)، النصوص التوضيحية المرتبطة بها، الجداول إن وجدت، والبيانات المهيكلة مثل JSON-LD ووسوم OpenGraph. إذا ظهر التباين بين العنوان والوصف الداخلي فيجب توثيقه صراحةً بدلاً من ترجيح أحدهما بشكل عشوائي، لأن صفحات التوثيق التقني غالباً ما تحمل تفاصيل التحديثات أو القيود في الفقرات الفرعية لا في المقدمة.',
        verificationCriteria: [
          'توثيق العنوان الأصلي للصفحة مع الرابط النهائي بعد أي تحويل قياسي.',
          'ربط كل نتيجة يتم استخراجها بفقرة أو عنوان محدد داخل الصفحة المصدر.',
          'تسجيل وجود أو غياب البيانات المهيكلة (JSON-LD) ضمن ملاحظات الفحص.',
        ],
        fallbackPaths: [
          'إذا كانت الصفحة الرئيسية مجرد بوابة مختصرة، انتقل تلقائياً إلى أول رابط داخلي يوضح المواصفات أو الوثائق.',
          'إذا تعذر جلب صفحة بسبب انقطاع مؤقت أو رمز خطأ، سجّل الحالة وواصل تحليل بقية المصادر دون اختلاق بيانات.',
        ],
        expectedDataFields: ['url', 'statusCode', 'title', 'headings', 'structuredData', 'verifiedNotes'],
      },
      {
        id: 'C2',
        title: 'فحص الاتساق وتحديد الفجوات بدقة موضوعية',
        narrativeScenario:
          'بعد جمع اللقطات الأولية من الصفحة أو الروابط التابعة لها، قارن المعلومات المكتشفة لمعرفة ما إذا كانت الأوصاف مكتملة وقابلة للتحقق أم تفتقر إلى عناصر أساسية مثل التواريخ أو المعايير التقنية أو المراجع الرسمية. الهدف ليس ملء الفراغات بتخمينات لغوية، بل رسم صورة صادقة لما هو موجود فعلاً في الصفحات المفحوصة وما يحتاج إلى زيارة صفحة إضافية للتحقق منه.',
        verificationCriteria: [
          'الفصل التام بين الحقائق المثبتة بنص مباشر والملاحظات الاستنتاجية.',
          'تحديد الروابط الداخلية الأكثر صلة بالموضوع كخطوة توسعة مقترحة عند الحاجة.',
        ],
        fallbackPaths: [
          'عند اكتشاف أن النص الظاهر محدود للغاية، اعتمد على خريطة الروابط الداخلية والبيانات الوصفية لتوثيق حدود ما أمكن الوصول إليه.',
        ],
        expectedDataFields: ['verifiedFacts', 'missingDetails', 'nextInternalLinks'],
      },
    ],
  };

  fs.writeFileSync(
    path.join(confirmationsDir, `${sampleDoc.id}.json`),
    JSON.stringify(sampleDoc, null, 2),
    'utf-8'
  );
  fs.writeFileSync(
    path.join(confirmationsDir, `${sampleDoc.id}.md`),
    formatConfirmationMarkdown(sampleDoc),
    'utf-8'
  );

  const readmePath = path.join(WORKSTATION_ROOT, 'README.md');
  if (!fs.existsSync(readmePath)) {
    fs.writeFileSync(
      readmePath,
      [
        '# falcon Agent Workstation',
        '',
        'هذا المجلد هو مساحة العمل الحية الخاصة بالوكيل على السيرفر:',
        '- confirmations/ : ملفات نقاط التأكيد التفصيلية التي يكتبها الوكيل 1',
        '- crawls/        : لقطات الصفحات والبيانات المستخرجة عبر أداة الزحف',
        '- reports/       : تقارير التنفيذ التي يكتبها الوكيل 2 المعزول',
        '- config/        : إعدادات المزود والنموذج والزحف (agent.json)',
        '- system/        : بيانات المصادقة والأجهزة المخوّلة وسجل التشغيل',
      ].join('\n'),
      'utf-8'
    );
  }
}

export function loadConfig(): AgentConfig {
  ensureWorkstationInitialized();
  try {
    const raw = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf-8')) as Partial<AgentConfig>;
    return { ...DEFAULT_CONFIG, ...raw };
  } catch {
    return DEFAULT_CONFIG;
  }
}

export function saveConfig(partial: Partial<AgentConfig>): AgentConfig {
  const current = loadConfig();
  const next: AgentConfig = {
    ...current,
    ...partial,
    maxCrawlDepth: clampNumber(partial.maxCrawlDepth ?? current.maxCrawlDepth, 1, 5),
    maxPagesPerRun: clampNumber(partial.maxPagesPerRun ?? current.maxPagesPerRun, 1, 15),
    requestTimeoutMs: clampNumber(partial.requestTimeoutMs ?? current.requestTimeoutMs, 3000, 30000),
    updatedAt: new Date().toISOString(),
  };
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(next, null, 2), 'utf-8');
  return next;
}

function clampNumber(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.max(min, Math.min(max, Math.round(val)));
}

export function isEnvPasswordActive(): boolean {
  return Boolean(process.env.FALCON_ADMIN_PASSWORD && process.env.FALCON_ADMIN_PASSWORD.trim().length > 0);
}

export function isAuthClaimed(): boolean {
  ensureWorkstationInitialized();
  return fs.existsSync(AUTH_FILE);
}

export function claimAdminPassword(password: string): boolean {
  ensureWorkstationInitialized();
  if (isEnvPasswordActive() || fs.existsSync(AUTH_FILE)) {
    return false;
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  const stored: StoredAuth = {
    salt,
    hash,
    claimedAt: new Date().toISOString(),
  };
  fs.writeFileSync(AUTH_FILE, JSON.stringify(stored, null, 2), { mode: 0o600, encoding: 'utf-8' });
  return true;
}

export function verifyAdminPassword(password: string): boolean {
  ensureWorkstationInitialized();
  const envPw = process.env.FALCON_ADMIN_PASSWORD?.trim();
  if (envPw) {
    const a = Buffer.from(password, 'utf-8');
    const b = Buffer.from(envPw, 'utf-8');
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  }
  if (!fs.existsSync(AUTH_FILE)) return false;
  try {
    const stored = JSON.parse(fs.readFileSync(AUTH_FILE, 'utf-8')) as StoredAuth;
    const derived = crypto.scryptSync(password, stored.salt, 64);
    const expected = Buffer.from(stored.hash, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function loadDevices(): AuthorizedDevice[] {
  ensureWorkstationInitialized();
  try {
    return JSON.parse(fs.readFileSync(DEVICES_FILE, 'utf-8')) as AuthorizedDevice[];
  } catch {
    return [];
  }
}

export function saveDevices(devices: AuthorizedDevice[]): void {
  ensureWorkstationInitialized();
  fs.writeFileSync(DEVICES_FILE, JSON.stringify(devices, null, 2), 'utf-8');
}

export function registerOrTouchDevice(params: {
  label: string;
  userAgent: string;
  ip: string | undefined;
  autoApproveFirst?: boolean;
}): AuthorizedDevice {
  const devices = loadDevices();
  const id = `dev-${crypto.randomBytes(4).toString('hex')}`;
  const shouldApprove = Boolean(params.autoApproveFirst || devices.length === 0);
  const device: AuthorizedDevice = {
    id,
    label: params.label.trim().slice(0, 60) || 'جهاز غير مسمى',
    createdAt: new Date().toISOString(),
    lastSeenAt: new Date().toISOString(),
    approved: shouldApprove,
    userAgentSummary: summarizeUserAgent(params.userAgent),
    ipMasked: maskIpAddress(params.ip),
  };
  devices.unshift(device);
  saveDevices(devices);
  return device;
}

export function summarizeUserAgent(ua: string): string {
  if (!ua) return 'Browser/CLI';
  if (/curl|python|httpx/i.test(ua)) return 'CLI Client';
  if (/Edg/i.test(ua)) return 'Edge';
  if (/Firefox/i.test(ua)) return 'Firefox';
  if (/Chrome/i.test(ua)) return 'Chrome';
  if (/Safari/i.test(ua)) return 'Safari';
  return 'Web Client';
}

export function listWorkstationFiles(subdir = ''): WorkstationEntry[] {
  ensureWorkstationInitialized();
  const baseDir = resolveSafeWorkstationPath(subdir);
  if (!fs.existsSync(baseDir)) return [];

  const results: WorkstationEntry[] = [];
  const walk = (dir: string) => {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      const rel = path.relative(WORKSTATION_ROOT, full).replace(/\\/g, '/');
      if (rel === 'system/auth.json') {
        continue; // Never expose credential hash metadata to explorer
      }
      const stat = fs.statSync(full);
      if (entry.isDirectory()) {
        results.push({
          path: rel,
          name: entry.name,
          directory: path.dirname(rel) === '.' ? '' : path.dirname(rel).replace(/\\/g, '/'),
          size: 0,
          updatedAt: stat.mtime.toISOString(),
          type: 'directory',
        });
        walk(full);
      } else {
        results.push({
          path: rel,
          name: entry.name,
          directory: path.dirname(rel) === '.' ? '' : path.dirname(rel).replace(/\\/g, '/'),
          size: stat.size,
          updatedAt: stat.mtime.toISOString(),
          type: 'file',
        });
      }
    }
  };
  walk(baseDir);
  return results.sort((a, b) => a.path.localeCompare(b.path));
}

export function readWorkstationFile(relPath: string): string {
  const clean = normalizeRelativePath(relPath);
  if (clean === 'system/auth.json') {
    throw new Error('الوصول إلى ملف المصادقة غير مسموح');
  }
  const full = resolveSafeWorkstationPath(clean);
  if (!fs.existsSync(full) || fs.statSync(full).isDirectory()) {
    throw new Error('الملف غير موجود');
  }
  return fs.readFileSync(full, 'utf-8');
}

export function writeWorkstationFile(relPath: string, content: string): void {
  const clean = normalizeRelativePath(relPath);
  if (!clean || clean.startsWith('system/')) {
    throw new Error('لا يمكن الكتابة المباشرة في مجلد النظام');
  }
  const full = resolveSafeWorkstationPath(clean);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content, 'utf-8');
}

export function deleteWorkstationFile(relPath: string): void {
  const clean = normalizeRelativePath(relPath);
  if (!clean || clean.startsWith('system/') || clean === 'config/agent.json') {
    throw new Error('لا يمكن حذف هذا الملف المحمي');
  }
  const full = resolveSafeWorkstationPath(clean);
  if (!fs.existsSync(full) || fs.statSync(full).isDirectory()) {
    throw new Error('الملف غير موجود');
  }
  fs.unlinkSync(full);
}

export function listConfirmations(): ConfirmationDocument[] {
  ensureWorkstationInitialized();
  const dir = path.join(WORKSTATION_ROOT, 'confirmations');
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => {
      try {
        return JSON.parse(fs.readFileSync(path.join(dir, f), 'utf-8')) as ConfirmationDocument;
      } catch {
        return null;
      }
    })
    .filter((x): x is ConfirmationDocument => x !== null)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function saveConfirmation(doc: ConfirmationDocument): void {
  ensureWorkstationInitialized();
  const jsonFull = resolveSafeWorkstationPath(doc.jsonPath);
  const mdFull = resolveSafeWorkstationPath(doc.markdownPath);
  fs.writeFileSync(jsonFull, JSON.stringify(doc, null, 2), 'utf-8');
  fs.writeFileSync(mdFull, formatConfirmationMarkdown(doc), 'utf-8');
}

export function listCrawls(): CrawlSnapshot[] {
  ensureWorkstationInitialized();
  const dir = path.join(WORKSTATION_ROOT, 'crawls');
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => {
      try {
        return JSON.parse(fs.readFileSync(path.join(dir, f), 'utf-8')) as CrawlSnapshot;
      } catch {
        return null;
      }
    })
    .filter((x): x is CrawlSnapshot => x !== null)
    .sort((a, b) => b.fetchedAt.localeCompare(a.fetchedAt));
}

export function saveCrawlSnapshot(snapshot: CrawlSnapshot): void {
  ensureWorkstationInitialized();
  const full = resolveSafeWorkstationPath(snapshot.snapshotPath);
  fs.writeFileSync(full, JSON.stringify(snapshot, null, 2), 'utf-8');
}

export function loadRuns(): AgentRunRecord[] {
  ensureWorkstationInitialized();
  try {
    return JSON.parse(fs.readFileSync(RUNS_FILE, 'utf-8')) as AgentRunRecord[];
  } catch {
    return [];
  }
}

export function saveRunRecord(record: AgentRunRecord): void {
  const runs = loadRuns();
  const idx = runs.findIndex((r) => r.id === record.id);
  if (idx >= 0) {
    runs[idx] = record;
  } else {
    runs.unshift(record);
  }
  fs.writeFileSync(RUNS_FILE, JSON.stringify(runs.slice(0, 40), null, 2), 'utf-8');
}

export function createSessionRecord(title = 'New Session'): SessionRecord {
  ensureWorkstationInitialized();
  const id = `ses-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(2).toString('hex')}`;
  const now = new Date().toISOString();
  const record: SessionRecord = {
    id,
    title: title.trim().slice(0, 60) || 'New Session',
    createdAt: now,
    updatedAt: now,
    messages: [],
    agentChannel: [],
    confirmationFile: null,
    agent2: {
      status: 'idle',
      step: 'idle',
      progress: 0,
      confirmationFile: null,
      targetUrls: [],
      crawledPages: [],
      reportPath: null,
      latestReport: '',
    },
  };
  saveSessionRecord(record);
  return record;
}

export function listSessions(): SessionRecord[] {
  ensureWorkstationInitialized();
  if (!fs.existsSync(SESSIONS_DIR)) return [];
  return fs
    .readdirSync(SESSIONS_DIR)
    .filter((f) => f.endsWith('.json'))
    .map((f) => {
      try {
        return JSON.parse(fs.readFileSync(path.join(SESSIONS_DIR, f), 'utf-8')) as SessionRecord;
      } catch {
        return null;
      }
    })
    .filter((x): x is SessionRecord => x !== null)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function getSessionRecord(id: string): SessionRecord | null {
  ensureWorkstationInitialized();
  const clean = normalizeRelativePath(`sessions/${id}.json`);
  const full = resolveSafeWorkstationPath(clean);
  if (!fs.existsSync(full)) return null;
  try {
    return JSON.parse(fs.readFileSync(full, 'utf-8')) as SessionRecord;
  } catch {
    return null;
  }
}

export function saveSessionRecord(session: SessionRecord): void {
  ensureWorkstationInitialized();
  session.updatedAt = new Date().toISOString();
  const clean = normalizeRelativePath(`sessions/${session.id}.json`);
  const full = resolveSafeWorkstationPath(clean);
  fs.writeFileSync(full, JSON.stringify(session, null, 2), 'utf-8');
}

export function deleteSessionRecord(id: string): void {
  const clean = normalizeRelativePath(`sessions/${id}.json`);
  const full = resolveSafeWorkstationPath(clean);
  if (fs.existsSync(full)) {
    fs.unlinkSync(full);
  }
}

export function loadBlueprintFiles(): BlueprintFile[] {
  const defs: Array<{
    id: string;
    language: BlueprintFile['language'];
    runtime: BlueprintFile['runtime'];
    filename: string;
    relativePath: string;
    description: string;
  }> = [
    {
      id: 'readme',
      language: 'markdown',
      runtime: 'cli',
      filename: 'README.md',
      relativePath: 'README.md',
      description: 'GitHub README',
    },
    {
      id: 'install-sh',
      language: 'bash',
      runtime: 'cli',
      filename: 'install.sh',
      relativePath: 'install.sh',
      description: 'curl installer',
    },
    {
      id: 'bin-flacon',
      language: 'bash',
      runtime: 'cli',
      filename: 'flacon',
      relativePath: 'bin/flacon',
      description: 'flacon / flacon gateway',
    },
    {
      id: 'py-app',
      language: 'python',
      runtime: 'python_backend',
      filename: 'app.py',
      relativePath: 'python_backend/app.py',
      description: 'FastAPI server',
    },
    {
      id: 'py-agents',
      language: 'python',
      runtime: 'python_backend',
      filename: 'agents.py',
      relativePath: 'python_backend/agents.py',
      description: 'Dual-agent core',
    },
    {
      id: 'py-cli',
      language: 'python',
      runtime: 'python_backend',
      filename: 'cli.py',
      relativePath: 'python_backend/cli.py',
      description: 'Terminal CLI',
    },
    {
      id: 'py-req',
      language: 'txt',
      runtime: 'python_backend',
      filename: 'requirements.txt',
      relativePath: 'python_backend/requirements.txt',
      description: 'Python deps',
    },
    {
      id: 'rs-main',
      language: 'rust',
      runtime: 'rust_core',
      filename: 'main.rs',
      relativePath: 'rust_core/src/main.rs',
      description: 'Rust crawler core',
    },
    {
      id: 'rs-cargo',
      language: 'toml',
      runtime: 'rust_core',
      filename: 'Cargo.toml',
      relativePath: 'rust_core/Cargo.toml',
      description: 'Cargo manifest',
    },
  ];

  return defs.map((def) => {
    const full = path.resolve(process.cwd(), def.relativePath);
    const content = fs.existsSync(full) ? fs.readFileSync(full, 'utf-8') : '';
    return { ...def, content };
  });
}
