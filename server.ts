import express, { NextFunction, Request, Response } from 'express';
import http from 'http';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { WebSocket, WebSocketServer } from 'ws';
import {
  revokeSessionToken,
  SessionPayload,
  signSessionToken,
  verifySessionToken,
} from './server/auth';
import { createDatabase } from './server/db';
import { seedDemoData } from './server/demoSeed';
import { SchoolStore } from './server/store';
import { WhatsAppAutoSender } from './server/whatsapp';
import { MessageStatus } from './src/shared/types';

interface AuthedRequest extends Request {
  user?: SessionPayload;
}

function getLanIpAddresses(): string[] {
  const nets = os.networkInterfaces();
  const ips: string[] = [];
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] ?? []) {
      if (net.family === 'IPv4' && !net.internal) {
        ips.push(net.address);
      }
    }
  }
  return ips;
}

export interface ServerStartOptions {
  port?: number;
  dbPath?: string;
  enableVite?: boolean;
  distDir?: string;
  enableMdns?: boolean;
}

export async function startSchoolServer(options: ServerStartOptions = {}) {
  const port = options.port ?? Number(process.env.PORT || 3000);
  const db = createDatabase(options.dbPath);
  const store = new SchoolStore(db);

  const app = express();
  app.use(express.json({ limit: '25mb' }));

  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });
  server.on('upgrade', (req, socket, head) => {
    try {
      const reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      if (reqUrl.pathname === '/ws') {
        wss.handleUpgrade(req, socket, head, (ws) => {
          wss.emit('connection', ws, req);
        });
      }
    } catch {
      socket.destroy();
    }
  });

  // Track live WebSocket clients and associated paired device IDs
  const liveClients = new Set<{ ws: WebSocket; deviceId?: string }>();

  function broadcast(payload: Record<string, unknown>) {
    const raw = JSON.stringify(payload);
    for (const client of liveClients) {
      if (client.ws.readyState === WebSocket.OPEN) {
        client.ws.send(raw);
      }
    }
  }

  function broadcastDataChanged(entity: string) {
    broadcast({ type: 'data:changed', entity, at: new Date().toISOString() });
  }

  const baseDataDir =
    options.dbPath && options.dbPath !== ':memory:'
      ? path.dirname(options.dbPath)
      : path.join(process.cwd(), 'data');

  const waSender = new WhatsAppAutoSender(
    store,
    baseDataDir,
    () => broadcast({ type: 'whatsapp:status' }),
    () => broadcastDataChanged('messages')
  );

  wss.on('connection', (ws, req) => {
    const reqUrl = new URL(req.url || '/ws', `http://${req.headers.host || 'localhost'}`);
    const deviceId = reqUrl.searchParams.get('deviceId') || undefined;
    const deviceToken = reqUrl.searchParams.get('deviceToken') || undefined;

    if (deviceId && deviceToken) {
      if (!store.verifyPairedDevice(deviceId, deviceToken)) {
        ws.send(JSON.stringify({ type: 'device:disconnected', reason: 'تم فصل هذا الجهاز من طرف المدير' }));
        ws.close();
        return;
      }
    }

    const clientEntry = { ws, deviceId };
    liveClients.add(clientEntry);
    if (deviceId) {
      broadcast({ type: 'devices:updated' });
    }

    ws.on('close', () => {
      liveClients.delete(clientEntry);
      if (deviceId) {
        broadcast({ type: 'devices:updated' });
      }
    });
  });

  // Auth middleware
  function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'يجب تسجيل الدخول أولاً' });
      return;
    }
    const token = authHeader.slice(7).trim();
    const payload = verifySessionToken(token);
    if (!payload) {
      res.status(401).json({ error: 'انتهت صلاحية الجلسة، أعد تسجيل الدخول' });
      return;
    }
    // Check if paired observer device has been revoked
    const deviceId = req.headers['x-device-id'] as string | undefined;
    const deviceToken = req.headers['x-device-token'] as string | undefined;
    if (deviceId && deviceToken) {
      if (!store.verifyPairedDevice(deviceId, deviceToken)) {
        res.status(403).json({ error: 'تم فصل هذا الجهاز من الشبكة' });
        return;
      }
    }
    req.user = payload;
    next();
  }

  function requireDirector(req: AuthedRequest, res: Response, next: NextFunction) {
    if (!req.user || req.user.role !== 'director') {
      res.status(403).json({ error: 'غير مصرح لك — هذه الصفحة مخصصة للمدير فقط' });
      return;
    }
    next();
  }

  function handleErr(res: Response, err: unknown, status = 400) {
    const message = err instanceof Error ? err.message : 'حدث خطأ غير متوقع';
    res.status(status).json({ error: message });
  }

  // ==================== PUBLIC AUTH & PAIRING ====================

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, school: 'EDIFICE ELITE' });
  });

  app.get('/api/auth/status', (_req, res) => {
    const needsSetup = !store.hasAnyUser();
    const users = needsSetup ? [] : store.listUsersPublic();
    res.json({
      needsSetup,
      users,
      lanAddresses: getLanIpAddresses().map((ip) => `http://${ip}:${port}`),
      port,
    });
  });

  app.post('/api/auth/setup', (req, res) => {
    try {
      const { name, pin } = req.body as { name: string; pin: string };
      const user = store.setupFirstDirector(name || '', pin || '');
      const token = signSessionToken(user);
      res.json({ user, token });
    } catch (err) {
      handleErr(res, err);
    }
  });

  app.post('/api/auth/login', (req, res) => {
    try {
      const { userId, pin } = req.body as { userId: number; pin: string };
      const user = store.authenticateUser(Number(userId), String(pin ?? ''));
      if (!user) {
        res.status(401).json({ error: 'الرمز السري غير صحيح' });
        return;
      }
      const token = signSessionToken(user);
      res.json({ user, token });
    } catch (err) {
      handleErr(res, err);
    }
  });

  app.post('/api/auth/barcode-login', (req, res) => {
    try {
      const { badgeCode } = (req.body || {}) as { badgeCode?: string };
      const user = store.authenticateByBadgeCode(String(badgeCode ?? ''));
      if (!user) {
        res.status(401).json({ error: 'باركود المراقب غير صالح أو تم تجديده' });
        return;
      }
      const token = signSessionToken(user);
      res.json({ user, token });
    } catch (err) {
      handleErr(res, err);
    }
  });

  app.post('/api/auth/logout', (req, res) => {
    const authHeader = req.headers.authorization;
    if (authHeader?.startsWith('Bearer ')) {
      revokeSessionToken(authHeader.slice(7).trim());
    }
    res.json({ ok: true });
  });

  app.post('/api/devices/pair', (req, res) => {
    try {
      const { code, deviceName } = req.body as { code: string; deviceName?: string };
      const ip = req.socket.remoteAddress || 'LAN';
      const paired = store.pairObserverDevice(String(code ?? ''), deviceName || 'جهاز مراقب', ip);
      broadcast({ type: 'devices:updated' });
      res.json(paired);
    } catch (err) {
      handleErr(res, err);
    }
  });

  // ==================== AUTHENTICATED ROUTES ====================

  app.get('/api/dashboard', requireAuth, (req: AuthedRequest, res) => {
    try {
      const isDirector = req.user!.role === 'director';
      res.json(store.getDashboardSummary(isDirector));
    } catch (err) {
      handleErr(res, err);
    }
  });

  app.get('/api/payments/two-hours', requireAuth, (req, res) => {
    try {
      const dateParam = typeof req.query.date === 'string' ? req.query.date : undefined;
      const slotStartIso = typeof req.query.slotStartIso === 'string' ? req.query.slotStartIso : undefined;
      if (dateParam && !/^\d{4}-\d{2}-\d{2}$/.test(dateParam)) {
        res.status(400).json({ error: 'صيغة التاريخ غير صالحة' });
        return;
      }
      res.json(store.getTwoHourPaymentsSummary(dateParam, slotStartIso));
    } catch (err) {
      handleErr(res, err);
    }
  });

  app.get('/api/catalog', requireAuth, (req: AuthedRequest, res) => {
    try {
      const isDirector = req.user!.role === 'director';
      const teachers = store.listTeachers();
      const subjects = store.listSubjects();
      res.json({
        teachers: isDirector
          ? teachers
          : teachers.map(({ percentage: _p, ...t }) => t),
        subjects: isDirector
          ? subjects
          : subjects.map(({ teacherPercentage: _tp, ...s }) => s),
        packages: store.listPackages(),
        groups: store.listGroups(),
        dropInSessionPrice: store.getDropInSessionPrice(),
      });
    } catch (err) {
      handleErr(res, err);
    }
  });

  app.put('/api/settings/dropin-price', requireAuth, requireDirector, (req, res) => {
    try {
      const price = store.setDropInSessionPrice(Number(req.body?.price));
      broadcastDataChanged('catalog');
      res.json({ dropInSessionPrice: price });
    } catch (err) {
      handleErr(res, err);
    }
  });

  app.get('/api/students', requireAuth, (_req, res) => {
    try {
      res.json(store.listStudentsWithSubscriptions());
    } catch (err) {
      handleErr(res, err);
    }
  });

  app.get('/api/students/:id', requireAuth, (req: AuthedRequest, res) => {
    try {
      const isDirector = req.user!.role === 'director';
      const profile = store.getStudentProfile(Number(req.params.id), isDirector);
      if (!profile) {
        res.status(404).json({ error: 'التلميذ غير موجود' });
        return;
      }
      res.json(profile);
    } catch (err) {
      handleErr(res, err);
    }
  });

  app.get('/api/cards/:barcode', requireAuth, (req, res) => {
    try {
      const student = store.findStudentByBarcode(req.params.barcode);
      res.json({ student });
    } catch (err) {
      handleErr(res, err);
    }
  });

  app.post('/api/enrollments', requireAuth, (req, res) => {
    try {
      const result = store.registerEnrollment(req.body);
      broadcastDataChanged('enrollments');
      res.json(result);
    } catch (err) {
      handleErr(res, err);
    }
  });

  app.post('/api/scan', requireAuth, (req: AuthedRequest, res) => {
    try {
      const isDirector = req.user!.role === 'director';
      const outcome = store.scanAttendance({
        ...(req.body || {}),
        actorName: req.user!.name,
      });
      if (outcome.status === 'success') {
        broadcastDataChanged('attendance');
        waSender.notifyNewQueuedMessages();
      } else if (outcome.status === 'staff_checkin' || outcome.status === 'staff_checkout') {
        broadcastDataChanged('staff_attendance');
      }
      if (!isDirector) {
        if (outcome.status === 'success') {
          const { teacherPercentage: _tp, ...attRest } = outcome.attendance;
          res.json({ ...outcome, attendance: attRest });
          return;
        }
        if (outcome.status === 'package_session_prompt') {
          const { teacherPercentage: _tp, ...subjRest } = outcome.subject;
          res.json({ ...outcome, subject: subjRest });
          return;
        }
      }
      res.json(outcome);
    } catch (err) {
      handleErr(res, err);
    }
  });

  app.post('/api/scan/package-session', requireAuth, (req: AuthedRequest, res) => {
    try {
      const isDirector = req.user!.role === 'director';
      const { packageId, studentName, studentId, amount, clientMutationId } = (req.body || {}) as {
        packageId: number;
        studentName: string;
        studentId?: number | null;
        amount?: number;
        clientMutationId?: string;
      };
      const outcome = store.recordPackageSession({
        packageId: Number(packageId),
        studentName: String(studentName ?? ''),
        studentId: studentId !== undefined && studentId !== null ? Number(studentId) : null,
        amount: amount !== undefined && amount !== null ? Number(amount) : undefined,
        clientMutationId,
      });
      broadcastDataChanged('attendance');
      if (!isDirector) {
        const { teacherPercentage: _tp1, ...subjRest } = outcome.subject;
        const { teacherPercentage: _tp2, ...attRest } = outcome.attendance;
        res.json({ ...outcome, subject: subjRest, attendance: attRest });
        return;
      }
      res.json(outcome);
    } catch (err) {
      handleErr(res, err);
    }
  });

  app.post('/api/subscriptions/:id/renew', requireAuth, (req, res) => {
    try {
      const { packageId, paidAmount } = req.body as { packageId: number; paidAmount: number };
      const sub = store.renewSubscription({
        oldSubscriptionId: Number(req.params.id),
        packageId: Number(packageId),
        paidAmount: Number(paidAmount ?? 0),
      });
      broadcastDataChanged('subscriptions');
      res.json(sub);
    } catch (err) {
      handleErr(res, err);
    }
  });

  app.post('/api/subscriptions/:id/cancel', requireAuth, (req, res) => {
    try {
      const { refundAmount } = (req.body || {}) as { refundAmount?: number };
      const result = store.cancelSubscriptionWithRefund(
        Number(req.params.id),
        refundAmount !== undefined && refundAmount !== null ? Number(refundAmount) : undefined
      );
      broadcastDataChanged('subscriptions');
      res.json(result);
    } catch (err) {
      handleErr(res, err);
    }
  });

  app.post('/api/attendances/:id/undo', requireAuth, (req, res) => {
    try {
      const result = store.undoAttendance(Number(req.params.id));
      broadcastDataChanged('attendance');
      res.json(result);
    } catch (err) {
      handleErr(res, err);
    }
  });

  app.patch('/api/attendances/:id', requireAuth, (req: AuthedRequest, res) => {
    try {
      const isDirector = req.user!.role === 'director';
      const { subscriptionId } = req.body as { subscriptionId: number };
      const updated = store.updateAttendanceSubscription(
        Number(req.params.id),
        Number(subscriptionId)
      );
      broadcastDataChanged('attendance');
      if (!isDirector) {
        const { teacherPercentage: _tp, ...rest } = updated;
        res.json(rest);
        return;
      }
      res.json(updated);
    } catch (err) {
      handleErr(res, err);
    }
  });

  app.patch('/api/subscriptions/:id', requireAuth, (req, res) => {
    try {
      const { remainingSessions, totalSessions, groupId } = req.body as {
        remainingSessions?: number;
        totalSessions?: number;
        groupId?: number | null;
      };
      const updated = store.updateSubscriptionDetails(Number(req.params.id), {
        remainingSessions,
        totalSessions,
        groupId,
      });
      broadcastDataChanged('subscriptions');
      res.json(updated);
    } catch (err) {
      handleErr(res, err);
    }
  });

  app.get('/api/notes', requireAuth, (req: AuthedRequest, res) => {
    try {
      const notes = store.listObserverNotes();
      const quota = store.getObserverNoteQuota(req.user!.userId, req.user!.role);
      res.json({ notes, quota });
    } catch (err) {
      handleErr(res, err);
    }
  });

  app.post('/api/notes', requireAuth, (req: AuthedRequest, res) => {
    try {
      const note = store.createObserverNote(req.user!, req.body || {});
      broadcastDataChanged('notes');
      res.json(note);
    } catch (err) {
      handleErr(res, err);
    }
  });

  app.patch('/api/notes/:id', requireAuth, (req: AuthedRequest, res) => {
    try {
      const { content } = (req.body || {}) as { content?: string };
      const updated = store.updateObserverNote(
        Number(req.params.id),
        req.user!,
        String(content ?? '')
      );
      broadcastDataChanged('notes');
      res.json(updated);
    } catch (err) {
      handleErr(res, err);
    }
  });

  app.delete('/api/notes/:id', requireAuth, (req: AuthedRequest, res) => {
    try {
      store.deleteObserverNote(Number(req.params.id), req.user!);
      broadcastDataChanged('notes');
      res.json({ ok: true });
    } catch (err) {
      handleErr(res, err);
    }
  });

  app.get('/api/attendance/daily', requireAuth, (req: AuthedRequest, res) => {
    try {
      const dateParam =
        (req.query.date as string | undefined) || new Date().toISOString().slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateParam)) {
        res.status(400).json({ error: 'صيغة التاريخ غير صالحة' });
        return;
      }
      const isDirector = req.user!.role === 'director';
      res.json(store.getDailyAttendanceStats(dateParam, isDirector));
    } catch (err) {
      handleErr(res, err);
    }
  });

  app.get('/api/credits', requireAuth, (_req, res) => {
    try {
      res.json(store.listCredits());
    } catch (err) {
      handleErr(res, err);
    }
  });

  app.post('/api/credits/settle', requireAuth, (req, res) => {
    try {
      const { subscriptionId, amount } = req.body as { subscriptionId: number; amount: number };
      const payment = store.settleCredit(Number(subscriptionId), Number(amount));
      broadcastDataChanged('credits');
      res.json(payment);
    } catch (err) {
      handleErr(res, err);
    }
  });

  app.post('/api/credits/undo', requireAuth, (req, res) => {
    try {
      const { paymentId } = req.body as { paymentId: number };
      store.undoCreditSettlement(Number(paymentId));
      broadcastDataChanged('credits');
      res.json({ ok: true });
    } catch (err) {
      handleErr(res, err);
    }
  });

  app.get('/api/teachers', requireAuth, (req: AuthedRequest, res) => {
    try {
      const isDirector = req.user!.role === 'director';
      res.json(store.getTeachersOverview(isDirector));
    } catch (err) {
      handleErr(res, err);
    }
  });

  app.get('/api/teachers/:id', requireAuth, (req: AuthedRequest, res) => {
    try {
      const isDirector = req.user!.role === 'director';
      const profile = store.getTeacherProfile(Number(req.params.id), isDirector);
      if (!profile) {
        res.status(404).json({ error: 'الأستاذ غير موجود' });
        return;
      }
      res.json(profile);
    } catch (err) {
      handleErr(res, err);
    }
  });

  app.get('/api/messages', requireAuth, (req, res) => {
    try {
      const status = req.query.status as MessageStatus | undefined;
      res.json(store.listMessages(status));
    } catch (err) {
      handleErr(res, err);
    }
  });

  app.get('/api/messages/:id', requireAuth, (req, res) => {
    try {
      const msg = store.getMessageById(Number(req.params.id));
      if (!msg) {
        res.status(404).json({ error: 'الرسالة غير موجودة' });
        return;
      }
      res.json(msg);
    } catch (err) {
      handleErr(res, err);
    }
  });

  app.patch('/api/messages/:id', requireAuth, (req, res) => {
    try {
      const { status } = req.body as { status: MessageStatus };
      if (!['pending', 'simulated', 'opened', 'sent', 'failed'].includes(status)) {
        res.status(400).json({ error: 'حالة غير صالحة' });
        return;
      }
      store.updateMessageStatus(Number(req.params.id), status);
      broadcastDataChanged('messages');
      res.json({ ok: true });
    } catch (err) {
      handleErr(res, err);
    }
  });

  app.post('/api/messages/bulk-absence', requireAuth, (req, res) => {
    try {
      const { items } = req.body as {
        items: Array<{ studentId: number; studentName: string; parentPhone: string; body: string }>;
      };
      if (!Array.isArray(items) || items.length === 0) {
        res.status(400).json({ error: 'لا توجد رسائل لإضافتها' });
        return;
      }
      const queued = store.queueBulkMessages(items);
      broadcastDataChanged('messages');
      waSender.notifyNewQueuedMessages();
      res.json({ queued });
    } catch (err) {
      handleErr(res, err);
    }
  });

  // ==================== WHATSAPP AUTO-SENDER ====================

  app.get('/api/whatsapp/status', requireAuth, (_req, res) => {
    res.json(waSender.getState());
  });

  app.post('/api/whatsapp/connect', requireAuth, requireDirector, async (_req, res) => {
    try {
      await waSender.connect();
      res.json(waSender.getState());
    } catch (err) {
      handleErr(res, err);
    }
  });

  app.post('/api/whatsapp/disconnect', requireAuth, requireDirector, async (_req, res) => {
    try {
      await waSender.disconnect();
      res.json(waSender.getState());
    } catch (err) {
      handleErr(res, err);
    }
  });

  app.post('/api/whatsapp/config', requireAuth, requireDirector, (req, res) => {
    try {
      const { autoSendEnabled, intervalSeconds } = req.body as {
        autoSendEnabled: boolean;
        intervalSeconds: number;
      };
      const state = waSender.setAutoSendConfig(Boolean(autoSendEnabled), Number(intervalSeconds));
      res.json(state);
    } catch (err) {
      handleErr(res, err);
    }
  });

  app.post('/api/whatsapp/send-all', requireAuth, (_req, res) => {
    try {
      res.json(waSender.sendAllPendingNow());
    } catch (err) {
      handleErr(res, err);
    }
  });

  app.post('/api/whatsapp/retry-failed', requireAuth, (_req, res) => {
    try {
      res.json(waSender.retryFailedMessages());
    } catch (err) {
      handleErr(res, err);
    }
  });

  app.post('/api/whatsapp/send/:id', requireAuth, async (req, res) => {
    try {
      await waSender.sendMessageById(Number(req.params.id));
      res.json({ ok: true });
    } catch (err) {
      handleErr(res, err);
    }
  });

  app.get('/api/barcodes/stats', requireAuth, (_req, res) => {
    try {
      res.json(store.getBarcodeRegistryStats());
    } catch (err) {
      handleErr(res, err);
    }
  });

  app.post('/api/barcodes/generate', requireAuth, (req, res) => {
    try {
      const count = Number((req.body as { count?: number }).count ?? 8);
      const codes = store.generateNewBarcodes(count);
      res.json({ barcodes: codes, stats: store.getBarcodeRegistryStats() });
    } catch (err) {
      handleErr(res, err);
    }
  });

  app.post('/api/barcodes/mark-printed', requireAuth, (req, res) => {
    try {
      const { barcodes } = (req.body || {}) as { barcodes?: string[] };
      const result = store.markBarcodesPrinted(Array.isArray(barcodes) ? barcodes : []);
      res.json({ ...result, stats: store.getBarcodeRegistryStats() });
    } catch (err) {
      handleErr(res, err);
    }
  });

  app.get('/api/finance/daily', requireAuth, (req: AuthedRequest, res) => {
    try {
      const dateParam =
        (req.query.date as string | undefined) || new Date().toISOString().slice(0, 10);
      const slotStartIso =
        typeof req.query.slotStartIso === 'string' ? req.query.slotStartIso : undefined;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateParam)) {
        res.status(400).json({ error: 'صيغة التاريخ غير صالحة' });
        return;
      }
      const isDirector = req.user!.role === 'director';
      res.json(store.getDailyRevenue(dateParam, slotStartIso, isDirector));
    } catch (err) {
      handleErr(res, err);
    }
  });

  // ==================== STAFF / EMPLOYEE ATTENDANCE ====================

  app.get('/api/staff', requireAuth, (_req, res) => {
    try {
      res.json(store.listStaff());
    } catch (err) {
      handleErr(res, err);
    }
  });

  app.post('/api/staff', requireAuth, requireDirector, (req, res) => {
    try {
      const { fullName, roleTitle, phone } = (req.body || {}) as {
        fullName?: string;
        roleTitle?: string;
        phone?: string;
      };
      const member = store.createStaff({
        fullName: String(fullName ?? ''),
        roleTitle: String(roleTitle ?? ''),
        phone: phone !== undefined ? String(phone) : '',
      });
      broadcastDataChanged('staff');
      res.json(member);
    } catch (err) {
      handleErr(res, err);
    }
  });

  app.patch('/api/staff/:id', requireAuth, requireDirector, (req, res) => {
    try {
      const { fullName, roleTitle, phone, active } = (req.body || {}) as {
        fullName?: string;
        roleTitle?: string;
        phone?: string;
        active?: boolean;
      };
      const updated = store.updateStaff(Number(req.params.id), {
        fullName,
        roleTitle,
        phone,
        active,
      });
      broadcastDataChanged('staff');
      res.json(updated);
    } catch (err) {
      handleErr(res, err);
    }
  });

  app.post('/api/staff/:id/rotate-badge', requireAuth, requireDirector, (req, res) => {
    try {
      const badgeCode = store.rotateStaffBadge(Number(req.params.id));
      broadcastDataChanged('staff');
      res.json({ badgeCode });
    } catch (err) {
      handleErr(res, err);
    }
  });

  app.delete('/api/staff/:id', requireAuth, requireDirector, (req, res) => {
    try {
      store.deleteStaff(Number(req.params.id));
      broadcastDataChanged('staff');
      res.json({ ok: true });
    } catch (err) {
      handleErr(res, err);
    }
  });

  app.get('/api/staff/attendance', requireAuth, (req, res) => {
    try {
      const dateParam = typeof req.query.date === 'string' ? req.query.date : undefined;
      const monthParam = typeof req.query.month === 'string' ? req.query.month : undefined;
      if (dateParam && !/^\d{4}-\d{2}-\d{2}$/.test(dateParam)) {
        res.status(400).json({ error: 'صيغة التاريخ غير صالحة' });
        return;
      }
      if (monthParam && !/^\d{4}-\d{2}$/.test(monthParam)) {
        res.status(400).json({ error: 'صيغة الشهر غير صالحة' });
        return;
      }
      res.json(store.getStaffAttendanceOverview({ date: dateParam, month: monthParam }));
    } catch (err) {
      handleErr(res, err);
    }
  });

  app.post('/api/staff/scan', requireAuth, (req: AuthedRequest, res) => {
    try {
      const { barcode, staffId, note, clientMutationId } = (req.body || {}) as {
        barcode?: string;
        staffId?: number;
        note?: string;
        clientMutationId?: string;
      };
      const outcome = store.scanStaffAttendance({
        barcode: barcode !== undefined ? String(barcode) : undefined,
        staffId: staffId !== undefined && staffId !== null ? Number(staffId) : undefined,
        actorName: req.user!.name,
        note: note !== undefined ? String(note) : undefined,
        clientMutationId,
      });
      if (outcome.status === 'staff_checkin' || outcome.status === 'staff_checkout') {
        broadcastDataChanged('staff_attendance');
      }
      res.json(outcome);
    } catch (err) {
      handleErr(res, err);
    }
  });

  app.post('/api/staff/attendance/:id/undo', requireAuth, (req, res) => {
    try {
      const mode = (req.body as { mode?: 'auto' | 'delete' } | undefined)?.mode === 'delete'
        ? 'delete'
        : 'auto';
      const result = store.undoStaffAttendance(Number(req.params.id), mode);
      broadcastDataChanged('staff_attendance');
      res.json(result);
    } catch (err) {
      handleErr(res, err);
    }
  });

  // ==================== DIRECTOR-ONLY ROUTES ====================

  app.get('/api/admin/overview', requireAuth, requireDirector, (_req, res) => {
    try {
      const overview = store.getAdminFinanceOverview();
      const onlineIds = new Set(
        Array.from(liveClients)
          .map((c) => c.deviceId)
          .filter(Boolean) as string[]
      );
      res.json({
        ...overview,
        lanAddresses: getLanIpAddresses().map((ip) => `http://${ip}:${port}`),
        devices: overview.devices.map((d) => ({
          ...d,
          online: onlineIds.has(d.id),
        })),
      });
    } catch (err) {
      handleErr(res, err);
    }
  });

  app.post('/api/teachers/:id/payout', requireAuth, requireDirector, (req, res) => {
    try {
      const { month } = (req.body || {}) as { month?: string };
      const payout = store.payTeacher(Number(req.params.id), month);
      broadcastDataChanged('payouts');
      res.json(payout);
    } catch (err) {
      handleErr(res, err);
    }
  });

  app.post('/api/teachers', requireAuth, requireDirector, (req, res) => {
    try {
      const { name, percentage } = req.body as { name: string; percentage: number };
      const t = store.createTeacher(name || '', Number(percentage));
      broadcastDataChanged('catalog');
      res.json(t);
    } catch (err) {
      handleErr(res, err);
    }
  });

  app.delete('/api/teachers/:id', requireAuth, requireDirector, (req, res) => {
    try {
      store.deleteTeacher(Number(req.params.id));
      broadcastDataChanged('catalog');
      res.json({ ok: true });
    } catch (err) {
      handleErr(res, err);
    }
  });

  app.post('/api/subjects', requireAuth, requireDirector, (req, res) => {
    try {
      const { name, level, teacherId } = req.body as {
        name: string;
        level: string;
        teacherId: number;
      };
      const s = store.createSubject(name || '', level || '', Number(teacherId));
      broadcastDataChanged('catalog');
      res.json(s);
    } catch (err) {
      handleErr(res, err);
    }
  });

  app.delete('/api/subjects/:id', requireAuth, requireDirector, (req, res) => {
    try {
      store.deleteSubject(Number(req.params.id));
      broadcastDataChanged('catalog');
      res.json({ ok: true });
    } catch (err) {
      handleErr(res, err);
    }
  });

  app.post('/api/packages', requireAuth, requireDirector, (req, res) => {
    try {
      const { subjectId, name, sessionsCount, price } = req.body as {
        subjectId: number;
        name: string;
        sessionsCount: number;
        price: number;
      };
      const p = store.createPackage(
        Number(subjectId),
        name || '',
        Number(sessionsCount),
        Number(price)
      );
      broadcastDataChanged('catalog');
      res.json(p);
    } catch (err) {
      handleErr(res, err);
    }
  });

  app.delete('/api/packages/:id', requireAuth, requireDirector, (req, res) => {
    try {
      store.deletePackage(Number(req.params.id));
      broadcastDataChanged('catalog');
      res.json({ ok: true });
    } catch (err) {
      handleErr(res, err);
    }
  });

  app.post('/api/groups', requireAuth, requireDirector, (req, res) => {
    try {
      const { subjectId, name, dayOfWeek, timeHHMM } = req.body as {
        subjectId: number;
        name: string;
        dayOfWeek: number;
        timeHHMM: string;
      };
      const g = store.createGroup(
        Number(subjectId),
        name || '',
        Number(dayOfWeek),
        timeHHMM || ''
      );
      broadcastDataChanged('catalog');
      res.json(g);
    } catch (err) {
      handleErr(res, err);
    }
  });

  app.delete('/api/groups/:id', requireAuth, requireDirector, (req, res) => {
    try {
      store.deleteGroup(Number(req.params.id));
      broadcastDataChanged('catalog');
      res.json({ ok: true });
    } catch (err) {
      handleErr(res, err);
    }
  });

  app.get('/api/users', requireAuth, requireDirector, (_req, res) => {
    res.json(store.listUsersWithBadges());
  });

  app.post('/api/users', requireAuth, requireDirector, (req, res) => {
    try {
      const { name, pin } = req.body as { name: string; pin: string };
      const u = store.createObserver(name || '', String(pin ?? ''));
      broadcastDataChanged('users');
      res.json(u);
    } catch (err) {
      handleErr(res, err);
    }
  });

  app.post('/api/users/:id/rotate-badge', requireAuth, requireDirector, (req, res) => {
    try {
      const badgeCode = store.rotateObserverBadge(Number(req.params.id));
      broadcastDataChanged('users');
      res.json({ badgeCode });
    } catch (err) {
      handleErr(res, err);
    }
  });

  app.delete('/api/users/:id', requireAuth, requireDirector, (req: AuthedRequest, res) => {
    try {
      store.deleteUser(Number(req.params.id), req.user!.userId);
      broadcastDataChanged('users');
      res.json({ ok: true });
    } catch (err) {
      handleErr(res, err);
    }
  });

  app.post('/api/devices/rotate-code', requireAuth, requireDirector, (_req, res) => {
    const pairingCode = store.rotatePairingCode();
    res.json({ pairingCode });
  });

  app.post('/api/devices/:id/disconnect', requireAuth, requireDirector, (req, res) => {
    const targetId = req.params.id;
    store.revokePairedDevice(targetId);
    for (const client of liveClients) {
      if (client.deviceId === targetId && client.ws.readyState === WebSocket.OPEN) {
        client.ws.send(
          JSON.stringify({ type: 'device:disconnected', reason: 'تم فصل هذا الجهاز من طرف المدير' })
        );
        client.ws.close();
      }
    }
    broadcast({ type: 'devices:updated' });
    res.json({ ok: true });
  });

  app.get('/api/backup/export', requireAuth, requireDirector, (_req, res) => {
    try {
      const backup = store.exportBackupJson();
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="edifice-backup-${new Date().toISOString().slice(0, 10)}.json"`
      );
      res.send(JSON.stringify(backup, null, 2));
    } catch (err) {
      handleErr(res, err);
    }
  });

  app.post('/api/backup/import', requireAuth, requireDirector, (req, res) => {
    try {
      store.importBackupJson(req.body);
      const authHeader = req.headers.authorization;
      if (authHeader?.startsWith('Bearer ')) {
        revokeSessionToken(authHeader.slice(7).trim());
      }
      broadcast({ type: 'backup:restored' });
      res.json({ ok: true });
    } catch (err) {
      handleErr(res, err);
    }
  });

  app.post('/api/backup/auto-dir', requireAuth, requireDirector, (req, res) => {
    try {
      const { dirPath } = req.body as { dirPath: string };
      const clean = (dirPath || '').trim();
      if (clean) {
        const resolved = path.resolve(clean);
        if (!fs.existsSync(resolved)) {
          fs.mkdirSync(resolved, { recursive: true });
        }
        store.setAutoBackupDir(resolved);
      } else {
        store.setAutoBackupDir('');
      }
      res.json({ ok: true });
    } catch (err) {
      handleErr(res, err);
    }
  });

  app.post('/api/demo/seed', requireAuth, requireDirector, (_req, res) => {
    try {
      const summary = seedDemoData(store);
      broadcastDataChanged('demo_seed');
      res.json(summary);
    } catch (err) {
      handleErr(res, err);
    }
  });

  // Daily auto-backup check (every hour)
  const autoBackupTimer = setInterval(() => {
    try {
      const row = db.prepare("SELECT value FROM app_meta WHERE key = 'autoBackupDir'").get() as
        | { value: string }
        | undefined;
      const dir = row?.value?.trim();
      if (!dir) return;
      const resolvedDir = path.resolve(dir);
      const todayStr = new Date().toISOString().slice(0, 10);
      const lastRow = db
        .prepare("SELECT value FROM app_meta WHERE key = 'lastAutoBackupDate'")
        .get() as { value: string } | undefined;
      if (lastRow?.value === todayStr) return;

      if (!fs.existsSync(resolvedDir)) {
        fs.mkdirSync(resolvedDir, { recursive: true });
      }
      const targetFile = path.join(resolvedDir, `edifice-backup-${todayStr}.json`);
      if (!targetFile.startsWith(resolvedDir + path.sep)) return;
      fs.writeFileSync(targetFile, JSON.stringify(store.exportBackupJson(), null, 2), 'utf8');
      db.prepare(
        "INSERT INTO app_meta (key, value) VALUES ('lastAutoBackupDate', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
      ).run(todayStr);
    } catch {
      // Ignore auto-backup failure silently in background
    }
  }, 60 * 60 * 1000);
  autoBackupTimer.unref();

  // Frontend serving (Vite middleware in dev, static dist in production)
  let viteClose: (() => Promise<void>) | null = null;
  if (options.enableVite !== false && process.env.NODE_ENV !== 'production') {
    const dynamicImport = new Function('m', 'return import(m)') as (
      m: string
    ) => Promise<typeof import('vite')>;
    const { createServer: createViteServer } = await dynamicImport('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: {
          server,
          path: '/vite-hmr',
        },
        hmr: false,
        watch: null,
      },
      appType: 'spa',
    });
    viteClose = () => vite.close();
    app.use(vite.middlewares);
  } else {
    const distPath = options.distDir || path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  // Optional mDNS / Bonjour broadcast for LAN Discovery
  let bonjourCleanup: (() => void) | null = null;
  if (options.enableMdns) {
    try {
      const { Bonjour } = await import('bonjour-service');
      const bonjour = new Bonjour();
      const svc = bonjour.publish({
        name: 'EDIFICE-ELITE',
        type: 'edifice-school',
        port,
        txt: { app: 'edifice' },
      });
      bonjourCleanup = () => {
        try {
          svc.stop?.();
          bonjour.destroy();
        } catch {
          // ignore
        }
      };
    } catch {
      // mDNS optional
    }
  }

  await new Promise<void>((resolve) => {
    server.listen(port, '0.0.0.0', () => {
      console.log(`EDIFICE ELITE server listening on http://0.0.0.0:${port}`);
      resolve();
    });
  });

  return {
    server,
    port,
    db,
    close: async () => {
      clearInterval(autoBackupTimer);
      await waSender.close();
      bonjourCleanup?.();
      await viteClose?.();
      wss.close();
      await new Promise<void>((res) => server.close(() => res()));
      db.close();
    },
  };
}

// Run directly when invoked as entry point (tsx server.ts)
const entryArg = process.argv[1] ? path.resolve(process.argv[1]) : '';
const isDirectEntry =
  /(?:^|[\\/])server\.(?:ts|js|mjs|cjs)$/.test(entryArg) && !process.versions.electron;

if (isDirectEntry) {
  startSchoolServer({
    port: Number(process.env.PORT || 3000),
    enableVite: process.env.NODE_ENV !== 'production',
    enableMdns: true,
  }).catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}
