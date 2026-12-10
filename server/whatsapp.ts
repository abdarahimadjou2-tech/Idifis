import fs from 'fs';
import path from 'path';
import QRCode from 'qrcode';
import type { WASocket } from 'baileys';
import { clampAutoSendIntervalSec, formatWhatsAppJid } from '../src/shared/rules';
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

export class WhatsAppAutoSender {
  private sock: WASocket | null = null;
  private status: WhatsAppConnectionStatus = 'disconnected';
  private qrDataUrl: string | null = null;
  private connectedNumber: string | null = null;
  private lastError: string | null = null;
  private autoSendEnabled = false;
  private intervalSeconds = 12;
  private workerTimer: ReturnType<typeof setTimeout> | null = null;
  private sendingNow = false;
  private manualDisconnect = false;
  private readonly authDir: string;

  constructor(
    private readonly store: SchoolStore,
    baseDataDir: string,
    private readonly onStateChange: () => void,
    private readonly onMessageUpdated: () => void
  ) {
    this.authDir = path.join(baseDataDir, 'whatsapp-auth');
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

    this.autoSendEnabled = autoRow?.value === '1';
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

    this.scheduleNextTick();
    this.onStateChange();
    return this.getState();
  }

  async connect(): Promise<void> {
    if (this.status === 'connecting' || this.status === 'connected') {
      return;
    }

    this.manualDisconnect = false;
    this.lastError = null;
    this.status = 'connecting';
    this.qrDataUrl = null;
    this.onStateChange();

    try {
      if (!fs.existsSync(this.authDir)) {
        fs.mkdirSync(this.authDir, { recursive: true });
      }

      const {
        default: makeWASocket,
        DisconnectReason,
        fetchLatestBaileysVersion,
        useMultiFileAuthState,
      } = await dynamicImport<typeof import('baileys')>('baileys');

      const { state, saveCreds } = await useMultiFileAuthState(this.authDir);
      let version: [number, number, number] | undefined;
      try {
        const latest = await fetchLatestBaileysVersion();
        version = latest.version;
      } catch {
        // Fallback to Baileys default bundled version when offline/restricted
      }

      const sock = makeWASocket({
        ...(version ? { version } : {}),
        auth: state,
        logger: silentLogger as never,
        browser: ['EDIFICE ELITE', 'Desktop', '1.0.0'],
        printQRInTerminal: false,
      });

      this.sock = sock;

      sock.ev.on('creds.update', saveCreds);

      sock.ev.on('connection.update', async (update) => {
        const { connection, lastDisconnect, qr } = update;

        if (qr) {
          this.status = 'qr';
          try {
            this.qrDataUrl = await QRCode.toDataURL(qr, { width: 260, margin: 2 });
          } catch {
            this.qrDataUrl = null;
          }
          this.onStateChange();
        }

        if (connection === 'open') {
          this.status = 'connected';
          this.qrDataUrl = null;
          this.lastError = null;
          const rawId = sock.user?.id || '';
          this.connectedNumber = rawId.split(':')[0] || null;
          this.onStateChange();
          this.scheduleNextTick();
        }

        if (connection === 'close') {
          const statusCode = (
            lastDisconnect?.error as { output?: { statusCode?: number } } | undefined
          )?.output?.statusCode;
          const isLoggedOut = statusCode === DisconnectReason.loggedOut;

          this.sock = null;
          this.qrDataUrl = null;

          if (this.manualDisconnect || isLoggedOut) {
            this.status = 'disconnected';
            this.connectedNumber = null;
            if (isLoggedOut && fs.existsSync(this.authDir)) {
              fs.rmSync(this.authDir, { recursive: true, force: true });
            }
            this.onStateChange();
          } else {
            this.status = 'disconnected';
            this.lastError = 'انقطع الاتصال بواتساب — أعد المحاولة';
            this.onStateChange();
          }
        }
      });
    } catch (err) {
      this.status = 'disconnected';
      this.lastError = err instanceof Error ? err.message : 'تعذر بدء ربط واتساب';
      this.onStateChange();
    }
  }

  async disconnect(): Promise<void> {
    this.manualDisconnect = true;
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

  async sendMessageById(messageId: number): Promise<void> {
    if (this.status !== 'connected' || !this.sock) {
      throw new Error('واتساب التلقائي غير متصل حاليا');
    }
    const msg = this.store.getMessageById(messageId);
    if (!msg) {
      throw new Error('الرسالة غير موجودة');
    }
    const jid = formatWhatsAppJid(msg.parentPhone);
    try {
      await this.sock.sendMessage(jid, { text: msg.body });
      this.store.updateMessageStatus(msg.id, 'sent');
      this.onMessageUpdated();
    } catch (err) {
      this.store.updateMessageStatus(msg.id, 'failed');
      this.onMessageUpdated();
      throw err;
    }
  }

  notifyNewQueuedMessages() {
    if (this.status === 'connected' && this.autoSendEnabled && !this.workerTimer && !this.sendingNow) {
      this.scheduleNextTick(500);
    }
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

  private async processNext() {
    if (this.sendingNow || this.status !== 'connected' || !this.autoSendEnabled || !this.sock) {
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
      // failed status already recorded; continue with next message after delay
    } finally {
      this.sendingNow = false;
      this.scheduleNextTick();
    }
  }

  async close() {
    this.manualDisconnect = true;
    if (this.workerTimer) {
      clearTimeout(this.workerTimer);
      this.workerTimer = null;
    }
    try {
      this.sock?.end(undefined);
    } catch {
      // ignore
    }
  }
}
