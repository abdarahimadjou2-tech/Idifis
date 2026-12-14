import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { EventEmitter } from 'events';
import { createDatabase } from './db';
import { SchoolStore } from './store';
import { WhatsAppAutoSender } from './whatsapp';

function createMockBaileys() {
  const sockets: Array<{
    ev: EventEmitter;
    user: { id: string };
    sent: Array<{ jid: string; text: string }>;
    nextSendError: Error | null;
    existsOverride: boolean | null;
    onWhatsApp: (num: string) => Promise<Array<{ exists: boolean; jid: string }>>;
    sendMessage: (jid: string, payload: { text: string }) => Promise<void>;
    end: () => void;
    logout: () => Promise<void>;
  }> = [];

  const DisconnectReason = {
    loggedOut: 401,
    forbidden: 403,
    timedOut: 408,
    connectionClosed: 428,
    connectionReplaced: 440,
    badSession: 500,
    restartRequired: 515,
    unavailableService: 503,
  };

  const loader = async () =>
    ({
      default: () => {
        const ev = new EventEmitter();
        const sock = {
          ev,
          user: { id: '213770234216:12@s.whatsapp.net' },
          sent: [] as Array<{ jid: string; text: string }>,
          nextSendError: null as Error | null,
          existsOverride: null as boolean | null,
          onWhatsApp: async (num: string) => [
            {
              exists: sock.existsOverride ?? true,
              jid: `${num}@s.whatsapp.net`,
            },
          ],
          sendMessage: async (jid: string, payload: { text: string }) => {
            if (sock.nextSendError) {
              const err = sock.nextSendError;
              sock.nextSendError = null;
              throw err;
            }
            sock.sent.push({ jid, text: payload.text });
          },
          end: () => {},
          logout: async () => {},
        };
        sockets.push(sock);
        return sock;
      },
      Browsers: {
        windows: (name: string) => ['Windows', name, '10.0.22631'],
      },
      DisconnectReason,
      fetchLatestBaileysVersion: async () => ({ version: [2, 3000, 1058448691] }),
      makeCacheableSignalKeyStore: (keys: unknown) => keys,
      useMultiFileAuthState: async () => ({
        state: { creds: {}, keys: {} },
        saveCreds: async () => {},
      }),
    }) as never;

  return { sockets, DisconnectReason, loader };
}

test('WhatsAppAutoSender defaults auto-send enabled, auto-reconnects on 515 restartRequired, and delivers queued messages automatically', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'edifice-wa-test-'));
  const db = createDatabase(':memory:');
  const store = new SchoolStore(db);
  const mock = createMockBaileys();

  let stateChanges = 0;
  let messageUpdates = 0;
  const sender = new WhatsAppAutoSender(
    store,
    tmpDir,
    () => {
      stateChanges += 1;
    },
    () => {
      messageUpdates += 1;
    },
    mock.loader
  );

  try {
    const teacher = store.createTeacher('أستاذ تجريبي', 60);
    const subject = store.createSubject('رياضيات', '3AS', teacher.id);
    const pkg = store.createPackage(subject.id, 'باقة 4 حصص', 4, 2000);
    const [b1, b2] = store.generateNewBarcodes(2);
    const st1 = store.registerEnrollment({
      mode: 'new',
      fullName: 'يوسف أمين',
      parentPhone: '0661234567',
      level: '3AS',
      packageId: pkg.id,
      paidAmount: 2000,
      barcode: b1,
    });
    const st2 = store.registerEnrollment({
      mode: 'new',
      fullName: 'سارة علي',
      parentPhone: '0551234567',
      level: '3AS',
      packageId: pkg.id,
      paidAmount: 2000,
      barcode: b2,
    });

    // 1. Default config enables auto-send automatically so users never get stuck pressing send manually
    assert.equal(sender.getState().autoSendEnabled, true);
    assert.equal(sender.getState().status, 'disconnected');

    // Queue a pending message before connecting
    store.queueBulkMessages([
      {
        studentId: st1.studentId,
        studentName: 'يوسف أمين',
        parentPhone: '0661234567',
        body: 'تم تسجيل حضور التلميذ',
      },
    ]);
    assert.equal(store.getPendingMessagesCount(), 1);

    // 2. Connect -> emits QR -> WhatsApp triggers 515 restartRequired -> auto-reconnects seamlessly
    await sender.connect();
    assert.equal(mock.sockets.length, 1);

    mock.sockets[0].ev.emit('connection.update', { qr: 'test-qr-code' });
    await new Promise((r) => setTimeout(r, 120));
    assert.equal(sender.getState().status, 'qr');
    assert.ok(sender.getState().qrDataUrl?.startsWith('data:image/png;base64,'));

    // Simulate WhatsApp 515 restartRequired right after scanning QR
    mock.sockets[0].ev.emit('connection.update', {
      connection: 'close',
      lastDisconnect: { error: { output: { statusCode: mock.DisconnectReason.restartRequired } } },
    });
    assert.equal(sender.getState().status, 'connecting');
    assert.equal(sender.getState().lastError, null);

    // Wait for automatic reconnect (~800ms)
    await new Promise((r) => setTimeout(r, 950));
    assert.equal(mock.sockets.length, 2);

    // Open 2nd socket -> auto-sends queued message after ~400ms
    mock.sockets[1].ev.emit('connection.update', { connection: 'open' });
    assert.equal(sender.getState().status, 'connected');
    assert.equal(sender.getState().connectedNumber, '213770234216');

    await new Promise((r) => setTimeout(r, 550));
    assert.equal(mock.sockets[1].sent.length, 1);
    assert.equal(mock.sockets[1].sent[0].jid, '213661234567@s.whatsapp.net');
    assert.equal(store.getPendingMessagesCount(), 0);
    assert.equal(store.listMessages('sent').length, 1);
    assert.ok(stateChanges > 0);
    assert.ok(messageUpdates > 0);

    // 3. Transient send error keeps message pending instead of dropping it permanently
    store.queueBulkMessages([
      {
        studentId: st2.studentId,
        studentName: 'سارة علي',
        parentPhone: '+213 551 23 45 67',
        body: 'رسالة ثانية',
      },
    ]);
    const queuedSecond = store.getOldestPendingMessage()!;
    mock.sockets[1].nextSendError = new Error('Connection Closed');
    await assert.rejects(() => sender.sendMessageById(queuedSecond.id), /Connection Closed/);
    assert.equal(store.getMessageById(queuedSecond.id)?.status, 'pending');

    // Non-existent WhatsApp number marks failed, and retryFailedMessages requeues it
    mock.sockets[1].existsOverride = false;
    await assert.rejects(() => sender.sendMessageById(queuedSecond.id), /غير مسجل على واتساب/);
    assert.equal(store.getMessageById(queuedSecond.id)?.status, 'failed');

    mock.sockets[1].existsOverride = null;
    const retryRes = sender.retryFailedMessages();
    assert.equal(retryRes.requeued, 1);
    assert.equal(store.getMessageById(queuedSecond.id)?.status, 'pending');

    await new Promise((r) => setTimeout(r, 450));
    assert.equal(store.getMessageById(queuedSecond.id)?.status, 'sent');

    // Explicit disable persists across new instance
    const disabled = sender.setAutoSendConfig(false, 10);
    assert.equal(disabled.autoSendEnabled, false);
    const sender2 = new WhatsAppAutoSender(store, tmpDir, () => {}, () => {}, mock.loader);
    assert.equal(sender2.getState().autoSendEnabled, false);
    assert.equal(sender2.getState().intervalSeconds, 10);
    await sender2.close();
  } finally {
    await sender.close();
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
