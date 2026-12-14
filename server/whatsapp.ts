import fs from 'fs';
import path from 'path';
import QRCode from 'qrcode';
import type { WASocket } from 'baileys';
import {
  clampAutoSendIntervalSec,
  formatAlgerianWhatsAppPhone,
  formatWhatsAppJid,
} from '../src/shared/rules';
import { SchoolStore } from './store';

const dynamicImport = new Function('m', 'return import(m)') as <T>(m: string) => Promise<T>;

export type WhatsAppConnectionStatus = 'disconnected' | 'connecting' | 'qr' | 'connected';

export interface WhatsAppPublicState {
  status: WhatsAppConnectionStatus;
  qrDataUrl: string | null;
  connectedNumber: string | null;
  autoSendEnabled: boolean;
  intervalSeconds: number;
  lastError: string | null;
}

type BaileysModule = typeof import('baileys');

const silentLogger = {
  level: 'silent',
  trace: () => {},
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
  fatal: () => {},
  child: () => silentLogger,
};

const MAX_RECONNECT_ATTEMPTS = 12;

function isTransientConnectionError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err || '')).toLowerCase();
  return (
    msg.includes('connection closed') ||
    msg.includes('timed out') ||
    msg.includes('timeout') ||
    msg.includes('not open') ||
    msg.includes('websocket') ||
    msg.includes('stream errored') ||
    msg.includes('restart required')
  );
}

export class WhatsAppAutoSender {
  private sock: WASocket | null = null;
  private status: WhatsAppConnectionStatus = 'disconnected';
  private qrDataUrl: string | null = null;
  private connectedNumber: string | null = null;
  private lastError: string | null = null;
  private autoSendEnabled = true;
  private intervalSeconds = 12;
  private workerTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempts = 0;
  private sendingNow = false;
  private manualDisconnect = false;
  private readonly authDir: string;
  private readonly loadBaileys: () => Promise<BaileysModule>;

  constructor(
    private readonly store: SchoolStore,
    baseDataDir: string,
    private readonly onStateChange: () => void,
    private readonly onMessageUpdated: () => void,
    baileysLoader?: () => Promise<BaileysModule>
  ) {
    this.authDir = path.join(baseDataDir, 'whatsapp-auth');
    this.loadBaileys = baileysLoader ?? (() => dynamicImport<BaileysModule>('baileys'));
    this.loadSavedConfig();

    // Auto-resume only if credentials were already paired previously
    const credsPath = path.join(this.authDir, 'creds.json');
    if (fs.existsSync(credsPath)) {
      this.connect().catch(() => {});
    }
  }

  private loadSavedConfig() {
    const autoRow = this.store.db
      .prepare("SELECT value FROM app_meta WHERE key = 'waAutoSend'")
      .get() as { value: string } | undefined;
    const intRow = this.store.db
      .prepare("SELECT value FROM app_meta WHERE key = 'waIntervalSec'")
      .get() as { value: string } | undefined;

    // Default to enabled unless explicitly turned off ('0'), so pairing works automatically out of the box
    this.autoSendEnabled = autoRow ? autoRow.value === '1' : true;
    this.intervalSeconds = clampAutoSendIntervalSec(Number(intRow?.value || 12));
  }

  getState(): WhatsAppPublicState {
    return {
      status: this.status,
      qrDataUrl: this.qrDataUrl,
      connectedNumber: this.connectedNumber,
      autoSendEnabled: this.autoSendEnabled,
      intervalSeconds: this.intervalSeconds,
      lastError: this.lastError,
    };
  }

  setAutoSendConfig(enabled: boolean, intervalSeconds: number): WhatsAppPublicState {
    this.autoSendEnabled = Boolean(enabled);
    this.intervalSeconds = clampAutoSendIntervalSec(intervalSeconds);
    this.store.db
      .prepare(
        "INSERT INTO app_meta (key, value) VALUES ('waAutoSend', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
      )
      .run(this.autoSendEnabled ? '1' : '0');
    this.store.db
      .prepare(
        "INSERT INTO app_meta (key, value) VALUES ('waIntervalSec', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
      )
      .run(String(this.intervalSeconds));

    if (this.autoSendEnabled) {
      this.scheduleNextTick(300);
    } else if (this.workerTimer) {
      clearTimeout(this.workerTimer);
      this.workerTimer = null;
    }
    this.onStateChange();
    return this.getState();
  }

  private clearReconnectTimer() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private scheduleReconnect(delayMs: number, errorNote: string | null) {
    this.clearReconnectTimer();
    if (this.manualDisconnect) return;
    this.status = 'connecting';
    this.lastError = errorNote;
    this.onStateChange();
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.manualDisconnect) {
        this.connect().catch(() => {});
      }
    }, delayMs);
    this.reconnectTimer.unref();
  }

  async connect(): Promise<void> {
    if (this.status === 'connected' || this.sock) {
      return;
    }

    this.clearReconnectTimer();
    this.manualDisconnect = false;
    this.status = 'connecting';
    this.qrDataUrl = null;
    this.onStateChange();

    try {
      if (!fs.existsSync(this.authDir)) {
        fs.mkdirSync(this.authDir, { recursive: true });
      }

      const {
        default: makeWASocket,
        Browsers,
        DisconnectReason,
        fetchLatestBaileysVersion,
        makeCacheableSignalKeyStore,
        useMultiFileAuthState,
      } = await this.loadBaileys();

      const { state, saveCreds } = await useMultiFileAuthState(this.authDir);
      let version: [number, number, number] | undefined;
      try {
        const latest = await fetchLatestBaileysVersion();
        version = latest.version;
      } catch {
        // Fallback to Baileys default bundled version when offline/restricted
      }

      const authKeys =
        typeof makeCacheableSignalKeyStore === 'function'
          ? makeCacheableSignalKeyStore(state.keys, silentLogger as never)
          : state.keys;

      const sock = makeWASocket({
        ...(version ? { version } : {}),
        auth: {
          creds: state.creds,
          keys: authKeys,
        },
        logger: silentLogger as never,
        browser: Browsers?.windows ? Browsers.windows('Desktop') : ['Windows', 'Desktop', '10.0.22631'],
        syncFullHistory: false,
        markOnlineOnConnect: false,
        printQRInTerminal: false,
      });

      this.sock = sock;

      sock.ev.on('creds.update', saveCreds);

      sock.ev.on('connection.update', async (update) => {
        const { connection, lastDisconnect, qr } = update;

        if (qr) {
          this.status = 'qr';
          this.lastError = null;
          try {
            this.qrDataUrl = await QRCode.toDataURL(qr, { width: 260, margin: 2 });
          } catch {
            this.qrDataUrl = null;
          }
          this.onStateChange();
        }

        if (connection === 'open') {
          this.reconnectAttempts = 0;
          this.status = 'connected';
          this.qrDataUrl = null;
          this.lastError = null;
          const rawId = sock.user?.id || '';
          this.connectedNumber = rawId.split(':')[0] || null;
          this.onStateChange();
          this.scheduleNextTick(400);
        }

        if (connection === 'close') {
          if (this.workerTimer) {
            clearTimeout(this.workerTimer);
            this.workerTimer = null;
          }

          const statusCode = (
            lastDisconnect?.error as { output?: { statusCode?: number } } | undefined
          )?.output?.statusCode;
          const isLoggedOut = statusCode === DisconnectReason.loggedOut;
          const isForbidden = statusCode === DisconnectReason.forbidden;
          const isReplaced = statusCode === DisconnectReason.connectionReplaced;
          const isRestartRequired = statusCode === DisconnectReason.restartRequired;

          this.sock = null;
          this.qrDataUrl = null;

          if (this.manualDisconnect || isLoggedOut || isForbidden || isReplaced) {
            this.status = 'disconnected';
            this.connectedNumber = null;
            this.reconnectAttempts = 0;
            if (isLoggedOut) {
              this.lastError = 'تم تسجيل الخروج من واتساب — أعد مسح رمز QR للربط';
              if (fs.existsSync(this.authDir)) {
                fs.rmSync(this.authDir, { recursive: true, force: true });
              }
            } else if (isReplaced) {
              this.lastError = 'تم فتح جلسة واتساب من جهاز آخر — أعد الربط هنا';
            } else if (isForbidden) {
              this.lastError = 'تم تقييد جلسة واتساب — أعد الربط برمز QR';
            }
            this.onStateChange();
            return;
          }

          if (isRestartRequired) {
            // WhatsApp always requests a restart right after scanning QR to finalize pairing
            this.scheduleReconnect(800, null);
            return;
          }

          this.reconnectAttempts += 1;
          if (this.reconnectAttempts <= MAX_RECONNECT_ATTEMPTS) {
            const backoffMs = Math.min(
              30000,
              Math.round(2500 * Math.pow(1.45, this.reconnectAttempts - 1))
            );
            this.scheduleReconnect(
              backoffMs,
              'انقطع الاتصال مؤقتاً — جارٍ إعادة الاتصال التلقائي بواتساب…'
            );
          } else {
            this.status = 'disconnected';
            this.lastError = 'تعذر استعادة الاتصال بواتساب — اضغط تفعيل الربط للمحاولة من جديد';
            this.onStateChange();
          }
        }
      });
    } catch (err) {
      this.sock = null;
      this.status = 'disconnected';
      this.lastError = err instanceof Error ? err.message : 'تعذر بدء ربط واتساب';
      this.onStateChange();
    }
  }

  async disconnect(): Promise<void> {
    this.manualDisconnect = true;
    this.clearReconnectTimer();
    this.reconnectAttempts = 0;
    if (this.workerTimer) {
      clearTimeout(this.workerTimer);
      this.workerTimer = null;
    }
    try {
      await this.sock?.logout();
    } catch {
      try {
        this.sock?.end(undefined);
      } catch {
        // ignore
      }
    }
    this.sock = null;
    this.status = 'disconnected';
    this.qrDataUrl = null;
    this.connectedNumber = null;
    this.lastError = null;
    if (fs.existsSync(this.authDir)) {
      fs.rmSync(this.authDir, { recursive: true, force: true });
    }
    this.onStateChange();
  }

  private async resolveTargetJid(phone: string): Promise<string> {
    const fallbackJid = formatWhatsAppJid(phone);
    const intlDigits = formatAlgerianWhatsAppPhone(phone).replace(/\D/g, '');
    if (!this.sock || typeof this.sock.onWhatsApp !== 'function' || !intlDigits) {
      return fallbackJid;
    }

    try {
      const results = await this.sock.onWhatsApp(intlDigits);
      if (Array.isArray(results) && results.length > 0) {
        const first = results[0];
        if (first && first.exists === false) {
          throw new Error(`الرقم ${phone} غير مسجل على واتساب`);
        }
        if (first?.jid) {
          return first.jid;
        }
      }
    } catch (err) {
      if (err instanceof Error && err.message.includes('غير مسجل على واتساب')) {
        throw err;
      }
      // If lookup timed out / network hiccup, fallback cleanly to direct JID
    }
    return fallbackJid;
  }

  async sendMessageById(messageId: number): Promise<void> {
    if (this.status !== 'connected' || !this.sock) {
      throw new Error('واتساب التلقائي غير متصل حاليا');
    }
    const msg = this.store.getMessageById(messageId);
    if (!msg) {
      throw new Error('الرسالة غير موجودة');
    }

    let jid: string;
    try {
      jid = await this.resolveTargetJid(msg.parentPhone);
    } catch (err) {
      this.store.updateMessageStatus(msg.id, 'failed');
      this.lastError = err instanceof Error ? err.message : 'رقم الهاتف غير صالح لواتساب';
      this.onMessageUpdated();
      this.onStateChange();
      throw err;
    }

    try {
      await this.sock.sendMessage(jid, { text: msg.body });
      this.store.updateMessageStatus(msg.id, 'sent');
      this.lastError = null;
      this.onMessageUpdated();
    } catch (err) {
      if (isTransientConnectionError(err)) {
        // Keep message pending so reconnect automatically completes delivery
        this.lastError = 'انقطع الاتصال أثناء الإرسال — ستُعاد المحاولة تلقائياً';
        this.onStateChange();
        throw err;
      }
      this.store.updateMessageStatus(msg.id, 'failed');
      this.lastError = err instanceof Error ? err.message : 'تعذر إرسال الرسالة عبر واتساب';
      this.onMessageUpdated();
      this.onStateChange();
      throw err;
    }
  }

  notifyNewQueuedMessages() {
    if (this.status === 'connected' && this.autoSendEnabled && !this.workerTimer && !this.sendingNow) {
      this.scheduleNextTick(350);
    }
  }

  sendAllPendingNow(): { pendingCount: number } {
    if (this.status !== 'connected' || !this.sock) {
      throw new Error('واتساب التلقائي غير متصل حاليا — اربطه أولاً');
    }
    const pendingCount = this.store.getPendingMessagesCount();
    if (pendingCount > 0 && !this.sendingNow) {
      if (this.workerTimer) {
        clearTimeout(this.workerTimer);
        this.workerTimer = null;
      }
      this.workerTimer = setTimeout(() => {
        this.workerTimer = null;
        this.processNext(true).catch(() => {});
      }, 150);
      this.workerTimer.unref();
    }
    return { pendingCount };
  }

  retryFailedMessages(): { requeued: number } {
    const requeued = this.store.requeueFailedMessages();
    if (requeued > 0) {
      this.onMessageUpdated();
      if (this.status === 'connected') {
        this.scheduleNextTick(300);
      }
    }
    return { requeued };
  }

  private scheduleNextTick(delayMs?: number) {
    if (this.workerTimer) {
      clearTimeout(this.workerTimer);
      this.workerTimer = null;
    }
    if (this.status !== 'connected' || !this.autoSendEnabled) {
      return;
    }
    const wait = delayMs ?? this.intervalSeconds * 1000;
    this.workerTimer = setTimeout(() => {
      this.workerTimer = null;
      this.processNext().catch(() => {});
    }, wait);
    this.workerTimer.unref();
  }

  private async processNext(forceSingleFlush = false) {
    if (
      this.sendingNow ||
      this.status !== 'connected' ||
      !this.sock ||
      (!this.autoSendEnabled && !forceSingleFlush)
    ) {
      return;
    }
    const nextMsg = this.store.getOldestPendingMessage();
    if (!nextMsg) {
      return;
    }

    this.sendingNow = true;
    try {
      await this.sendMessageById(nextMsg.id);
    } catch {
      // failed or transient state already recorded; continue loop after safe interval
    } finally {
      this.sendingNow = false;
      if (this.status === 'connected' && this.store.getOldestPendingMessage()) {
        if (this.autoSendEnabled) {
          this.scheduleNextTick();
        } else if (forceSingleFlush) {
          this.workerTimer = setTimeout(() => {
            this.workerTimer = null;
            this.processNext(true).catch(() => {});
          }, this.intervalSeconds * 1000);
          this.workerTimer.unref();
        }
      }
    }
  }

  async close() {
    this.manualDisconnect = true;
    this.clearReconnectTimer();
    if (this.workerTimer) {
      clearTimeout(this.workerTimer);
      this.workerTimer = null;
    }
    try {
      this.sock?.end(undefined);
    } catch {
      // ignore
    }
    this.sock = null;
  }
}
