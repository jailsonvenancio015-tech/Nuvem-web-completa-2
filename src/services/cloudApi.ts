import type {
  CloudFile,
  CloudFolder,
  CloudOverviewPayload,
  CloudShareRecord,
  CloudUserAccount,
  PublicSharePayload,
  ShareAccessLevel,
  UserPreferences,
} from '../types/cloud';

// Keep auth token strictly in JS memory for API calls (cookie mirrors session securely)
let memoryToken: string | null = null;

export function setAuthToken(token: string | null): void {
  memoryToken = token;
}

export function getAuthToken(): string | null {
  return memoryToken;
}

export interface SavedAccountMeta {
  handle: string;
  name: string;
  avatarUrl: string;
  accentColor: string;
  lastUsedAt: number;
}

const SAVED_ACCOUNTS_KEY = 'pappo_cloud_recent_accounts';

export function getSavedAccounts(): SavedAccountMeta[] {
  try {
    const raw = localStorage.getItem(SAVED_ACCOUNTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, 6) : [];
  } catch {
    return [];
  }
}

export function rememberAccountMeta(user: CloudUserAccount): void {
  if (user.isDemo) return;
  try {
    const existing = getSavedAccounts().filter((a) => a.handle !== user.handle);
    existing.unshift({
      handle: user.handle,
      name: user.name,
      avatarUrl: user.avatarUrl,
      accentColor: user.accentColor,
      lastUsedAt: Date.now(),
    });
    localStorage.setItem(SAVED_ACCOUNTS_KEY, JSON.stringify(existing.slice(0, 6)));
  } catch {
    // ignore storage quota
  }
}

export function removeSavedAccountMeta(handle: string): void {
  try {
    const next = getSavedAccounts().filter((a) => a.handle !== handle);
    localStorage.setItem(SAVED_ACCOUNTS_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
}

function buildHeaders(extra?: HeadersInit): Headers {
  const headers = new Headers(extra || {});
  headers.set('X-Requested-With', 'PappoCloud');
  if (memoryToken) {
    headers.set('Authorization', `Bearer ${memoryToken}`);
  }
  return headers;
}

async function apiJson<T>(url: string, init: RequestInit = {}): Promise<T> {
  const headers = buildHeaders(init.headers);
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const res = await fetch(url, {
    ...init,
    headers,
    credentials: 'include',
  });
  const data = await res.json().catch(() => ({ ok: false, error: 'Resposta inválida do servidor.' }));
  if (!res.ok || data.ok === false) {
    throw new Error(data.error || `Erro HTTP ${res.status}`);
  }
  return data as T;
}

// --- AUTH ---
export async function registerAccount(payload: { name: string; handle: string; password: string }) {
  const data = await apiJson<{ ok: true; token: string; user: CloudUserAccount }>('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  setAuthToken(data.token);
  rememberAccountMeta(data.user);
  return data.user;
}

export async function loginAccount(payload: { handle: string; password: string }) {
  const data = await apiJson<{ ok: true; token: string; user: CloudUserAccount }>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  setAuthToken(data.token);
  rememberAccountMeta(data.user);
  return data.user;
}

export async function enterDemoAccount() {
  const data = await apiJson<{ ok: true; token: string; user: CloudUserAccount }>('/api/auth/demo', {
    method: 'POST',
  });
  setAuthToken(data.token);
  return data.user;
}

export async function logoutAccount(): Promise<void> {
  try {
    await apiJson('/api/auth/logout', { method: 'POST' });
  } finally {
    setAuthToken(null);
  }
}

export async function fetchMe(): Promise<CloudUserAccount | null> {
  try {
    const data = await apiJson<{ ok: true; user: CloudUserAccount | null }>('/api/auth/session');
    return data.user;
  } catch {
    return null;
  }
}

export async function updateProfile(payload: Partial<Pick<CloudUserAccount, 'name' | 'bio' | 'avatarUrl' | 'accentColor'>>) {
  const data = await apiJson<{ ok: true; user: CloudUserAccount }>('/api/account/profile', {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
  rememberAccountMeta(data.user);
  return data.user;
}

export async function updatePreferences(prefs: Partial<UserPreferences>) {
  const data = await apiJson<{ ok: true; user: CloudUserAccount }>('/api/account/preferences', {
    method: 'PATCH',
    body: JSON.stringify(prefs),
  });
  return data.user;
}

// --- CLOUD DATA ---
export async function fetchOverview(): Promise<CloudOverviewPayload> {
  return apiJson<CloudOverviewPayload>('/api/cloud/overview');
}

export async function createFolder(payload: {
  name: string;
  parentId: string | null;
  color: string;
  iconName: string;
  iconColor: string;
  description?: string;
}) {
  const data = await apiJson<{ ok: true; folder: CloudFolder }>('/api/cloud/folders', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return data.folder;
}

export async function updateFolder(
  id: string,
  payload: Partial<{
    name: string;
    color: string;
    iconName: string;
    iconColor: string;
    description: string;
    starred: boolean;
    parentId: string | null;
    trashed: boolean;
  }>
) {
  const data = await apiJson<{ ok: true; folder: CloudFolder }>(`/api/cloud/folders/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
  return data.folder;
}

export async function deleteFolderPermanent(id: string) {
  return apiJson(`/api/cloud/folders/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function uploadCloudFile(
  file: File,
  folderId: string | null,
  onProgress?: (pct: number) => void
): Promise<CloudFile> {
  onProgress?.(10);
  const buffer = await file.arrayBuffer();
  onProgress?.(35);

  const bytes = new Uint8Array(buffer);
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  const base64Data = btoa(binary);
  onProgress?.(60);

  const data = await apiJson<{ ok: true; file: CloudFile }>('/api/cloud/files/upload', {
    method: 'POST',
    body: JSON.stringify({
      name: file.name,
      mimeType: file.type || 'application/octet-stream',
      base64Data,
      folderId,
    }),
  });
  onProgress?.(100);
  return data.file;
}

export async function createNote(payload: {
  title: string;
  format: 'md' | 'txt';
  content: string;
  folderId: string | null;
  description?: string;
  tags?: string[];
  starred?: boolean;
}) {
  const data = await apiJson<{ ok: true; file: CloudFile }>('/api/cloud/notes', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return data.file;
}

export async function updateFileContent(id: string, content: string) {
  const data = await apiJson<{ ok: true; file: CloudFile }>(
    `/api/cloud/files/${encodeURIComponent(id)}/content`,
    {
      method: 'PUT',
      body: JSON.stringify({ content }),
    }
  );
  invalidateFileBlobCache(id);
  return data.file;
}

export async function updateFileMeta(
  id: string,
  payload: Partial<{
    name: string;
    description: string;
    tags: string[];
    starred: boolean;
    folderId: string | null;
    trashed: boolean;
  }>
) {
  const data = await apiJson<{ ok: true; file: CloudFile }>(`/api/cloud/files/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
  return data.file;
}

export async function duplicateFile(id: string) {
  const data = await apiJson<{ ok: true; file: CloudFile }>(
    `/api/cloud/files/${encodeURIComponent(id)}/duplicate`,
    { method: 'POST' }
  );
  return data.file;
}

export async function deleteFilePermanent(id: string) {
  invalidateFileBlobCache(id);
  return apiJson(`/api/cloud/files/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function emptyTrash() {
  blobCache.clear();
  return apiJson<{ ok: true; deletedFiles: number }>('/api/cloud/trash/empty', { method: 'POST' });
}

export async function runBulkAction(payload: {
  action: 'trash' | 'restore' | 'star' | 'unstar' | 'move' | 'delete';
  fileIds: string[];
  folderIds: string[];
  targetFolderId?: string | null;
}) {
  return apiJson('/api/cloud/bulk', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export interface FileIntegrityInfo {
  verified: boolean;
  version: string;
  codec: 'b64' | 'gz64';
  checksumFnv1a: string;
  sha256: string;
  originalSize: number;
  encodedLength: number;
  chunkCount: number;
  compressionRatio: number;
  packetPreviewHeader: string;
}

export async function fetchFileIntegrity(id: string): Promise<FileIntegrityInfo> {
  const data = await apiJson<{ ok: true; integrity: FileIntegrityInfo }>(
    `/api/cloud/files/${encodeURIComponent(id)}/integrity`
  );
  return data.integrity;
}

const MAX_BLOB_CACHE = 24;
const blobCache = new Map<string, Blob>();
const inFlightBlobs = new Map<string, Promise<Blob>>();

export function invalidateFileBlobCache(id: string): void {
  blobCache.delete(id);
  inFlightBlobs.delete(id);
}

function storeCachedBlob(id: string, blob: Blob): void {
  // Keep memory footprint bounded (~<= 24 items, skip huge videos/archives > 8 MB)
  if (blob.size > 8 * 1024 * 1024) return;
  if (blobCache.has(id)) {
    blobCache.delete(id);
  } else if (blobCache.size >= MAX_BLOB_CACHE) {
    const oldestKey = blobCache.keys().next().value;
    if (oldestKey) blobCache.delete(oldestKey);
  }
  blobCache.set(id, blob);
}

export async function fetchFileBlob(id: string, download = false): Promise<Blob> {
  if (!download) {
    const cached = blobCache.get(id);
    if (cached) {
      // Refresh LRU position
      blobCache.delete(id);
      blobCache.set(id, cached);
      return cached;
    }
    const pending = inFlightBlobs.get(id);
    if (pending) return pending;
  }

  const req = (async () => {
    const headers = buildHeaders();
    const res = await fetch(
      `/api/cloud/files/${encodeURIComponent(id)}/raw${download ? '?download=1' : ''}`,
      {
        headers,
        credentials: 'include',
      }
    );
    if (!res.ok) {
      throw new Error('Não foi possível abrir o arquivo.');
    }
    const blob = await res.blob();
    if (!download) {
      storeCachedBlob(id, blob);
    }
    return blob;
  })();

  if (!download) {
    inFlightBlobs.set(id, req);
    req.finally(() => inFlightBlobs.delete(id));
  }
  return req;
}

export function prefetchFileBlob(id: string): void {
  if (blobCache.has(id) || inFlightBlobs.has(id)) return;
  void fetchFileBlob(id, false).catch(() => {
    // Best-effort prefetch; errors surface if the user explicitly opens the file
  });
}

export async function downloadOwnerFile(file: CloudFile): Promise<void> {
  const blob = await fetchFileBlob(file.id, true);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

// --- SHARES ---
export async function createShareLink(payload: {
  fileId: string;
  label: string;
  recipientHint?: string;
  allowedRecipients?: string[];
  accessLevel: ShareAccessLevel;
  stylePreset?: 'minimal' | 'card' | 'immersive';
  accentColor?: string;
  welcomeMessage?: string;
  requireVisitorName?: boolean;
  expiresInHours?: number;
  expiresAt?: number | null;
  maxViews?: number | null;
}) {
  const data = await apiJson<{ ok: true; share: CloudShareRecord }>('/api/cloud/shares', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return data.share;
}

export async function updateShareLink(
  id: string,
  payload: Partial<{
    accessLevel: ShareAccessLevel;
    stylePreset: 'minimal' | 'card' | 'immersive';
    accentColor: string;
    welcomeMessage: string;
    requireVisitorName: boolean;
    active: boolean;
    label: string;
    recipientHint: string;
    allowedRecipients: string[];
    expiresInHours: number;
    expiresAt: number | null;
    maxViews: number | null;
  }>
) {
  const data = await apiJson<{ ok: true; share: CloudShareRecord }>(
    `/api/cloud/shares/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }
  );
  return data.share;
}

export async function deleteShareLink(id: string) {
  return apiJson(`/api/cloud/shares/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

// --- PUBLIC SHARE ---
export async function fetchPublicShare(token: string): Promise<PublicSharePayload> {
  const res = await fetch(`/api/public/share/${encodeURIComponent(token)}`);
  const data = await res.json().catch(() => ({ ok: false, error: 'Erro ao carregar link.' }));
  if (!res.ok || data.ok === false) {
    throw new Error(data.error || 'Link indisponível.');
  }
  return data as PublicSharePayload;
}

export async function logPublicShareAccess(
  token: string,
  payload: { viewerName: string; viewerEmail?: string; action: 'view' | 'download' }
) {
  const res = await fetch(`/api/public/share/${encodeURIComponent(token)}/access`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({ ok: false }));
  if (!res.ok || data.ok === false) {
    throw new Error(data.error || 'Acesso negado.');
  }
  return data as { ok: true; logId: string; accessedAt: number; grantToken?: string };
}

export async function fetchPublicShareBlob(
  token: string,
  download = false,
  grantToken?: string
): Promise<Blob> {
  const params = new URLSearchParams();
  if (download) params.set('download', '1');
  if (grantToken) params.set('grant', grantToken);
  const qs = params.toString();
  const res = await fetch(
    `/api/public/share/${encodeURIComponent(token)}/file${qs ? `?${qs}` : ''}`
  );
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: 'Não foi possível carregar o arquivo.' }));
    throw new Error(err.error || 'Não foi possível carregar o arquivo.');
  }
  return res.blob();
}
