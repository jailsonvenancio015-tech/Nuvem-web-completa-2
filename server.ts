import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import {
  decodeCodePacket,
  encodeBytesToCodePacket,
  isSafeInlineMime,
  MAX_DECODED_BYTES,
  PAPPO_CODE_PREFIX,
} from './src/utils/fileCodeEngine.ts';
import {
  classifyFileCategory,
  computeStorageSummary,
  DEFAULT_PREFERENCES,
  DEFAULT_QUOTA_BYTES,
  detectDeviceLabel,
  extractExtension,
  isDangerousInlineMime,
  isRecipientAllowed,
  isShareAccessible,
  normalizeRecipientList,
  validateStrongPassword,
} from './src/utils/cloudUtils.ts';
import type {
  CloudFile,
  CloudFolder,
  CloudShareRecord,
  CloudUserAccount,
  ShareAccessLog,
  UserPreferences,
} from './src/types/cloud.ts';

interface StoredUser extends CloudUserAccount {
  passwordHash: string;
  passwordSalt: string;
}

interface StoredSession {
  tokenHash: string;
  userId: string;
  createdAt: number;
  expiresAt: number;
}

interface CloudDatabase {
  users: StoredUser[];
  sessions: StoredSession[];
  folders: CloudFolder[];
  files: CloudFile[];
  shares: CloudShareRecord[];
  accessLogs: ShareAccessLog[];
}

interface AuthedRequest extends Request {
  user?: StoredUser;
  sessionTokenHash?: string;
}

const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = path.resolve(process.cwd(), 'data');
const VAULT_DIR = path.resolve(DATA_DIR, 'vault');
const DB_PATH = path.resolve(DATA_DIR, 'store.json');
const SAFE_ID_RE = /^[a-zA-Z0-9_-]{6,80}$/;
const SESSION_COOKIE_NAME = 'pappo_session';
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 14; // 14 days

const DEMO_USER_HANDLE = 'mariaclara';
const SHARE_GRANT_SECRET =
  process.env.SHARE_GRANT_SECRET || crypto.randomBytes(32).toString('hex');
const SHARE_GRANT_TTL_MS = 1000 * 60 * 60 * 6; // 6 hours

function signShareGrant(token: string, ttlMs = SHARE_GRANT_TTL_MS): string {
  const exp = Date.now() + ttlMs;
  const payload = `${token}.${exp}`;
  const sig = crypto
    .createHmac('sha256', SHARE_GRANT_SECRET)
    .update(payload)
    .digest('base64url');
  return `${exp}.${sig}`;
}

function verifyShareGrant(token: string, grant: string): boolean {
  if (!token || !grant) return false;
  const parts = grant.split('.');
  if (parts.length !== 2) return false;
  const exp = Number(parts[0]);
  const sig = parts[1];
  if (!Number.isFinite(exp) || exp <= Date.now() || !sig) return false;
  const expected = crypto
    .createHmac('sha256', SHARE_GRANT_SECRET)
    .update(`${token}.${exp}`)
    .digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function ensureDirs(): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(VAULT_DIR, { recursive: true });
}

function emptyDb(): CloudDatabase {
  return {
    users: [],
    sessions: [],
    folders: [],
    files: [],
    shares: [],
    accessLogs: [],
  };
}

let db: CloudDatabase = loadDatabase();

function loadDatabase(): CloudDatabase {
  ensureDirs();
  if (!fs.existsSync(DB_PATH)) {
    return emptyDb();
  }
  try {
    const raw = fs.readFileSync(DB_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Partial<CloudDatabase>;
    const users = Array.isArray(parsed.users)
      ? parsed.users.map((u) => ({
          ...u,
          quotaBytes: Math.max(Number(u.quotaBytes) || 0, DEFAULT_QUOTA_BYTES),
        }))
      : [];
    return {
      users,
      sessions: Array.isArray(parsed.sessions) ? parsed.sessions : [],
      folders: Array.isArray(parsed.folders) ? parsed.folders : [],
      files: Array.isArray(parsed.files) ? parsed.files : [],
      shares: Array.isArray(parsed.shares) ? parsed.shares : [],
      accessLogs: Array.isArray(parsed.accessLogs) ? parsed.accessLogs : [],
    };
  } catch {
    return emptyDb();
  }
}

function saveDatabase(): void {
  ensureDirs();
  const tmpPath = `${DB_PATH}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(db), 'utf8');
  fs.renameSync(tmpPath, DB_PATH);
}

function genId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(10).toString('hex')}`;
}

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function hashPassword(password: string, salt?: string): { hash: string; salt: string } {
  const realSalt = salt || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, realSalt, 64).toString('hex');
  return { hash: derived, salt: realSalt };
}

function verifyPassword(password: string, expectedHash: string, salt: string): boolean {
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHash, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function safeVaultPath(ownerId: string, fileId: string): string {
  if (!SAFE_ID_RE.test(ownerId) || !SAFE_ID_RE.test(fileId)) {
    throw new Error('Identificador de arquivo inválido.');
  }
  const ownerDir = path.resolve(VAULT_DIR, ownerId);
  if (!ownerDir.startsWith(VAULT_DIR + path.sep)) {
    throw new Error('Acesso de diretório negado.');
  }
  const target = path.resolve(ownerDir, `${fileId}.pappo`);
  if (!target.startsWith(ownerDir + path.sep)) {
    throw new Error('Caminho de arquivo negado.');
  }
  return target;
}

function writeVaultPacket(ownerId: string, fileId: string, packet: string): void {
  const target = safeVaultPath(ownerId, fileId);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const tmp = `${target}.tmp`;
  fs.writeFileSync(tmp, packet, 'utf8');
  fs.renameSync(tmp, target);
}

function readVaultPacket(ownerId: string, fileId: string): string {
  const target = safeVaultPath(ownerId, fileId);
  if (!fs.existsSync(target)) {
    throw new Error('Pacote de código não encontrado no cofre.');
  }
  return fs.readFileSync(target, 'utf8');
}

function removeVaultPacket(ownerId: string, fileId: string): void {
  try {
    const target = safeVaultPath(ownerId, fileId);
    if (fs.existsSync(target)) {
      fs.unlinkSync(target);
    }
  } catch {
    // ignore missing file cleanup
  }
}

function publicUser(user: StoredUser): CloudUserAccount {
  return {
    id: user.id,
    appId: user.appId,
    name: user.name,
    handle: user.handle,
    bio: user.bio,
    avatarUrl: user.avatarUrl,
    accentColor: user.accentColor,
    quotaBytes: user.quotaBytes,
    joinedAt: user.joinedAt,
    preferences: { ...DEFAULT_PREFERENCES, ...(user.preferences || {}) },
    isDemo: Boolean(user.isDemo),
  };
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) result[key] = decodeURIComponent(val);
  }
  return result;
}

function isHttpsRequest(req: Request): boolean {
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || '').toLowerCase();
  return proto.includes('https');
}

function setSessionCookie(req: Request, res: Response, token: string): void {
  const secure = isHttpsRequest(req);
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`,
  ];
  if (secure) {
    parts.push('SameSite=None', 'Secure', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(req: Request, res: Response): void {
  const secure = isHttpsRequest(req);
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'Max-Age=0',
  ];
  if (secure) {
    parts.push('SameSite=None', 'Secure', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

function createSession(req: Request, res: Response, userId: string): string {
  const now = Date.now();
  db.sessions = db.sessions.filter((s) => s.expiresAt > now);
  const token = crypto.randomBytes(32).toString('hex');
  db.sessions.push({
    tokenHash: hashToken(token),
    userId,
    createdAt: now,
    expiresAt: now + SESSION_TTL_MS,
  });
  saveDatabase();
  setSessionCookie(req, res, token);
  return token;
}

function extractToken(req: Request): { token: string | null; viaCookie: boolean } {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token) return { token, viaCookie: false };
  }
  const cookies = parseCookies(req.headers.cookie);
  if (cookies[SESSION_COOKIE_NAME]) {
    return { token: cookies[SESSION_COOKIE_NAME], viaCookie: true };
  }
  return { token: null, viaCookie: false };
}

function verifyMutationCsrf(req: Request): boolean {
  const isMutating = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method.toUpperCase());
  if (!isMutating) return true;
  if (req.headers['x-requested-with'] === 'PappoCloud') return true;
  const origin = req.headers.origin;
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '');
  if (origin && host) {
    try {
      const originHost = new URL(origin).host;
      if (originHost === host) return true;
    } catch {
      return false;
    }
  }
  return false;
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const { token, viaCookie } = extractToken(req);
  if (!token) {
    res.status(401).json({ ok: false, error: 'Sessão não autenticada.' });
    return;
  }
  if (viaCookie && !verifyMutationCsrf(req)) {
    res.status(403).json({ ok: false, error: 'Origem da requisição não verificada.' });
    return;
  }
  const tHash = hashToken(token);
  const now = Date.now();
  const session = db.sessions.find((s) => s.tokenHash === tHash && s.expiresAt > now);
  if (!session) {
    res.status(401).json({ ok: false, error: 'Sessão expirada. Entre novamente.' });
    return;
  }
  const user = db.users.find((u) => u.id === session.userId);
  if (!user) {
    res.status(401).json({ ok: false, error: 'Conta não encontrada.' });
    return;
  }
  req.user = user;
  req.sessionTokenHash = tHash;
  next();
}

function getAuthedUserOptional(req: Request): StoredUser | null {
  const { token } = extractToken(req);
  if (!token) return null;
  const tHash = hashToken(token);
  const now = Date.now();
  const session = db.sessions.find((s) => s.tokenHash === tHash && s.expiresAt > now);
  if (!session) return null;
  return db.users.find((u) => u.id === session.userId) || null;
}

function sanitizeHandle(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^@+/, '')
    .replace(/[^a-z0-9._-]/g, '')
    .slice(0, 32);
}

function buildTextPreview(bytes: Uint8Array, mimeType: string, fileName: string): string | null {
  const category = classifyFileCategory(mimeType, fileName);
  if (category !== 'text' && category !== 'code') return null;
  try {
    const slice = bytes.subarray(0, Math.min(bytes.byteLength, 1200));
    return new TextDecoder('utf-8', { fatal: false }).decode(slice);
  } catch {
    return null;
  }
}

async function storeEncodedFile(params: {
  ownerId: string;
  folderId: string | null;
  name: string;
  mimeType: string;
  bytes: Uint8Array;
  description?: string;
  tags?: string[];
  starred?: boolean;
  createdAt?: number;
  updatedAt?: number;
  lastViewedAt?: number | null;
}): Promise<CloudFile> {
  const { packet, summary } = await encodeBytesToCodePacket(
    params.bytes,
    params.name,
    params.mimeType || 'application/octet-stream'
  );
  const fileId = genId('fil');
  writeVaultPacket(params.ownerId, fileId, packet);

  const sha256 = crypto.createHash('sha256').update(params.bytes).digest('hex');
  const now = Date.now();
  const ext = extractExtension(params.name);
  const category = classifyFileCategory(params.mimeType, params.name);

  const record: CloudFile = {
    id: fileId,
    ownerId: params.ownerId,
    folderId: params.folderId,
    name: params.name.trim().slice(0, 180) || 'arquivo',
    mimeType: summary.mimeType,
    category,
    extension: ext,
    sizeBytes: params.bytes.byteLength,
    encodedLength: summary.encodedLength,
    codec: summary.codec,
    checksumFnv1a: summary.checksum,
    sha256,
    chunkCount: summary.chunkCount,
    codeVersion: PAPPO_CODE_PREFIX,
    description: (params.description || '').trim().slice(0, 400),
    tags: Array.isArray(params.tags)
      ? params.tags
          .map((t) => String(t).trim().slice(0, 28))
          .filter(Boolean)
          .slice(0, 8)
      : [],
    textPreview: buildTextPreview(params.bytes, summary.mimeType, params.name),
    starred: Boolean(params.starred),
    trashedAt: null,
    lastViewedAt: params.lastViewedAt ?? null,
    createdAt: params.createdAt ?? now,
    updatedAt: params.updatedAt ?? now,
  };

  db.files.push(record);
  return record;
}

function resolveDemoImageBytes(filename: string): Uint8Array | null {
  try {
    const imgPath = path.resolve(process.cwd(), 'src', 'assets', 'images', filename);
    if (!imgPath.startsWith(path.resolve(process.cwd(), 'src', 'assets', 'images') + path.sep)) {
      return null;
    }
    if (!fs.existsSync(imgPath)) return null;
    return new Uint8Array(fs.readFileSync(imgPath));
  } catch {
    return null;
  }
}

async function ensureDemoAccountSeeded(): Promise<StoredUser> {
  const existing = db.users.find((u) => u.handle === DEMO_USER_HANDLE && u.isDemo);
  if (existing) return existing;

  const now = Date.now();
  const demoId = genId('usr');
  const randomDemoSecret = crypto.randomBytes(24).toString('hex');
  const { hash, salt } = hashPassword(randomDemoSecret);

  const user: StoredUser = {
    id: demoId,
    appId: 'PC-2026-DEMO',
    name: 'Maria Clara',
    handle: DEMO_USER_HANDLE,
    bio: 'Diretora criativa · Espaço privado organizado por projetos, fotos e entregas de clientes.',
    avatarUrl: '/src/assets/images/avatar_demo_owner_1798402437339.jpg',
    accentColor: '#2563EB',
    quotaBytes: DEFAULT_QUOTA_BYTES,
    joinedAt: now - 1000 * 60 * 60 * 24 * 45,
    preferences: { ...DEFAULT_PREFERENCES },
    isDemo: true,
    passwordHash: hash,
    passwordSalt: salt,
  };

  db.users.push(user);

  const makeFolder = (
    name: string,
    color: string,
    iconName: string,
    iconColor: string,
    description: string,
    starred: boolean,
    parentId: string | null = null,
    ageHours = 48
  ): CloudFolder => {
    const f: CloudFolder = {
      id: genId('fld'),
      ownerId: demoId,
      parentId,
      name,
      color,
      iconName,
      iconColor,
      description,
      starred,
      trashedAt: null,
      createdAt: now - ageHours * 3600_000,
      updatedAt: now - Math.max(1, Math.floor(ageHours / 2)) * 3600_000,
    };
    db.folders.push(f);
    return f;
  };

  const fldFotos = makeFolder(
    'Fotografia & Editorial',
    '#2563EB',
    'Camera',
    '#FFFFFF',
    'Ensaios arquitetônicos, naturezas e referências em alta resolução.',
    true,
    null,
    120
  );
  const fldProjetos = makeFolder(
    'Projetos Ativos',
    '#059669',
    'Briefcase',
    '#FFFFFF',
    'Entregas em andamento, propostas e especificações de clientes.',
    true,
    null,
    96
  );
  const fldIdentidade = makeFolder(
    'Design System',
    '#7C3AED',
    'Palette',
    '#FFFFFF',
    'Paletas, tipografia, ícones e tokens de marca.',
    false,
    null,
    72
  );
  const fldFinanceiro = makeFolder(
    'Financeiro & Contratos',
    '#D97706',
    'Receipt',
    '#FFFFFF',
    'Recibos, planilhas trimestrais e documentos assinados.',
    false,
    null,
    60
  );
  const fldAudio = makeFolder(
    'Trilhas & Áudios',
    '#0891B2',
    'Music',
    '#FFFFFF',
    'Gravações de voz, trilhas de vídeo e referências sonoras.',
    false,
    null,
    40
  );
  makeFolder(
    'Cofre Pessoal',
    '#E11D48',
    'ShieldCheck',
    '#FFFFFF',
    'Documentos privados preservados exclusivamente nesta conta.',
    false,
    null,
    24
  );
  makeFolder(
    'Cliente Serra Azul',
    '#0D9488',
    'Mountain',
    '#FFFFFF',
    'Materiais aprovados para a campanha de outono.',
    false,
    fldProjetos.id,
    18
  );

  // Real encoded photographs from src/assets/images
  const imgArch = resolveDemoImageBytes('demo_architecture_1798402436086.jpg');
  const imgWork = resolveDemoImageBytes('demo_workspace_1798402436600.jpg');
  const imgNature = resolveDemoImageBytes('demo_nature_1798402436655.jpg');

  const fArch = imgArch
    ? await storeEncodedFile({
        ownerId: demoId,
        folderId: null,
        name: 'Pavilhao-Concreto-Editorial.jpg',
        mimeType: 'image/jpeg',
        bytes: imgArch,
        description: 'Ensaio arquitetônico do pavilhão de concreto junto ao espelho d’água.',
        tags: ['editorial', 'arquitetura'],
        starred: true,
        createdAt: now - 1000 * 60 * 60 * 18,
        updatedAt: now - 1000 * 60 * 60 * 2,
        lastViewedAt: now - 1000 * 60 * 20,
      })
    : null;

  const fWork = imgWork
    ? await storeEncodedFile({
        ownerId: demoId,
        folderId: fldFotos.id,
        name: 'Estudio-Luz-Natural.jpg',
        mimeType: 'image/jpeg',
        bytes: imgWork,
        description: 'Mesa de criação com iluminação natural de janela.',
        tags: ['estudio', 'foto'],
        starred: false,
        createdAt: now - 1000 * 60 * 60 * 36,
        updatedAt: now - 1000 * 60 * 60 * 6,
        lastViewedAt: now - 1000 * 60 * 90,
      })
    : null;

  const fNature = imgNature
    ? await storeEncodedFile({
        ownerId: demoId,
        folderId: fldFotos.id,
        name: 'Serra-Alvorada-Lago.jpg',
        mimeType: 'image/jpeg',
        bytes: imgNature,
        description: 'Montanhas com neblina ao amanhecer sobre o lago alpino.',
        tags: ['paisagem', 'campanha'],
        starred: true,
        createdAt: now - 1000 * 60 * 60 * 48,
        updatedAt: now - 1000 * 60 * 60 * 14,
      })
    : null;

  const readmeContent = `# Guia do Projeto — Pappo Cloud 2026

## Resumo executivo
Este espaço mantém todos os arquivos convertidos internamente em pacotes íntegros (PAPPO-CODE-V1) dentro do cofre privado da sua conta.

## Como funciona na prática
1. Você envia qualquer foto, PDF, vídeo, áudio, planilha ou documento.
2. O sistema lê e preserva o conteúdo como código interno verificado com checksum FNV-1a e SHA-256.
3. No uso diário, você vê sempre o arquivo real pronto para visualizar e baixar — sem telas técnicas.
4. Ao compartilhar um link, você escolhe se a pessoa pode **somente visualizar** ou **visualizar e baixar**, e acompanha quem acessou, a data e o horário exato.

## Próximos marcos
- [x] Personalização de pastas com cor, ícone e cor do ícone
- [x] Sete modos de grade e visualização fluida
- [x] Registro detalhado de visualizações e downloads por link
- [ ] Revisão final da campanha Serra Azul
`;

  const fGuide = await storeEncodedFile({
    ownerId: demoId,
    folderId: null,
    name: 'Guia-Campanha-2026.md',
    mimeType: 'text/markdown',
    bytes: new TextEncoder().encode(readmeContent),
    description: 'Checklist completo e diretrizes do lançamento trimestral.',
    tags: ['guia', '2026'],
    starred: true,
    createdAt: now - 1000 * 60 * 60 * 24,
    updatedAt: now - 1000 * 60 * 45,
    lastViewedAt: now - 1000 * 60 * 15,
  });

  const csvContent = [
    'Mês,Receita (R$),Despesas (R$),Resultado (R$),Status',
    'Janeiro,42800,18400,24400,Concluído',
    'Fevereiro,46250,19100,27150,Concluído',
    'Março,51900,21300,30600,Concluído',
    'Abril,48700,20200,28500,Em revisão',
  ].join('\n');

  const fCsv = await storeEncodedFile({
    ownerId: demoId,
    folderId: fldFinanceiro.id,
    name: 'Resumo-Financeiro-Q1.csv',
    mimeType: 'text/csv',
    bytes: new TextEncoder().encode(csvContent),
    description: 'Fechamento consolidado do primeiro trimestre.',
    tags: ['financeiro', 'q1'],
    createdAt: now - 1000 * 60 * 60 * 70,
    updatedAt: now - 1000 * 60 * 60 * 10,
  });

  const tokensJson = JSON.stringify(
    {
      brand: 'Pappo Cloud',
      typography: { display: 'Plus Jakarta Sans', mono: 'JetBrains Mono' },
      palette: {
        canvasLight: '#F7F8FA',
        canvasDark: '#0B0F17',
        accentPrimary: '#2563EB',
        accentSuccess: '#059669',
      },
      radius: { card: 14, control: 10 },
    },
    null,
    2
  );

  await storeEncodedFile({
    ownerId: demoId,
    folderId: fldIdentidade.id,
    name: 'tokens-identidade.json',
    mimeType: 'application/json',
    bytes: new TextEncoder().encode(tokensJson),
    description: 'Definições de cores, tipografia e raios de interface.',
    tags: ['design', 'tokens'],
    createdAt: now - 1000 * 60 * 60 * 50,
    updatedAt: now - 1000 * 60 * 60 * 8,
  });

  // Create demo share links + realistic access audit logs
  const share1: CloudShareRecord = {
    id: genId('shr'),
    token: crypto.randomBytes(16).toString('hex'),
    fileId: fArch ? fArch.id : fGuide.id,
    fileName: fArch ? fArch.name : fGuide.name,
    fileCategory: fArch ? fArch.category : fGuide.category,
    fileMimeType: fArch ? fArch.mimeType : fGuide.mimeType,
    fileSizeBytes: fArch ? fArch.sizeBytes : fGuide.sizeBytes,
    ownerId: demoId,
    label: 'Aprovação Diretoria — Editorial',
    recipientHint: 'Equipe de Arte',
    accessLevel: 'view',
    active: true,
    expiresAt: now + 1000 * 60 * 60 * 24 * 14,
    maxViews: 50,
    viewsCount: 2,
    downloadsCount: 0,
    lastAccessedAt: now - 1000 * 60 * 32,
    lastViewerName: 'Rafael Mendes',
    createdAt: now - 1000 * 60 * 60 * 20,
    updatedAt: now - 1000 * 60 * 32,
  };

  const share2: CloudShareRecord = {
    id: genId('shr'),
    token: crypto.randomBytes(16).toString('hex'),
    fileId: fGuide.id,
    fileName: fGuide.name,
    fileCategory: fGuide.category,
    fileMimeType: fGuide.mimeType,
    fileSizeBytes: fGuide.sizeBytes,
    ownerId: demoId,
    label: 'Link do Cliente — Guia 2026',
    recipientHint: 'Agência Norte',
    accessLevel: 'download',
    active: true,
    expiresAt: null,
    maxViews: null,
    viewsCount: 1,
    downloadsCount: 1,
    lastAccessedAt: now - 1000 * 60 * 60 * 4,
    lastViewerName: 'Camila Ferreira',
    createdAt: now - 1000 * 60 * 60 * 22,
    updatedAt: now - 1000 * 60 * 60 * 4,
  };

  const share3: CloudShareRecord = {
    id: genId('shr'),
    token: crypto.randomBytes(16).toString('hex'),
    fileId: fWork ? fWork.id : fCsv.id,
    fileName: fWork ? fWork.name : fCsv.name,
    fileCategory: fWork ? fWork.category : fCsv.category,
    fileMimeType: fWork ? fWork.mimeType : fCsv.mimeType,
    fileSizeBytes: fWork ? fWork.sizeBytes : fCsv.sizeBytes,
    ownerId: demoId,
    label: 'Prévia Estúdio — Somente leitura',
    recipientHint: 'Produtora Sol',
    accessLevel: 'view',
    active: true,
    expiresAt: now + 1000 * 60 * 60 * 24 * 7,
    maxViews: 20,
    viewsCount: 1,
    downloadsCount: 0,
    lastAccessedAt: now - 1000 * 60 * 60 * 9,
    lastViewerName: 'João Pedro Silva',
    createdAt: now - 1000 * 60 * 60 * 28,
    updatedAt: now - 1000 * 60 * 60 * 9,
  };

  db.shares.push(share1, share2, share3);

  db.accessLogs.push(
    {
      id: genId('log'),
      shareId: share1.id,
      fileId: share1.fileId,
      fileName: share1.fileName,
      ownerId: demoId,
      viewerName: 'Rafael Mendes',
      viewerEmail: 'rafael.mendes@studio.br',
      action: 'view',
      deviceLabel: 'macOS · Safari',
      accessedAt: now - 1000 * 60 * 32,
    },
    {
      id: genId('log'),
      shareId: share1.id,
      fileId: share1.fileId,
      fileName: share1.fileName,
      ownerId: demoId,
      viewerName: 'Beatriz Oliveira',
      viewerEmail: 'beatriz@arte.br',
      action: 'view',
      deviceLabel: 'iPhone · Safari (Celular)',
      accessedAt: now - 1000 * 60 * 115,
    },
    {
      id: genId('log'),
      shareId: share2.id,
      fileId: share2.fileId,
      fileName: share2.fileName,
      ownerId: demoId,
      viewerName: 'Camila Ferreira',
      viewerEmail: 'camila@agencianorte.br',
      action: 'download',
      deviceLabel: 'Windows · Chrome',
      accessedAt: now - 1000 * 60 * 60 * 4,
    },
    {
      id: genId('log'),
      shareId: share2.id,
      fileId: share2.fileId,
      fileName: share2.fileName,
      ownerId: demoId,
      viewerName: 'Camila Ferreira',
      viewerEmail: 'camila@agencianorte.br',
      action: 'view',
      deviceLabel: 'Windows · Chrome',
      accessedAt: now - 1000 * 60 * 60 * 4 - 120_000,
    },
    {
      id: genId('log'),
      shareId: share3.id,
      fileId: share3.fileId,
      fileName: share3.fileName,
      ownerId: demoId,
      viewerName: 'João Pedro Silva',
      viewerEmail: '',
      action: 'view',
      deviceLabel: 'Android · Chrome (Celular)',
      accessedAt: now - 1000 * 60 * 60 * 9,
    }
  );

  saveDatabase();
  // keep referenced lint clean
  void fNature;
  void fldAudio;
  return user;
}

function getOwnerOverview(user: StoredUser) {
  const folders = db.folders.filter((f) => f.ownerId === user.id);
  const files = db.files.filter((f) => f.ownerId === user.id);
  const shares = db.shares
    .filter((s) => s.ownerId === user.id)
    .sort((a, b) => b.createdAt - a.createdAt);
  const accessLogs = db.accessLogs
    .filter((l) => l.ownerId === user.id)
    .sort((a, b) => b.accessedAt - a.accessedAt)
    .slice(0, 300);

  return {
    ok: true,
    folders,
    files,
    shares,
    accessLogs,
    summary: computeStorageSummary(files, folders, shares, accessLogs, user.quotaBytes),
  };
}

function sanitizeAvatarDataUrl(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const trimmed = input.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('/src/assets/images/')) return trimmed;
  if (/^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(trimmed)) {
    if (trimmed.length > 650_000) return null; // ~450 KB cap
    return trimmed;
  }
  return null;
}

function sanitizePreferences(raw: Partial<UserPreferences>, current: UserPreferences): UserPreferences {
  const themes = ['light', 'dark', 'amoled', 'system'];
  const densities = ['compact', 'standard', 'comfortable'];
  const fonts = ['jakarta', 'dm', 'mono', 'system'];
  const cornerStyles = ['sharp', 'soft', 'rounded'];
  const surfaceStyles = ['clean', 'dots', 'grid', 'gradient'];
  const folderStyles = ['tinted', 'solid', 'minimal'];
  const folderSizes = ['compact', 'standard', 'large'];
  const fileThumbRatios = ['landscape', 'square', 'compact'];
  const viewModes = [
    'grid-compact',
    'grid-standard',
    'grid-large',
    'list-detailed',
    'list-compact',
    'gallery',
    'columns',
  ];
  const sortFields = ['name', 'updatedAt', 'sizeBytes', 'category'];
  const sortDirs = ['asc', 'desc'];
  const shareStyles = ['minimal', 'card', 'immersive'];
  const shareAccessLevels = ['view', 'download'];

  const hexOk = (v: unknown) => typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v);

  return {
    theme: themes.includes(String(raw.theme)) ? (raw.theme as UserPreferences['theme']) : current.theme,
    accentColor: hexOk(raw.accentColor) ? String(raw.accentColor) : current.accentColor,
    density: densities.includes(String(raw.density)) ? (raw.density as UserPreferences['density']) : current.density,
    fontChoice: fonts.includes(String(raw.fontChoice)) ? (raw.fontChoice as UserPreferences['fontChoice']) : current.fontChoice,
    cornerStyle: cornerStyles.includes(String(raw.cornerStyle))
      ? (raw.cornerStyle as UserPreferences['cornerStyle'])
      : current.cornerStyle,
    surfaceStyle: surfaceStyles.includes(String(raw.surfaceStyle))
      ? (raw.surfaceStyle as UserPreferences['surfaceStyle'])
      : current.surfaceStyle,
    glassEffects:
      typeof raw.glassEffects === 'boolean' ? raw.glassEffects : current.glassEffects,
    reducedMotion:
      typeof raw.reducedMotion === 'boolean' ? raw.reducedMotion : current.reducedMotion,
    folderStyle: folderStyles.includes(String(raw.folderStyle))
      ? (raw.folderStyle as UserPreferences['folderStyle'])
      : current.folderStyle,
    folderSize: folderSizes.includes(String(raw.folderSize))
      ? (raw.folderSize as UserPreferences['folderSize'])
      : current.folderSize,
    showFolderCounts:
      typeof raw.showFolderCounts === 'boolean' ? raw.showFolderCounts : current.showFolderCounts,
    showFolderStar:
      typeof raw.showFolderStar === 'boolean' ? raw.showFolderStar : current.showFolderStar,
    defaultViewMode: viewModes.includes(String(raw.defaultViewMode))
      ? (raw.defaultViewMode as UserPreferences['defaultViewMode'])
      : current.defaultViewMode,
    defaultSortField: sortFields.includes(String(raw.defaultSortField))
      ? (raw.defaultSortField as UserPreferences['defaultSortField'])
      : current.defaultSortField,
    defaultSortDirection: sortDirs.includes(String(raw.defaultSortDirection))
      ? (raw.defaultSortDirection as UserPreferences['defaultSortDirection'])
      : current.defaultSortDirection,
    fileThumbRatio: fileThumbRatios.includes(String(raw.fileThumbRatio))
      ? (raw.fileThumbRatio as UserPreferences['fileThumbRatio'])
      : current.fileThumbRatio,
    showFileExtensions:
      typeof raw.showFileExtensions === 'boolean' ? raw.showFileExtensions : current.showFileExtensions,
    showFileDate:
      typeof raw.showFileDate === 'boolean' ? raw.showFileDate : current.showFileDate,
    showFileSize:
      typeof raw.showFileSize === 'boolean' ? raw.showFileSize : current.showFileSize,
    showFileCategoryBadge:
      typeof raw.showFileCategoryBadge === 'boolean'
        ? raw.showFileCategoryBadge
        : current.showFileCategoryBadge,
    showCodeIntegrityBadge:
      typeof raw.showCodeIntegrityBadge === 'boolean'
        ? raw.showCodeIntegrityBadge
        : current.showCodeIntegrityBadge,
    compactSidebar:
      typeof raw.compactSidebar === 'boolean' ? raw.compactSidebar : current.compactSidebar,
    confirmBeforeDelete:
      typeof raw.confirmBeforeDelete === 'boolean'
        ? raw.confirmBeforeDelete
        : current.confirmBeforeDelete,
    rememberLastFolder:
      typeof raw.rememberLastFolder === 'boolean' ? raw.rememberLastFolder : current.rememberLastFolder,
    defaultShareStyle: shareStyles.includes(String(raw.defaultShareStyle))
      ? (raw.defaultShareStyle as UserPreferences['defaultShareStyle'])
      : current.defaultShareStyle,
    defaultShareAccess: shareAccessLevels.includes(String(raw.defaultShareAccess))
      ? (raw.defaultShareAccess as UserPreferences['defaultShareAccess'])
      : current.defaultShareAccess,
    defaultShareHours:
      typeof raw.defaultShareHours === 'number' && Number.isFinite(raw.defaultShareHours) && raw.defaultShareHours >= 0
        ? Math.min(8760, Math.round(raw.defaultShareHours))
        : current.defaultShareHours,
    defaultRequireVisitorName:
      typeof raw.defaultRequireVisitorName === 'boolean'
        ? raw.defaultRequireVisitorName
        : current.defaultRequireVisitorName,
    defaultShareWelcome:
      typeof raw.defaultShareWelcome === 'string'
        ? raw.defaultShareWelcome.trim().slice(0, 220)
        : current.defaultShareWelcome,
  };
}

function sendDecodedFileResponse(
  res: Response,
  bytes: Uint8Array,
  fileName: string,
  mimeType: string,
  download: boolean
): void {
  const safeName = (fileName || 'arquivo').replace(/[\r\n"\\]/g, '_');
  const encodedName = encodeURIComponent(safeName);
  const cleanMime = (mimeType || 'application/octet-stream').split(';')[0].trim().toLowerCase();

  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');

  if (!download && isDangerousInlineMime(cleanMime)) {
    res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'");
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodedName}`);
    res.send(Buffer.from(bytes));
    return;
  }

  if (download || (!isSafeInlineMime(cleanMime) && !cleanMime.startsWith('text/') && cleanMime !== 'application/json')) {
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodedName}`);
    res.send(Buffer.from(bytes));
    return;
  }

  res.setHeader('Content-Type', cleanMime.startsWith('text/') ? `${cleanMime}; charset=utf-8` : cleanMime);
  res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodedName}`);
  res.send(Buffer.from(bytes));
}

async function startServer(): Promise<void> {
  ensureDirs();
  const app = express();
  app.set('trust proxy', 1);

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.use(express.json({ limit: '38mb' }));

  // --- AUTH ---
  app.post('/api/auth/register', async (req, res) => {
    const name = String(req.body?.name || '').trim().slice(0, 80);
    const handle = sanitizeHandle(String(req.body?.handle || ''));
    const password = String(req.body?.password || '');

    if (!name || !handle || handle.length < 3) {
      res.status(400).json({ ok: false, error: 'Informe um nome e um @usuário com pelo menos 3 caracteres.' });
      return;
    }
    if (password.length > 256) {
      res.status(400).json({ ok: false, error: 'A senha excede o limite máximo permitido.' });
      return;
    }
    const pwdCheck = validateStrongPassword(password);
    if (!pwdCheck.ok) {
      res.status(400).json({ ok: false, error: `Senha fraca. Falta: ${pwdCheck.unmet.join(', ')}.` });
      return;
    }
    if (db.users.some((u) => u.handle === handle)) {
      res.status(409).json({ ok: false, error: 'Esse @usuário já está em uso. Escolha outro.' });
      return;
    }

    const { hash, salt } = hashPassword(password);
    const user: StoredUser = {
      id: genId('usr'),
      appId: `PC-${new Date().getFullYear()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
      name,
      handle,
      bio: 'Espaço privado na Pappo Cloud.',
      avatarUrl: '',
      accentColor: '#2563EB',
      quotaBytes: DEFAULT_QUOTA_BYTES,
      joinedAt: Date.now(),
      preferences: { ...DEFAULT_PREFERENCES },
      passwordHash: hash,
      passwordSalt: salt,
    };

    db.users.push(user);

    // Create 3 starter customizable folders for a clean first experience
    const now = Date.now();
    const starters = [
      { name: 'Documentos', color: '#2563EB', iconName: 'FileText', iconColor: '#FFFFFF', desc: 'Textos, contratos e arquivos do dia a dia.' },
      { name: 'Fotos & Mídia', color: '#059669', iconName: 'Camera', iconColor: '#FFFFFF', desc: 'Imagens, vídeos e áudios preservados.' },
      { name: 'Projetos', color: '#7C3AED', iconName: 'Briefcase', iconColor: '#FFFFFF', desc: 'Pastas de trabalho e entregas organizadas.' },
    ];
    for (const s of starters) {
      db.folders.push({
        id: genId('fld'),
        ownerId: user.id,
        parentId: null,
        name: s.name,
        color: s.color,
        iconName: s.iconName,
        iconColor: s.iconColor,
        description: s.desc,
        starred: false,
        trashedAt: null,
        createdAt: now,
        updatedAt: now,
      });
    }

    const token = createSession(req, res, user.id);
    res.status(201).json({ ok: true, token, user: publicUser(user) });
  });

  app.post('/api/auth/login', (req, res) => {
    const handle = sanitizeHandle(String(req.body?.handle || ''));
    const password = String(req.body?.password || '');

    if (!handle || !password) {
      res.status(400).json({ ok: false, error: 'Preencha seu @usuário e senha.' });
      return;
    }
    if (password.length > 256) {
      res.status(401).json({ ok: false, error: 'Usuário ou senha incorretos.' });
      return;
    }

    const user = db.users.find((u) => u.handle === handle && !u.isDemo);
    if (!user || !verifyPassword(password, user.passwordHash, user.passwordSalt)) {
      res.status(401).json({ ok: false, error: 'Usuário ou senha incorretos.' });
      return;
    }

    const token = createSession(req, res, user.id);
    res.json({ ok: true, token, user: publicUser(user) });
  });

  app.post('/api/auth/demo', async (req, res) => {
    try {
      const demoUser = await ensureDemoAccountSeeded();
      const token = createSession(req, res, demoUser.id);
      res.json({ ok: true, token, user: publicUser(demoUser) });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Falha ao iniciar espaço de demonstração.',
      });
    }
  });

  app.post('/api/auth/logout', (req: AuthedRequest, res) => {
    const { token } = extractToken(req);
    if (token) {
      const tHash = hashToken(token);
      db.sessions = db.sessions.filter((s) => s.tokenHash !== tHash);
      saveDatabase();
    }
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  app.get('/api/auth/session', (req, res) => {
    const { token } = extractToken(req);
    if (!token) {
      res.json({ ok: true, user: null });
      return;
    }
    const tHash = hashToken(token);
    const now = Date.now();
    const session = db.sessions.find((s) => s.tokenHash === tHash && s.expiresAt > now);
    if (!session) {
      res.json({ ok: true, user: null });
      return;
    }
    const user = db.users.find((u) => u.id === session.userId);
    res.json({ ok: true, user: user ? publicUser(user) : null });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
    res.json({ ok: true, user: publicUser(req.user!) });
  });

  app.patch('/api/account/profile', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    if (typeof req.body?.name === 'string') {
      const name = req.body.name.trim().slice(0, 80);
      if (name.length >= 2) user.name = name;
    }
    if (typeof req.body?.bio === 'string') {
      user.bio = req.body.bio.trim().slice(0, 260);
    }
    if (typeof req.body?.accentColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(req.body.accentColor)) {
      user.accentColor = req.body.accentColor;
      user.preferences = { ...user.preferences, accentColor: req.body.accentColor };
    }
    if (req.body?.avatarUrl !== undefined) {
      const safeAvatar = sanitizeAvatarDataUrl(req.body.avatarUrl);
      if (safeAvatar === null) {
        res.status(400).json({ ok: false, error: 'Imagem de perfil inválida ou muito grande (máx. 450 KB).' });
        return;
      }
      user.avatarUrl = safeAvatar;
    }
    saveDatabase();
    res.json({ ok: true, user: publicUser(user) });
  });

  app.patch('/api/account/preferences', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    user.preferences = sanitizePreferences(req.body || {}, {
      ...DEFAULT_PREFERENCES,
      ...(user.preferences || {}),
    });
    if (user.preferences.accentColor) {
      user.accentColor = user.preferences.accentColor;
    }
    saveDatabase();
    res.json({ ok: true, user: publicUser(user) });
  });

  // --- OVERVIEW ---
  app.get('/api/cloud/overview', requireAuth, (req: AuthedRequest, res) => {
    res.json(getOwnerOverview(req.user!));
  });

  // --- FOLDERS ---
  app.post('/api/cloud/folders', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const name = String(req.body?.name || '').trim().slice(0, 100);
    if (!name) {
      res.status(400).json({ ok: false, error: 'Informe um nome para a pasta.' });
      return;
    }
    const parentId = req.body?.parentId ? String(req.body.parentId) : null;
    if (parentId && !db.folders.some((f) => f.id === parentId && f.ownerId === user.id)) {
      res.status(404).json({ ok: false, error: 'Pasta superior não encontrada.' });
      return;
    }
    const color =
      typeof req.body?.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(req.body.color)
        ? req.body.color
        : '#2563EB';
    const iconName =
      typeof req.body?.iconName === 'string' && /^[A-Za-z0-9]{1,48}$/.test(req.body.iconName)
        ? req.body.iconName
        : 'Folder';
    const iconColor =
      typeof req.body?.iconColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(req.body.iconColor)
        ? req.body.iconColor
        : '#FFFFFF';

    const now = Date.now();
    const folder: CloudFolder = {
      id: genId('fld'),
      ownerId: user.id,
      parentId,
      name,
      color,
      iconName,
      iconColor,
      description: String(req.body?.description || '').trim().slice(0, 260),
      starred: Boolean(req.body?.starred),
      trashedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    db.folders.push(folder);
    saveDatabase();
    res.status(201).json({ ok: true, folder });
  });

  app.patch('/api/cloud/folders/:id', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const folder = db.folders.find((f) => f.id === req.params.id && f.ownerId === user.id);
    if (!folder) {
      res.status(404).json({ ok: false, error: 'Pasta não encontrada.' });
      return;
    }
    if (typeof req.body?.name === 'string') {
      const name = req.body.name.trim().slice(0, 100);
      if (name) folder.name = name;
    }
    if (typeof req.body?.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(req.body.color)) {
      folder.color = req.body.color;
    }
    if (typeof req.body?.iconName === 'string' && /^[A-Za-z0-9]{1,48}$/.test(req.body.iconName)) {
      folder.iconName = req.body.iconName;
    }
    if (typeof req.body?.iconColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(req.body.iconColor)) {
      folder.iconColor = req.body.iconColor;
    }
    if (typeof req.body?.description === 'string') {
      folder.description = req.body.description.trim().slice(0, 260);
    }
    if (typeof req.body?.starred === 'boolean') {
      folder.starred = req.body.starred;
    }
    if (req.body?.parentId !== undefined) {
      const nextParent = req.body.parentId ? String(req.body.parentId) : null;
      if (nextParent === folder.id) {
        res.status(400).json({ ok: false, error: 'Não é possível mover a pasta para dentro dela mesma.' });
        return;
      }
      if (nextParent && !db.folders.some((f) => f.id === nextParent && f.ownerId === user.id)) {
        res.status(404).json({ ok: false, error: 'Pasta de destino não encontrada.' });
        return;
      }
      folder.parentId = nextParent;
    }
    if (typeof req.body?.trashed === 'boolean') {
      folder.trashedAt = req.body.trashed ? Date.now() : null;
    }
    folder.updatedAt = Date.now();
    saveDatabase();
    res.json({ ok: true, folder });
  });

  app.delete('/api/cloud/folders/:id', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const root = db.folders.find((f) => f.id === req.params.id && f.ownerId === user.id);
    if (!root) {
      res.status(404).json({ ok: false, error: 'Pasta não encontrada.' });
      return;
    }
    // Gather folder and all descendants
    const ids = new Set<string>([root.id]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const f of db.folders) {
        if (f.ownerId === user.id && f.parentId && ids.has(f.parentId) && !ids.has(f.id)) {
          ids.add(f.id);
          changed = true;
        }
      }
    }
    const filesToDelete = db.files.filter(
      (f) => f.ownerId === user.id && f.folderId && ids.has(f.folderId)
    );
    const deletedFileIds = new Set(filesToDelete.map((f) => f.id));
    for (const file of filesToDelete) {
      removeVaultPacket(user.id, file.id);
    }
    db.files = db.files.filter((f) => !deletedFileIds.has(f.id));
    db.shares = db.shares.filter((s) => !deletedFileIds.has(s.fileId));
    db.accessLogs = db.accessLogs.filter((l) => !deletedFileIds.has(l.fileId));
    db.folders = db.folders.filter((f) => !ids.has(f.id));
    saveDatabase();
    res.json({ ok: true, deletedFolders: ids.size, deletedFiles: deletedFileIds.size });
  });

  // --- FILES ---
  app.post('/api/cloud/files/upload', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const user = req.user!;
      const name = String(req.body?.name || '').trim().slice(0, 180);
      const mimeType = String(req.body?.mimeType || 'application/octet-stream').trim().slice(0, 120);
      const base64Data = String(req.body?.base64Data || '');
      const folderId = req.body?.folderId ? String(req.body.folderId) : null;
      const description = String(req.body?.description || '').trim().slice(0, 400);
      const tags = Array.isArray(req.body?.tags) ? req.body.tags : [];

      if (!name || !base64Data) {
        res.status(400).json({ ok: false, error: 'Arquivo inválido ou vazio.' });
        return;
      }
      if (folderId && !db.folders.some((f) => f.id === folderId && f.ownerId === user.id)) {
        res.status(404).json({ ok: false, error: 'Pasta de destino não encontrada.' });
        return;
      }

      const rawBuf = Buffer.from(base64Data, 'base64');
      if (rawBuf.byteLength > MAX_DECODED_BYTES) {
        res.status(413).json({ ok: false, error: 'Arquivo excede o limite de 25 MB.' });
        return;
      }

      const currentUsed = db.files
        .filter((f) => f.ownerId === user.id)
        .reduce((sum, f) => sum + f.sizeBytes, 0);
      if (currentUsed + rawBuf.byteLength > user.quotaBytes) {
        res.status(413).json({ ok: false, error: 'Espaço insuficiente na sua nuvem.' });
        return;
      }

      const fileRecord = await storeEncodedFile({
        ownerId: user.id,
        folderId,
        name,
        mimeType,
        bytes: new Uint8Array(rawBuf),
        description,
        tags,
      });

      saveDatabase();
      res.status(201).json({ ok: true, file: fileRecord });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Erro ao preservar arquivo no cofre.',
      });
    }
  });

  app.post('/api/cloud/notes', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const user = req.user!;
      const title = String(req.body?.title || 'Nova nota').trim().slice(0, 140);
      const format = req.body?.format === 'md' ? 'md' : 'txt';
      const content = String(req.body?.content || '');
      const folderId = req.body?.folderId ? String(req.body.folderId) : null;
      const starred = Boolean(req.body?.starred);
      const rawTags: unknown[] = Array.isArray(req.body?.tags) ? req.body.tags : [];
      const tags = Array.from(
        new Set(
          rawTags
            .map((t) => String(t || '').trim().replace(/^#+/, '').slice(0, 28))
            .filter(Boolean)
        )
      ).slice(0, 12);

      if (folderId && !db.folders.some((f) => f.id === folderId && f.ownerId === user.id)) {
        res.status(404).json({ ok: false, error: 'Pasta não encontrada.' });
        return;
      }
      const cleanName = title.endsWith(`.${format}`) ? title : `${title}.${format}`;
      const mime = format === 'md' ? 'text/markdown' : 'text/plain';
      const bytes = new TextEncoder().encode(content);
      const fileRecord = await storeEncodedFile({
        ownerId: user.id,
        folderId,
        name: cleanName,
        mimeType: mime,
        bytes,
        tags,
        starred,
        description: String(req.body?.description || 'Nota criada na Pappo Cloud').slice(0, 260),
      });
      saveDatabase();
      res.status(201).json({ ok: true, file: fileRecord });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Erro ao criar nota.',
      });
    }
  });

  app.put('/api/cloud/files/:id/content', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const user = req.user!;
      const file = db.files.find((f) => f.id === req.params.id && f.ownerId === user.id);
      if (!file) {
        res.status(404).json({ ok: false, error: 'Arquivo não encontrado.' });
        return;
      }
      const content = String(req.body?.content ?? '');
      const bytes = new TextEncoder().encode(content);
      const { packet, summary } = await encodeBytesToCodePacket(bytes, file.name, file.mimeType);
      writeVaultPacket(user.id, file.id, packet);

      file.sizeBytes = bytes.byteLength;
      file.encodedLength = summary.encodedLength;
      file.codec = summary.codec;
      file.checksumFnv1a = summary.checksum;
      file.sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
      file.chunkCount = summary.chunkCount;
      file.textPreview = buildTextPreview(bytes, file.mimeType, file.name);
      file.updatedAt = Date.now();
      saveDatabase();
      res.json({ ok: true, file });
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Erro ao salvar.' });
    }
  });

  app.get('/api/cloud/files/:id/raw', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const user = req.user!;
      const file = db.files.find((f) => f.id === req.params.id && f.ownerId === user.id);
      if (!file) {
        res.status(404).json({ ok: false, error: 'Arquivo não encontrado.' });
        return;
      }
      const packet = readVaultPacket(user.id, file.id);
      const decoded = await decodeCodePacket(packet);
      const isDownload = req.query.download === '1';

      if (!isDownload) {
        file.lastViewedAt = Date.now();
        saveDatabase();
      }
      sendDecodedFileResponse(res, decoded.bytes, file.name, file.mimeType, isDownload);
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Não foi possível reconstruir o arquivo.',
      });
    }
  });

  app.get('/api/cloud/files/:id/integrity', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const user = req.user!;
      const file = db.files.find((f) => f.id === req.params.id && f.ownerId === user.id);
      if (!file) {
        res.status(404).json({ ok: false, error: 'Arquivo não encontrado.' });
        return;
      }
      const packet = readVaultPacket(user.id, file.id);
      const decoded = await decodeCodePacket(packet);
      res.json({
        ok: true,
        integrity: {
          verified: true,
          version: decoded.version,
          codec: decoded.codec,
          checksumFnv1a: decoded.checksum,
          sha256: file.sha256,
          originalSize: decoded.originalSize,
          encodedLength: decoded.encodedLength,
          chunkCount: decoded.chunkCount,
          compressionRatio: decoded.compressionRatio,
          packetPreviewHeader: packet.slice(0, 140),
        },
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Falha na verificação de integridade.',
      });
    }
  });

  app.patch('/api/cloud/files/:id', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const file = db.files.find((f) => f.id === req.params.id && f.ownerId === user.id);
    if (!file) {
      res.status(404).json({ ok: false, error: 'Arquivo não encontrado.' });
      return;
    }
    if (typeof req.body?.name === 'string') {
      const name = req.body.name.trim().slice(0, 180);
      if (name) {
        file.name = name;
        file.extension = extractExtension(name);
        file.category = classifyFileCategory(file.mimeType, name);
      }
    }
    if (typeof req.body?.description === 'string') {
      file.description = req.body.description.trim().slice(0, 400);
    }
    if (Array.isArray(req.body?.tags)) {
      file.tags = req.body.tags
        .map((t: unknown) => String(t).trim().slice(0, 28))
        .filter(Boolean)
        .slice(0, 8);
    }
    if (typeof req.body?.starred === 'boolean') {
      file.starred = req.body.starred;
    }
    if (req.body?.folderId !== undefined) {
      const nextFolder = req.body.folderId ? String(req.body.folderId) : null;
      if (nextFolder && !db.folders.some((f) => f.id === nextFolder && f.ownerId === user.id)) {
        res.status(404).json({ ok: false, error: 'Pasta de destino não encontrada.' });
        return;
      }
      file.folderId = nextFolder;
    }
    if (typeof req.body?.trashed === 'boolean') {
      file.trashedAt = req.body.trashed ? Date.now() : null;
    }
    file.updatedAt = Date.now();
    // keep share fileName synced
    for (const share of db.shares) {
      if (share.fileId === file.id && share.ownerId === user.id) {
        share.fileName = file.name;
      }
    }
    saveDatabase();
    res.json({ ok: true, file });
  });

  app.post('/api/cloud/files/:id/duplicate', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const user = req.user!;
      const source = db.files.find((f) => f.id === req.params.id && f.ownerId === user.id);
      if (!source) {
        res.status(404).json({ ok: false, error: 'Arquivo não encontrado.' });
        return;
      }
      const packet = readVaultPacket(user.id, source.id);
      const copyId = genId('fil');
      writeVaultPacket(user.id, copyId, packet);
      const now = Date.now();
      const copyName = source.extension
        ? `${source.name.slice(0, -(source.extension.length + 1))} (cópia).${source.extension}`
        : `${source.name} (cópia)`;
      const copy: CloudFile = {
        ...source,
        id: copyId,
        name: copyName,
        createdAt: now,
        updatedAt: now,
        lastViewedAt: null,
        trashedAt: null,
      };
      db.files.push(copy);
      saveDatabase();
      res.status(201).json({ ok: true, file: copy });
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Erro ao duplicar.' });
    }
  });

  app.delete('/api/cloud/files/:id', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const idx = db.files.findIndex((f) => f.id === req.params.id && f.ownerId === user.id);
    if (idx === -1) {
      res.status(404).json({ ok: false, error: 'Arquivo não encontrado.' });
      return;
    }
    const [removed] = db.files.splice(idx, 1);
    removeVaultPacket(user.id, removed.id);
    db.shares = db.shares.filter((s) => s.fileId !== removed.id);
    db.accessLogs = db.accessLogs.filter((l) => l.fileId !== removed.id);
    saveDatabase();
    res.json({ ok: true });
  });

  app.post('/api/cloud/trash/empty', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const trashedFiles = db.files.filter((f) => f.ownerId === user.id && f.trashedAt !== null);
    const trashedIds = new Set(trashedFiles.map((f) => f.id));
    for (const file of trashedFiles) {
      removeVaultPacket(user.id, file.id);
    }
    db.files = db.files.filter((f) => !trashedIds.has(f.id));
    db.folders = db.folders.filter((f) => !(f.ownerId === user.id && f.trashedAt !== null));
    db.shares = db.shares.filter((s) => !trashedIds.has(s.fileId));
    db.accessLogs = db.accessLogs.filter((l) => !trashedIds.has(l.fileId));
    saveDatabase();
    res.json({ ok: true, deletedFiles: trashedIds.size });
  });

  app.post('/api/cloud/bulk', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const action = String(req.body?.action || '');
    const fileIds: string[] = Array.isArray(req.body?.fileIds) ? req.body.fileIds.map(String) : [];
    const folderIds: string[] = Array.isArray(req.body?.folderIds) ? req.body.folderIds.map(String) : [];
    const targetFolderId = req.body?.targetFolderId ? String(req.body.targetFolderId) : null;
    const now = Date.now();

    if (action === 'move' && targetFolderId) {
      if (!db.folders.some((f) => f.id === targetFolderId && f.ownerId === user.id)) {
        res.status(404).json({ ok: false, error: 'Pasta de destino não encontrada.' });
        return;
      }
    }

    for (const file of db.files) {
      if (file.ownerId !== user.id || !fileIds.includes(file.id)) continue;
      if (action === 'trash') file.trashedAt = now;
      else if (action === 'restore') file.trashedAt = null;
      else if (action === 'star') file.starred = true;
      else if (action === 'unstar') file.starred = false;
      else if (action === 'move') file.folderId = targetFolderId;
      file.updatedAt = now;
    }

    for (const folder of db.folders) {
      if (folder.ownerId !== user.id || !folderIds.includes(folder.id)) continue;
      if (action === 'trash') folder.trashedAt = now;
      else if (action === 'restore') folder.trashedAt = null;
      else if (action === 'star') folder.starred = true;
      else if (action === 'unstar') folder.starred = false;
      else if (action === 'move' && targetFolderId !== folder.id) folder.parentId = targetFolderId;
      folder.updatedAt = now;
    }

    if (action === 'delete') {
      const removedIds = new Set<string>();
      for (const id of fileIds) {
        const f = db.files.find((x) => x.id === id && x.ownerId === user.id);
        if (f) {
          removeVaultPacket(user.id, f.id);
          removedIds.add(f.id);
        }
      }
      db.files = db.files.filter((f) => !removedIds.has(f.id));
      db.shares = db.shares.filter((s) => !removedIds.has(s.fileId));
      db.folders = db.folders.filter((f) => !(f.ownerId === user.id && folderIds.includes(f.id)));
    }

    saveDatabase();
    res.json({ ok: true });
  });

  // --- SHARES & ACCESS LOGS (OWNER) ---
  app.post('/api/cloud/shares', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const fileId = String(req.body?.fileId || '');
    const file = db.files.find((f) => f.id === fileId && f.ownerId === user.id && f.trashedAt === null);
    if (!file) {
      res.status(404).json({ ok: false, error: 'Arquivo não encontrado.' });
      return;
    }
    const accessLevel = req.body?.accessLevel === 'download' ? 'download' : 'view';
    const userPrefs = { ...DEFAULT_PREFERENCES, ...(user.preferences || {}) };
    const validStyles = ['minimal', 'card', 'immersive'];
    const stylePreset = validStyles.includes(String(req.body?.stylePreset))
      ? (req.body.stylePreset as CloudShareRecord['stylePreset'])
      : userPrefs.defaultShareStyle;
    const accentColor =
      typeof req.body?.accentColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(req.body.accentColor)
        ? req.body.accentColor
        : userPrefs.accentColor || user.accentColor;
    const welcomeMessage =
      typeof req.body?.welcomeMessage === 'string'
        ? req.body.welcomeMessage.trim().slice(0, 220)
        : userPrefs.defaultShareWelcome;
    const requireVisitorName =
      typeof req.body?.requireVisitorName === 'boolean'
        ? req.body.requireVisitorName
        : userPrefs.defaultRequireVisitorName;

    const now = Date.now();
    let expiresAt: number | null = null;
    if (typeof req.body?.expiresAt === 'number' && Number.isFinite(req.body.expiresAt) && req.body.expiresAt > now) {
      expiresAt = Math.round(req.body.expiresAt);
    } else if (req.body?.expiresAt === null) {
      expiresAt = null;
    } else {
      const expiresInHours = Number(req.body?.expiresInHours || 0);
      expiresAt = expiresInHours > 0 ? now + expiresInHours * 3600_000 : null;
    }

    const maxViewsRaw = req.body?.maxViews;
    const maxViews =
      maxViewsRaw !== null && maxViewsRaw !== undefined && Number(maxViewsRaw) > 0
        ? Math.min(10000, Math.floor(Number(maxViewsRaw)))
        : null;

    const share: CloudShareRecord = {
      id: genId('shr'),
      token: crypto.randomBytes(16).toString('hex'),
      fileId: file.id,
      fileName: file.name,
      fileCategory: file.category,
      fileMimeType: file.mimeType,
      fileSizeBytes: file.sizeBytes,
      ownerId: user.id,
      label: String(req.body?.label || `Link de ${file.name}`).trim().slice(0, 120),
      recipientHint: String(req.body?.recipientHint || '').trim().slice(0, 120),
      allowedRecipients: normalizeRecipientList(req.body?.allowedRecipients),
      accessLevel,
      stylePreset,
      accentColor,
      welcomeMessage,
      requireVisitorName,
      active: true,
      expiresAt,
      maxViews,
      viewsCount: 0,
      downloadsCount: 0,
      lastAccessedAt: null,
      lastViewerName: null,
      createdAt: now,
      updatedAt: now,
    };

    db.shares.unshift(share);
    saveDatabase();
    res.status(201).json({ ok: true, share });
  });

  app.patch('/api/cloud/shares/:id', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const share = db.shares.find((s) => s.id === req.params.id && s.ownerId === user.id);
    if (!share) {
      res.status(404).json({ ok: false, error: 'Link não encontrado.' });
      return;
    }
    if (req.body?.accessLevel === 'view' || req.body?.accessLevel === 'download') {
      share.accessLevel = req.body.accessLevel;
    }
    if (['minimal', 'card', 'immersive'].includes(String(req.body?.stylePreset))) {
      share.stylePreset = req.body.stylePreset as CloudShareRecord['stylePreset'];
    }
    if (typeof req.body?.accentColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(req.body.accentColor)) {
      share.accentColor = req.body.accentColor;
    }
    if (typeof req.body?.welcomeMessage === 'string') {
      share.welcomeMessage = req.body.welcomeMessage.trim().slice(0, 220);
    }
    if (typeof req.body?.requireVisitorName === 'boolean') {
      share.requireVisitorName = req.body.requireVisitorName;
    }
    if (typeof req.body?.active === 'boolean') {
      share.active = req.body.active;
    }
    if (typeof req.body?.label === 'string') {
      share.label = req.body.label.trim().slice(0, 120) || share.label;
    }
    if (typeof req.body?.recipientHint === 'string') {
      share.recipientHint = req.body.recipientHint.trim().slice(0, 120);
    }
    if (req.body?.allowedRecipients !== undefined) {
      share.allowedRecipients = normalizeRecipientList(req.body.allowedRecipients);
    }
    if (req.body?.expiresAt !== undefined) {
      if (req.body.expiresAt === null) {
        share.expiresAt = null;
      } else if (typeof req.body.expiresAt === 'number' && Number.isFinite(req.body.expiresAt)) {
        share.expiresAt = Math.round(req.body.expiresAt);
      }
    } else if (req.body?.expiresInHours !== undefined) {
      const hours = Number(req.body.expiresInHours || 0);
      share.expiresAt = hours > 0 ? Date.now() + hours * 3600_000 : null;
    }
    if (req.body?.maxViews !== undefined) {
      const val = req.body.maxViews;
      share.maxViews = val && Number(val) > 0 ? Math.min(10000, Math.floor(Number(val))) : null;
    }
    share.updatedAt = Date.now();
    saveDatabase();
    res.json({ ok: true, share });
  });

  app.delete('/api/cloud/shares/:id', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const idx = db.shares.findIndex((s) => s.id === req.params.id && s.ownerId === user.id);
    if (idx === -1) {
      res.status(404).json({ ok: false, error: 'Link não encontrado.' });
      return;
    }
    const [removed] = db.shares.splice(idx, 1);
    db.accessLogs = db.accessLogs.filter((l) => l.shareId !== removed.id);
    saveDatabase();
    res.json({ ok: true });
  });

  // --- PUBLIC SHARE RECIPIENT ---
  app.get('/api/public/share/:token', (req, res) => {
    const token = String(req.params.token || '');
    const share = db.shares.find((s) => s.token === token);
    if (!share) {
      res.status(404).json({ ok: false, error: 'Link de compartilhamento não encontrado.' });
      return;
    }
    const access = isShareAccessible(share);
    if (!access.ok) {
      res.status(403).json({ ok: false, error: access.reason });
      return;
    }
    const file = db.files.find((f) => f.id === share.fileId && f.trashedAt === null);
    const owner = db.users.find((u) => u.id === share.ownerId);
    if (!file || !owner) {
      res.status(404).json({ ok: false, error: 'Este arquivo não está mais disponível.' });
      return;
    }

    const ownerPrefs = { ...DEFAULT_PREFERENCES, ...(owner.preferences || {}) };
    res.json({
      ok: true,
      share: {
        token: share.token,
        label: share.label,
        accessLevel: share.accessLevel,
        stylePreset: share.stylePreset || ownerPrefs.defaultShareStyle || 'card',
        accentColor: share.accentColor || ownerPrefs.accentColor || owner.accentColor || '#2563EB',
        welcomeMessage:
          share.welcomeMessage !== undefined
            ? share.welcomeMessage
            : ownerPrefs.defaultShareWelcome || '',
        requireVisitorName:
          share.requireVisitorName !== undefined
            ? share.requireVisitorName
            : ownerPrefs.defaultRequireVisitorName,
        restrictedAccess: Boolean(share.allowedRecipients && share.allowedRecipients.length > 0),
        active: share.active,
        expiresAt: share.expiresAt,
        maxViews: share.maxViews,
        viewsCount: share.viewsCount,
        downloadsCount: share.downloadsCount,
        ownerName: owner.name,
        ownerHandle: owner.handle,
        ownerAvatarUrl: owner.avatarUrl,
      },
      file: {
        id: file.id,
        name: file.name,
        mimeType: file.mimeType,
        category: file.category,
        extension: file.extension,
        sizeBytes: file.sizeBytes,
        description: file.description,
        updatedAt: file.updatedAt,
        checksumFnv1a: file.checksumFnv1a,
        codeVersion: file.codeVersion,
        textPreview: file.textPreview,
      },
    });
  });

  app.post('/api/public/share/:token/access', (req, res) => {
    const token = String(req.params.token || '');
    const share = db.shares.find((s) => s.token === token);
    if (!share) {
      res.status(404).json({ ok: false, error: 'Link não encontrado.' });
      return;
    }
    const action = req.body?.action === 'download' ? 'download' : 'view';
    const access = isShareAccessible(share);
    if (!access.ok) {
      res.status(403).json({ ok: false, error: access.reason });
      return;
    }
    if (action === 'download' && share.accessLevel !== 'download') {
      res.status(403).json({ ok: false, error: 'Este link permite somente visualização.' });
      return;
    }

    const viewerName = String(req.body?.viewerName || 'Visitante').trim().slice(0, 80) || 'Visitante';
    const viewerEmail = String(req.body?.viewerEmail || '').trim().slice(0, 120);
    const authedUser = getAuthedUserOptional(req);
    const isOwner = authedUser?.id === share.ownerId;
    const isRestricted = Boolean(share.allowedRecipients && share.allowedRecipients.length > 0);

    if (isRestricted && !isOwner) {
      const candidates = [
        viewerEmail,
        viewerName,
        authedUser?.handle || '',
        authedUser?.name || '',
      ];
      if (!isRecipientAllowed(share.allowedRecipients, candidates)) {
        res.status(403).json({
          ok: false,
          error:
            'Acesso restrito. Este arquivo só pode ser aberto por pessoas permitidas pelo proprietário.',
        });
        return;
      }
    }

    const now = Date.now();

    const log: ShareAccessLog = {
      id: genId('log'),
      shareId: share.id,
      fileId: share.fileId,
      fileName: share.fileName,
      ownerId: share.ownerId,
      viewerName,
      viewerEmail,
      action,
      deviceLabel: detectDeviceLabel(String(req.headers['user-agent'] || '')),
      accessedAt: now,
    };

    db.accessLogs.unshift(log);
    if (action === 'download') share.downloadsCount += 1;
    else share.viewsCount += 1;
    share.lastAccessedAt = now;
    share.lastViewerName = viewerName;
    share.updatedAt = now;
    saveDatabase();

    res.status(201).json({
      ok: true,
      logId: log.id,
      accessedAt: log.accessedAt,
      grantToken: signShareGrant(share.token),
    });
  });

  app.get('/api/public/share/:token/file', async (req, res) => {
    try {
      const token = String(req.params.token || '');
      const share = db.shares.find((s) => s.token === token);
      if (!share) {
        res.status(404).json({ ok: false, error: 'Link não encontrado.' });
        return;
      }
      const access = isShareAccessible(share);
      if (!access.ok) {
        res.status(403).json({ ok: false, error: access.reason });
        return;
      }
      const isDownload = req.query.download === '1';
      if (isDownload && share.accessLevel !== 'download') {
        res.status(403).json({ ok: false, error: 'Download desabilitado pelo proprietário.' });
        return;
      }
      if (share.allowedRecipients && share.allowedRecipients.length > 0) {
        const authedUser = getAuthedUserOptional(req);
        const isOwner = authedUser?.id === share.ownerId;
        const grant = String(req.query.grant || '');
        if (!isOwner && !verifyShareGrant(share.token, grant)) {
          res.status(403).json({
            ok: false,
            error: 'Autorização necessária para acessar este arquivo restrito.',
          });
          return;
        }
      }
      const file = db.files.find((f) => f.id === share.fileId && f.trashedAt === null);
      if (!file) {
        res.status(404).json({ ok: false, error: 'Arquivo não encontrado.' });
        return;
      }
      const packet = readVaultPacket(file.ownerId, file.id);
      const decoded = await decodeCodePacket(packet);
      sendDecodedFileResponse(res, decoded.bytes, file.name, file.mimeType, isDownload);
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Erro ao reconstruir arquivo compartilhado.',
      });
    }
  });

  // --- API 404 GUARD ---
  app.use('/api', (_req, res) => {
    res.status(404).json({ ok: false, error: 'Rota da API não encontrada.' });
  });

  // --- VITE / STATIC ---
  const isProd = process.env.NODE_ENV === 'production' && fs.existsSync(path.resolve(process.cwd(), 'dist', 'index.html'));
  if (!isProd) {
    // Vite 8 still injects a ws://localhost:24678 connection in @vite/client even when
    // hmr: false and ws: false are passed in middlewareMode. Serve a lightweight
    // WebSocket-free client shim preserving style injection and HMR context APIs.
    app.get('/@vite/client', (_req, res) => {
      res.type('application/javascript').send(`
const sheetsMap = new Map();
let lastInsertedStyle;
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    if (!lastInsertedStyle) {
      document.head.appendChild(style);
      setTimeout(() => { lastInsertedStyle = undefined; }, 0);
    } else {
      lastInsertedStyle.insertAdjacentElement('afterend', style);
    }
    lastInsertedStyle = style;
    sheetsMap.set(id, style);
  } else {
    style.textContent = content;
  }
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    style.remove();
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url, queryToInject) {
  if (!url || (url[0] !== '.' && url[0] !== '/')) return url;
  const pathname = url.replace(/[?#].*$/, '');
  const { search, hash } = new URL(url, 'http://vite.dev');
  return pathname + '?' + queryToInject + (search ? '&' + search.slice(1) : '') + (hash || '');
}
export class ErrorOverlay extends HTMLElement {}
`);
    });
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Pappo Cloud ativo em http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Falha ao iniciar servidor Pappo Cloud:', err);
  process.exit(1);
});
