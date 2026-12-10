import { OfflineQueuedScan } from '../shared/types';

export const LOGO_PATH = '/src/assets/images/school_logo_1796653439964.jpg';
export const SCANNER_BANNER_PATH = '/src/assets/images/scanner_banner_1796653442707.jpg';

// In-memory session token (never persisted in localStorage per security guidelines)
let activeToken: string | null = null;

// Observer device pairing credentials (device identity only)
const OBSERVER_CONFIG_KEY = 'edifice_observer_device_v1';
const OFFLINE_QUEUE_KEY = 'edifice_offline_scan_queue_v1';
const OFFLINE_MUTATIONS_KEY = 'edifice_offline_mutations_v1';
const API_CACHE_PREFIX = 'edifice_api_cache_v1:';

export interface OfflineQueuedMutation {
  id: string;
  path: string;
  method: 'POST' | 'PATCH';
  body: unknown;
  label: string;
  queuedAt: string;
}

export interface ObserverDeviceConfig {
  serverUrl: string; // e.g. http://192.168.1.15:3000 or empty for same-origin
  deviceId: string;
  deviceToken: string;
  deviceName: string;
}

export function setAuthToken(token: string | null) {
  activeToken = token;
}

export function getAuthToken(): string | null {
  return activeToken;
}

export function getObserverDeviceConfig(): ObserverDeviceConfig | null {
  try {
    const raw = localStorage.getItem(OBSERVER_CONFIG_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as ObserverDeviceConfig;
  } catch {
    return null;
  }
}

export function saveObserverDeviceConfig(cfg: ObserverDeviceConfig | null) {
  if (!cfg) {
    localStorage.removeItem(OBSERVER_CONFIG_KEY);
    return;
  }
  localStorage.setItem(OBSERVER_CONFIG_KEY, JSON.stringify(cfg));
}

export function getOfflineQueue(): OfflineQueuedScan[] {
  try {
    const raw = localStorage.getItem(OFFLINE_QUEUE_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

export function enqueueOfflineScan(scan: OfflineQueuedScan): OfflineQueuedScan[] {
  const cur = getOfflineQueue();
  const next = [...cur, scan];
  localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(next));
  return next;
}

export function removeOfflineScan(clientMutationId: string): OfflineQueuedScan[] {
  const cur = getOfflineQueue();
  const next = cur.filter((item) => item.clientMutationId !== clientMutationId);
  localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(next));
  return next;
}

export function clearOfflineQueue() {
  localStorage.removeItem(OFFLINE_QUEUE_KEY);
}

export function getOfflineMutations(): OfflineQueuedMutation[] {
  try {
    const raw = localStorage.getItem(OFFLINE_MUTATIONS_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

export function enqueueOfflineMutation(item: OfflineQueuedMutation): OfflineQueuedMutation[] {
  const cur = getOfflineMutations();
  const next = [...cur, item];
  localStorage.setItem(OFFLINE_MUTATIONS_KEY, JSON.stringify(next));
  return next;
}

export function removeOfflineMutation(id: string): OfflineQueuedMutation[] {
  const cur = getOfflineMutations();
  const next = cur.filter((item) => item.id !== id);
  localStorage.setItem(OFFLINE_MUTATIONS_KEY, JSON.stringify(next));
  return next;
}

export function getTotalOfflineQueueCount(): number {
  return getOfflineQueue().length + getOfflineMutations().length;
}

export function getBaseUrl(): string {
  const obs = getObserverDeviceConfig();
  if (obs && obs.serverUrl) {
    return obs.serverUrl.replace(/\/+$/, '');
  }
  return '';
}

function writeCachedGet(cacheKey: string, data: unknown) {
  try {
    localStorage.setItem(cacheKey, JSON.stringify({ savedAt: Date.now(), data }));
  } catch {
    // ignore storage quota overflow
  }
}

function readCachedGet<T>(cacheKey: string): T | null {
  try {
    const raw = localStorage.getItem(cacheKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { data?: T };
    return parsed && 'data' in parsed ? (parsed.data as T) : null;
  } catch {
    return null;
  }
}

export function isNetworkError(err: unknown): boolean {
  if (!navigator.onLine) return true;
  if (err instanceof TypeError) return true;
  if (err instanceof Error && typeof (err as Error & { status?: number }).status === 'number') {
    return false;
  }
  return err instanceof Error && /network|fetch|offline|failed to fetch/i.test(err.message);
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {},
  customBaseUrl?: string
): Promise<T> {
  const base = customBaseUrl !== undefined ? customBaseUrl.replace(/\/+$/, '') : getBaseUrl();
  const method = (options.method || 'GET').toUpperCase();
  const cacheKey = `${API_CACHE_PREFIX}${base || 'local'}::${path}`;

  const headers = new Headers(options.headers || {});
  if (!headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (activeToken) {
    headers.set('Authorization', `Bearer ${activeToken}`);
  }
  const obs = getObserverDeviceConfig();
  if (obs) {
    headers.set('X-Device-Id', obs.deviceId);
    headers.set('X-Device-Token', obs.deviceToken);
  }

  if (method === 'GET' && !navigator.onLine) {
    const cached = readCachedGet<T>(cacheKey);
    if (cached !== null) {
      return cached;
    }
  }

  let res: Response;
  try {
    res = await fetch(`${base}${path}`, {
      ...options,
      headers,
    });
  } catch (fetchErr) {
    if (method === 'GET') {
      const cached = readCachedGet<T>(cacheKey);
      if (cached !== null) {
        return cached;
      }
    }
    throw fetchErr;
  }

  if (!res.ok) {
    let errMsg = 'حدث خطأ أثناء الاتصال بالخادم';
    try {
      const data = await res.json();
      if (data && typeof data.error === 'string') {
        errMsg = data.error;
      }
    } catch {
      // ignore json parse failure
    }
    const err = new Error(errMsg) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }

  const data = (await res.json()) as T;
  if (method === 'GET') {
    writeCachedGet(cacheKey, data);
  }
  return data;
}

export function openWhatsAppProtocol(url: string) {
  if (!url.startsWith('whatsapp://')) return;
  const desktop = (window as unknown as { edificeDesktop?: { openWhatsApp?: (u: string) => void } })
    .edificeDesktop;
  if (desktop?.openWhatsApp) {
    desktop.openWhatsApp(url);
    return;
  }
  // In standard web preview or browser without Electron, trigger protocol link safely without opening a blank browser tab
  const link = document.createElement('a');
  link.href = url;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

export interface EdificeDesktopBridge {
  isElectron?: boolean;
  openWhatsApp?: (url: string) => void;
  printPage?: () => Promise<boolean>;
  previewPdf?: () => Promise<boolean>;
  savePdf?: () => Promise<string | null>;
}

export function getDesktopBridge(): EdificeDesktopBridge | undefined {
  return (window as unknown as { edificeDesktop?: EdificeDesktopBridge }).edificeDesktop;
}

export async function triggerPrintPage(): Promise<void> {
  const desktop = getDesktopBridge();
  if (desktop?.printPage) {
    await desktop.printPage();
    return;
  }
  window.print();
}

export async function previewPrintPdf(): Promise<boolean> {
  const desktop = getDesktopBridge();
  if (desktop?.previewPdf) {
    return desktop.previewPdf();
  }
  return false;
}

export async function savePrintPdf(): Promise<string | null> {
  const desktop = getDesktopBridge();
  if (desktop?.savePdf) {
    return desktop.savePdf();
  }
  return null;
}

