import Database from 'better-sqlite3';
import crypto from 'crypto';
import {
  buildAttendanceMessageText,
  calculateCredit,
  calculateSessionValue,
  calculateShiftDurationMinutes,
  calculateSubscriptionCancelRefund,
  calculateTeacherShare,
  canRenewSubscription,
  checkObserverNoteCooldown,
  DEFAULT_DROPIN_SESSION_PRICE,
  extractCounterFrom200Barcode,
  filterUnpaidAttendancesForMonth,
  formatTwoHourPeriodLabel,
  generateEan13,
  generateObserverEan13,
  generatePackageEan13,
  generateStaffEan13,
  getTwoHourWindowBounds,
  isValidAlgerianPhone,
  isValidLevel,
  isValidObserverBadgeCode,
  OBSERVER_NOTE_INTERVAL_MS,
  resolveSubscriptionForScan,
  validateCardAssignment,
} from '../src/shared/rules';
import {
  AttendanceRecord,
  GroupItem,
  Level,
  MessageQueueItem,
  MessageStatus,
  ObserverNote,
  ObserverNoteCategory,
  ObserverNoteQuotaStatus,
  PackageItem,
  PaymentRecord,
  ScanOutcome,
  StaffAttendanceRecord,
  StaffMember,
  StaffMonthlySummaryRow,
  StaffScanOutcome,
  Student,
  Subject,
  Subscription,
  Teacher,
  TeacherPayout,
  TwoHourPaymentSlot,
  TwoHourPaymentsSummary,
  UserPublic,
  UserRole,
  UserWithBadge,
} from '../src/shared/types';
import { generateSalt, hashDeviceToken, hashPin, verifyPin } from './auth';

export class SchoolStore {
  constructor(public readonly db: Database.Database) {}

  private nowIso(): string {
    return new Date().toISOString();
  }

  private todayPrefix(date = new Date()): string {
    const yyyy = date.getFullYear();
    const mm = String(date.getMonth() + 1).padStart(2, '0');
    const dd = String(date.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
  }

  // ================= AUTH & USERS =================

  hasAnyUser(): boolean {
    const row = this.db.prepare('SELECT COUNT(*) as cnt FROM users').get() as { cnt: number };
    return row.cnt > 0;
  }

  listUsersPublic(): UserPublic[] {
    return this.db
      .prepare('SELECT id, name, role, createdAt FROM users ORDER BY role ASC, id ASC')
      .all() as UserPublic[];
  }

  setupFirstDirector(name: string, pin: string): UserPublic {
    const cleanName = name.trim();
    if (!cleanName) throw new Error('أدخل اسم المدير كاملا');
    if (!/^\d{4,}$/.test(pin.trim())) {
      throw new Error('الرمز السري يجب أن يتكون من 4 أرقام على الأقل');
    }

    const tx = this.db.transaction(() => {
      if (this.hasAnyUser()) {
        throw new Error('تم إنشاء حساب المدير الرئيسي مسبقا');
      }
      const salt = generateSalt();
      const pinHash = hashPin(pin.trim(), salt);
      const createdAt = this.nowIso();
      const info = this.db
        .prepare('INSERT INTO users (name, role, pinHash, pinSalt, createdAt) VALUES (?, ?, ?, ?, ?)')
        .run(cleanName, 'director', pinHash, salt, createdAt);
      return {
        id: Number(info.lastInsertRowid),
        name: cleanName,
        role: 'director' as UserRole,
        createdAt,
      };
    });

    return tx();
  }

  authenticateUser(userId: number, pin: string): UserPublic | null {
    const row = this.db
      .prepare('SELECT id, name, role, pinHash, pinSalt, createdAt FROM users WHERE id = ?')
      .get(userId) as
      | { id: number; name: string; role: UserRole; pinHash: string; pinSalt: string; createdAt: string }
      | undefined;
    if (!row) return null;
    if (!verifyPin(pin.trim(), row.pinSalt, row.pinHash)) {
      return null;
    }
    return {
      id: row.id,
      name: row.name,
      role: row.role,
      createdAt: row.createdAt,
    };
  }

  private generateBadgeCode(): string {
    for (let attempt = 0; attempt < 25; attempt++) {
      const candidate = generateObserverEan13(100000000 + crypto.randomInt(899999999));
      const exists = this.db.prepare('SELECT 1 FROM users WHERE badgeCode = ?').get(candidate);
      if (!exists) return candidate;
    }
    return generateObserverEan13(100000000 + (Date.now() % 899999999));
  }

  listUsersWithBadges(): UserWithBadge[] {
    const rows = this.db
      .prepare('SELECT id, name, role, badgeCode, createdAt FROM users ORDER BY role ASC, id ASC')
      .all() as UserWithBadge[];

    for (const row of rows) {
      if (row.role === 'observer' && (!row.badgeCode || !/^202\d{10}$/.test(row.badgeCode))) {
        const fresh = this.generateBadgeCode();
        this.db.prepare('UPDATE users SET badgeCode = ? WHERE id = ?').run(fresh, row.id);
        row.badgeCode = fresh;
      }
    }
    return rows;
  }

  authenticateByBadgeCode(badgeCode: string): UserPublic | null {
    const clean = badgeCode.trim().toUpperCase();
    if (!isValidObserverBadgeCode(clean)) return null;
    const row = this.db
      .prepare(
        "SELECT id, name, role, createdAt FROM users WHERE badgeCode = ? AND role = 'observer'"
      )
      .get(clean) as UserPublic | undefined;
    return row ?? null;
  }

  rotateObserverBadge(userId: number): string {
    const target = this.db.prepare('SELECT role FROM users WHERE id = ?').get(userId) as
      | { role: UserRole }
      | undefined;
    if (!target) throw new Error('المستخدم غير موجود');
    if (target.role !== 'observer') {
      throw new Error('بطاقة الباركود السريعة مخصصة لحسابات المراقبين فقط');
    }
    const fresh = this.generateBadgeCode();
    this.db.prepare('UPDATE users SET badgeCode = ? WHERE id = ?').run(fresh, userId);
    return fresh;
  }

  createObserver(name: string, pin: string): UserWithBadge {
    const cleanName = name.trim();
    if (!cleanName) throw new Error('أدخل اسم المراقب');
    if (!/^\d{4,}$/.test(pin.trim())) {
      throw new Error('الرمز السري يجب أن يتكون من 4 أرقام على الأقل');
    }
    const salt = generateSalt();
    const pinHash = hashPin(pin.trim(), salt);
    const badgeCode = this.generateBadgeCode();
    const createdAt = this.nowIso();
    const info = this.db
      .prepare(
        'INSERT INTO users (name, role, pinHash, pinSalt, badgeCode, createdAt) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .run(cleanName, 'observer', pinHash, salt, badgeCode, createdAt);
    return {
      id: Number(info.lastInsertRowid),
      name: cleanName,
      role: 'observer',
      badgeCode,
      createdAt,
    };
  }

  deleteUser(userId: number, currentActorId: number): void {
    if (userId === currentActorId) {
      throw new Error('لا يمكن حذف الحساب النشط حاليا');
    }
    const target = this.db.prepare('SELECT role FROM users WHERE id = ?').get(userId) as
      | { role: UserRole }
      | undefined;
    if (!target) throw new Error('المستخدم غير موجود');
    if (target.role === 'director') {
      const dirCount = (
        this.db.prepare("SELECT COUNT(*) as cnt FROM users WHERE role = 'director'").get() as {
          cnt: number;
        }
      ).cnt;
      if (dirCount <= 1) {
        throw new Error('لا يمكن حذف المدير الرئيسي الوحيد');
      }
    }
    this.db.prepare('DELETE FROM users WHERE id = ?').run(userId);
  }

  // ================= DEVICE PAIRING =================

  getPairingCode(): string {
    const row = this.db
      .prepare("SELECT value FROM app_meta WHERE key = 'pairingCode'")
      .get() as { value: string } | undefined;
    if (row) return row.value;
    const code = String(Math.floor(100000 + Math.random() * 900000));
    this.db.prepare("INSERT INTO app_meta (key, value) VALUES ('pairingCode', ?)").run(code);
    return code;
  }

  rotatePairingCode(): string {
    const code = String(Math.floor(100000 + Math.random() * 900000));
    this.db
      .prepare("INSERT INTO app_meta (key, value) VALUES ('pairingCode', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
      .run(code);
    return code;
  }

  pairObserverDevice(code: string, deviceName: string, ip: string): { deviceId: string; deviceToken: string } {
    const expected = this.getPairingCode();
    if (code.trim() !== expected) {
      throw new Error('رمز الاقتران غير صحيح');
    }
    const deviceId = crypto.randomUUID();
    const deviceToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = hashDeviceToken(deviceToken);
    const now = this.nowIso();
    this.db
      .prepare(
        'INSERT INTO paired_devices (id, name, ip, tokenHash, connectedAt, lastSeenAt, revoked) VALUES (?, ?, ?, ?, ?, ?, 0)'
      )
      .run(deviceId, deviceName.trim() || 'جهاز مراقب', ip || 'LAN', tokenHash, now, now);
    return { deviceId, deviceToken };
  }

  verifyPairedDevice(deviceId: string, deviceToken: string): boolean {
    const row = this.db
      .prepare('SELECT tokenHash, revoked FROM paired_devices WHERE id = ?')
      .get(deviceId) as { tokenHash: string; revoked: number } | undefined;
    if (!row || row.revoked === 1) return false;
    const hash = hashDeviceToken(deviceToken);
    const a = Buffer.from(hash, 'hex');
    const b = Buffer.from(row.tokenHash, 'hex');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;
    this.db.prepare('UPDATE paired_devices SET lastSeenAt = ? WHERE id = ?').run(this.nowIso(), deviceId);
    return true;
  }

  listPairedDevices() {
    return this.db
      .prepare('SELECT id, name, ip, connectedAt, lastSeenAt FROM paired_devices WHERE revoked = 0 ORDER BY connectedAt DESC')
      .all() as Array<{ id: string; name: string; ip: string; connectedAt: string; lastSeenAt: string }>;
  }

  revokePairedDevice(deviceId: string): void {
    this.db.prepare('UPDATE paired_devices SET revoked = 1 WHERE id = ?').run(deviceId);
  }

  // ================= CATALOG (TEACHERS, SUBJECTS, PACKAGES, GROUPS) =================

  listTeachers(): Teacher[] {
    return this.db.prepare('SELECT * FROM teachers ORDER BY name ASC').all() as Teacher[];
  }

  createTeacher(name: string, percentage: number): Teacher {
    const cleanName = name.trim();
    if (!cleanName) throw new Error('أدخل اسم الأستاذ');
    if (!Number.isFinite(percentage) || percentage < 0 || percentage > 100) {
      throw new Error('النسبة يجب أن تكون بين 0 و 100');
    }
    const createdAt = this.nowIso();
    const info = this.db
      .prepare('INSERT INTO teachers (name, percentage, createdAt) VALUES (?, ?, ?)')
      .run(cleanName, percentage, createdAt);
    return { id: Number(info.lastInsertRowid), name: cleanName, percentage, createdAt };
  }

  deleteTeacher(id: number): void {
    const hasSubs = this.db
      .prepare('SELECT COUNT(*) as cnt FROM subjects WHERE teacherId = ?')
      .get(id) as { cnt: number };
    if (hasSubs.cnt > 0) {
      throw new Error('لا يمكن حذف أستاذ مرتبط بمواد حالية');
    }
    this.db.prepare('DELETE FROM teachers WHERE id = ?').run(id);
  }

  listSubjects(): Subject[] {
    return this.db
      .prepare(
        `SELECT s.*, t.name as teacherName, t.percentage as teacherPercentage
         FROM subjects s
         JOIN teachers t ON t.id = s.teacherId
         ORDER BY s.level ASC, s.name ASC`
      )
      .all() as Subject[];
  }

  createSubject(name: string, level: string, teacherId: number): Subject {
    const cleanName = name.trim();
    if (!cleanName) throw new Error('أدخل اسم المادة');
    if (!isValidLevel(level)) throw new Error('المستوى غير صالح');
    const teacher = this.db.prepare('SELECT * FROM teachers WHERE id = ?').get(teacherId) as
      | Teacher
      | undefined;
    if (!teacher) throw new Error('الأستاذ غير موجود');

    const createdAt = this.nowIso();
    const info = this.db
      .prepare('INSERT INTO subjects (name, level, teacherId, createdAt) VALUES (?, ?, ?, ?)')
      .run(cleanName, level, teacherId, createdAt);
    return {
      id: Number(info.lastInsertRowid),
      name: cleanName,
      level,
      teacherId,
      teacherName: teacher.name,
      teacherPercentage: teacher.percentage,
      createdAt,
    };
  }

  deleteSubject(id: number): void {
    const hasSubs = this.db
      .prepare('SELECT COUNT(*) as cnt FROM subscriptions WHERE subjectId = ?')
      .get(id) as { cnt: number };
    if (hasSubs.cnt > 0) {
      throw new Error('لا يمكن حذف مادة مرتبطة باشتراكات تلاميذ');
    }
    this.db.prepare('DELETE FROM subjects WHERE id = ?').run(id);
  }

  listPackages(): PackageItem[] {
    return this.db
      .prepare('SELECT * FROM packages ORDER BY subjectId ASC, sessionsCount ASC')
      .all() as PackageItem[];
  }

  createPackage(subjectId: number, name: string, sessionsCount: number, price: number): PackageItem {
    const cleanName = name.trim();
    if (!cleanName) throw new Error('أدخل اسم الباقة');
    if (!Number.isInteger(sessionsCount) || sessionsCount <= 0) {
      throw new Error('عدد الحصص يجب أن يكون عددا موجبا');
    }
    if (!Number.isFinite(price) || price < 0) {
      throw new Error('السعر غير صالح');
    }
    const createdAt = this.nowIso();
    const info = this.db
      .prepare('INSERT INTO packages (subjectId, name, sessionsCount, price, createdAt) VALUES (?, ?, ?, ?, ?)')
      .run(subjectId, cleanName, sessionsCount, price, createdAt);
    const id = Number(info.lastInsertRowid);
    const barcode = generatePackageEan13(id);
    this.db.prepare('UPDATE packages SET barcode = ? WHERE id = ?').run(barcode, id);
    return {
      id,
      subjectId,
      name: cleanName,
      sessionsCount,
      price,
      barcode,
      createdAt,
    };
  }

  deletePackage(id: number): void {
    const hasSubs = this.db
      .prepare('SELECT COUNT(*) as cnt FROM subscriptions WHERE packageId = ?')
      .get(id) as { cnt: number };
    if (hasSubs.cnt > 0) {
      throw new Error('لا يمكن حذف باقة مستعملة في اشتراكات حالية');
    }
    this.db.prepare('DELETE FROM packages WHERE id = ?').run(id);
  }

  getDropInSessionPrice(): number {
    const row = this.db
      .prepare("SELECT value FROM app_meta WHERE key = 'dropInSessionPrice'")
      .get() as { value: string } | undefined;
    const parsed = row ? Number(row.value) : NaN;
    if (Number.isFinite(parsed) && parsed > 0) {
      return Math.round(parsed * 100) / 100;
    }
    return DEFAULT_DROPIN_SESSION_PRICE;
  }

  setDropInSessionPrice(price: number): number {
    const num = Math.round(Number(price) * 100) / 100;
    if (!Number.isFinite(num) || num <= 0) {
      throw new Error('سعر الحصة الواحدة يجب أن يكون أكبر من 0');
    }
    this.db
      .prepare("INSERT OR REPLACE INTO app_meta (key, value) VALUES ('dropInSessionPrice', ?)")
      .run(String(num));
    return num;
  }

  listGroups(): GroupItem[] {
    return this.db
      .prepare('SELECT * FROM groups ORDER BY dayOfWeek ASC, timeHHMM ASC')
      .all() as GroupItem[];
  }

  createGroup(subjectId: number, name: string, dayOfWeek: number, timeHHMM: string): GroupItem {
    const cleanName = name.trim();
    if (!cleanName) throw new Error('أدخل اسم القسم');
    if (!Number.isInteger(dayOfWeek) || dayOfWeek < 0 || dayOfWeek > 6) {
      throw new Error('اليوم غير صالح');
    }
    if (!/^\d{2}:\d{2}$/.test(timeHHMM.trim())) {
      throw new Error('صيغة الساعة يجب أن تكون HH:MM');
    }
    const createdAt = this.nowIso();
    const info = this.db
      .prepare('INSERT INTO groups (subjectId, name, dayOfWeek, timeHHMM, createdAt) VALUES (?, ?, ?, ?, ?)')
      .run(subjectId, cleanName, dayOfWeek, timeHHMM.trim(), createdAt);
    return {
      id: Number(info.lastInsertRowid),
      subjectId,
      name: cleanName,
      dayOfWeek,
      timeHHMM: timeHHMM.trim(),
      createdAt,
    };
  }

  deleteGroup(id: number): void {
    this.db.prepare('DELETE FROM groups WHERE id = ?').run(id);
  }

  // ================= BARCODES =================

  generateNewBarcodes(count: number): string[] {
    if (!Number.isInteger(count) || count < 1 || count > 120) {
      throw new Error('عدد البطاقات يجب أن يكون بين 1 و 120');
    }

    const tx = this.db.transaction(() => {
      const metaRow = this.db
        .prepare("SELECT value FROM app_meta WHERE key = 'barcodeCounter'")
        .get() as { value: string } | undefined;
      let maxCounter = metaRow ? Number(metaRow.value) || 0 : 0;

      const seqRow = this.db
        .prepare('SELECT COALESCE(MAX(sequenceNum), 0) AS maxSeq FROM issued_barcodes')
        .get() as { maxSeq: number };
      if ((seqRow?.maxSeq || 0) > maxCounter) {
        maxCounter = seqRow.maxSeq;
      }

      const existingSet = new Set<string>();

      const issuedRows = this.db
        .prepare('SELECT barcode FROM issued_barcodes')
        .all() as Array<{ barcode: string }>;
      for (const r of issuedRows) {
        existingSet.add(r.barcode);
        const c = extractCounterFrom200Barcode(r.barcode);
        if (c > maxCounter) maxCounter = c;
      }

      const cardRows = this.db.prepare('SELECT barcode FROM cards').all() as Array<{ barcode: string }>;
      for (const r of cardRows) {
        existingSet.add(r.barcode);
        const c = extractCounterFrom200Barcode(r.barcode);
        if (c > maxCounter) maxCounter = c;
      }

      const subRows = this.db.prepare('SELECT DISTINCT barcode FROM subscriptions').all() as Array<{ barcode: string }>;
      for (const r of subRows) {
        existingSet.add(r.barcode);
        const c = extractCounterFrom200Barcode(r.barcode);
        if (c > maxCounter) maxCounter = c;
      }

      const badgeRows = this.db
        .prepare('SELECT badgeCode FROM users WHERE badgeCode IS NOT NULL')
        .all() as Array<{ badgeCode: string }>;
      for (const r of badgeRows) {
        existingSet.add(r.badgeCode);
      }

      const staffBadgeRows = this.db
        .prepare('SELECT badgeCode FROM staff')
        .all() as Array<{ badgeCode: string }>;
      for (const r of staffBadgeRows) {
        existingSet.add(r.badgeCode);
      }

      const now = this.nowIso();
      const insIssued = this.db.prepare(
        'INSERT INTO issued_barcodes (barcode, sequenceNum, createdAt, printedAt) VALUES (?, ?, ?, NULL)'
      );

      const codes: string[] = [];
      while (codes.length < count) {
        maxCounter += 1;
        const candidate = generateEan13(maxCounter);
        if (existingSet.has(candidate)) {
          continue;
        }
        insIssued.run(candidate, maxCounter, now);
        existingSet.add(candidate);
        codes.push(candidate);
      }

      this.db
        .prepare(
          "INSERT INTO app_meta (key, value) VALUES ('barcodeCounter', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
        )
        .run(String(maxCounter));

      return codes;
    });

    return tx();
  }

  markBarcodesPrinted(barcodes: string[]): { markedCount: number; printedAt: string } {
    const cleanCodes = Array.from(
      new Set(
        (Array.isArray(barcodes) ? barcodes : [])
          .map((b) => String(b ?? '').trim())
          .filter(Boolean)
      )
    );
    if (cleanCodes.length === 0) {
      throw new Error('لا توجد بطاقات لتسجيل طباعتها');
    }

    const tx = this.db.transaction(() => {
      const now = this.nowIso();
      const selectExisting = this.db.prepare(
        'SELECT barcode, printedAt FROM issued_barcodes WHERE barcode = ?'
      );
      const updatePrinted = this.db.prepare(
        'UPDATE issued_barcodes SET printedAt = COALESCE(printedAt, ?) WHERE barcode = ?'
      );
      const insertPrinted = this.db.prepare(
        'INSERT INTO issued_barcodes (barcode, sequenceNum, createdAt, printedAt) VALUES (?, ?, ?, ?)'
      );

      let maxExtracted = 0;
      let newlyMarked = 0;

      for (const code of cleanCodes) {
        const seq = extractCounterFrom200Barcode(code);
        if (seq > maxExtracted) maxExtracted = seq;

        const existing = selectExisting.get(code) as
          | { barcode: string; printedAt: string | null }
          | undefined;
        if (existing) {
          if (!existing.printedAt) {
            updatePrinted.run(now, code);
            newlyMarked += 1;
          }
        } else {
          insertPrinted.run(code, seq, now, now);
          newlyMarked += 1;
        }
      }

      if (maxExtracted > 0) {
        const cur = Number(
          (
            this.db.prepare("SELECT value FROM app_meta WHERE key = 'barcodeCounter'").get() as {
              value: string;
            } | undefined
          )?.value || '0'
        );
        if (maxExtracted > cur) {
          this.db
            .prepare(
              "INSERT INTO app_meta (key, value) VALUES ('barcodeCounter', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
            )
            .run(String(maxExtracted));
        }
      }

      return { markedCount: newlyMarked, printedAt: now };
    });

    return tx();
  }

  getBarcodeRegistryStats(): {
    totalIssued: number;
    totalPrinted: number;
    unprintedCount: number;
    lastPrintedAt: string | null;
  } {
    const row = this.db
      .prepare(
        `SELECT
          COUNT(*) AS totalIssued,
          COUNT(printedAt) AS totalPrinted,
          MAX(printedAt) AS lastPrintedAt
         FROM issued_barcodes`
      )
      .get() as {
      totalIssued: number;
      totalPrinted: number;
      lastPrintedAt: string | null;
    };
    const totalIssued = Number(row?.totalIssued || 0);
    const totalPrinted = Number(row?.totalPrinted || 0);
    return {
      totalIssued,
      totalPrinted,
      unprintedCount: Math.max(0, totalIssued - totalPrinted),
      lastPrintedAt: row?.lastPrintedAt ?? null,
    };
  }

  // ================= STUDENTS & SUBSCRIPTIONS =================

  private hydrateStudent(row: {
    id: number;
    fullName: string;
    parentPhone: string;
    level: Level;
    createdAt: string;
  }): Student {
    const cards = this.db
      .prepare('SELECT barcode FROM cards WHERE studentId = ? ORDER BY createdAt ASC')
      .all(row.id) as Array<{ barcode: string }>;
    return {
      ...row,
      cards: cards.map((c) => c.barcode),
    };
  }

  private getEnrichedSubscriptions(whereSql = '', params: unknown[] = []): Subscription[] {
    return this.db
      .prepare(
        `SELECT sub.*,
                subj.name as subjectName,
                subj.level as subjectLevel,
                subj.teacherId as teacherId,
                t.name as teacherName,
                pkg.name as packageName,
                grp.name as groupName
         FROM subscriptions sub
         JOIN subjects subj ON subj.id = sub.subjectId
         JOIN teachers t ON t.id = subj.teacherId
         JOIN packages pkg ON pkg.id = sub.packageId
         LEFT JOIN groups grp ON grp.id = sub.groupId
         ${whereSql}
         ORDER BY sub.createdAt DESC, sub.id DESC`
      )
      .all(...params) as Subscription[];
  }

  listStudentsWithSubscriptions() {
    const students = this.db
      .prepare('SELECT * FROM students ORDER BY id DESC')
      .all() as Array<{
      id: number;
      fullName: string;
      parentPhone: string;
      level: Level;
      createdAt: string;
    }>;
    const allCards = this.db
      .prepare('SELECT barcode, studentId FROM cards')
      .all() as Array<{ barcode: string; studentId: number }>;
    const cardsByStudent = new Map<number, string[]>();
    for (const c of allCards) {
      const arr = cardsByStudent.get(c.studentId) ?? [];
      arr.push(c.barcode);
      cardsByStudent.set(c.studentId, arr);
    }

    const allSubs = this.getEnrichedSubscriptions();
    const subsByStudent = new Map<number, Subscription[]>();
    for (const s of allSubs) {
      const arr = subsByStudent.get(s.studentId) ?? [];
      arr.push(s);
      subsByStudent.set(s.studentId, arr);
    }

    return students.map((st) => ({
      ...st,
      cards: cardsByStudent.get(st.id) ?? [],
      subscriptions: subsByStudent.get(st.id) ?? [],
    }));
  }

  getStudentProfile(studentId: number, includeTeacherFinance = true) {
    const row = this.db.prepare('SELECT * FROM students WHERE id = ?').get(studentId) as
      | { id: number; fullName: string; parentPhone: string; level: Level; createdAt: string }
      | undefined;
    if (!row) return null;
    const student = this.hydrateStudent(row);
    const subscriptions = this.getEnrichedSubscriptions('WHERE sub.studentId = ?', [studentId]);
    const payments = this.db
      .prepare(
        `SELECT p.*,
                COALESCE(subj.name, pkgSubj.name) as subjectName,
                pkg.name as packageName
         FROM payments p
         LEFT JOIN subscriptions sub ON sub.id = p.subscriptionId
         LEFT JOIN subjects subj ON subj.id = sub.subjectId
         LEFT JOIN packages pkg ON pkg.id = COALESCE(p.packageId, sub.packageId)
         LEFT JOIN subjects pkgSubj ON pkgSubj.id = pkg.subjectId
         WHERE p.studentId = ?
         ORDER BY p.paidAt DESC, p.id DESC`
      )
      .all(studentId) as PaymentRecord[];
    const attendances = (
      this.db
        .prepare(
          `SELECT a.*, subj.name as subjectName, t.name as teacherName, pkg.name as packageName
           FROM attendances a
           JOIN subjects subj ON subj.id = a.subjectId
           JOIN teachers t ON t.id = a.teacherId
           LEFT JOIN packages pkg ON pkg.id = a.packageId
           WHERE a.studentId = ?
           ORDER BY a.attendedAt DESC, a.id DESC`
        )
        .all(studentId) as AttendanceRecord[]
    ).map((a) => {
      if (includeTeacherFinance) {
        return { ...a, isDropIn: a.subscriptionId === null };
      }
      const { teacherPercentage: _tp, ...rest } = a;
      return { ...rest, isDropIn: a.subscriptionId === null };
    });

    const totalPaid = Math.round(payments.reduce((acc, p) => acc + p.amount, 0) * 100) / 100;
    const totalCredit = subscriptions.reduce(
      (acc, s) =>
        s.status === 'cancelled' ? acc : acc + calculateCredit(s.price, s.paidAmount),
      0
    );

    return {
      student,
      subscriptions,
      payments,
      attendances,
      stats: {
        attendedCount: attendances.length,
        totalPaid,
        totalCredit,
      },
    };
  }

  findStudentByBarcode(barcode: string): Student | null {
    const clean = barcode.trim();
    const card = this.db
      .prepare('SELECT studentId FROM cards WHERE barcode = ?')
      .get(clean) as { studentId: number } | undefined;
    if (!card) return null;
    const st = this.db.prepare('SELECT * FROM students WHERE id = ?').get(card.studentId) as
      | { id: number; fullName: string; parentPhone: string; level: Level; createdAt: string }
      | undefined;
    return st ? this.hydrateStudent(st) : null;
  }

  registerEnrollment(input: {
    mode: 'new' | 'existing';
    studentId?: number;
    fullName?: string;
    parentPhone?: string;
    level?: string;
    packageId?: number;
    groupId?: number | null;
    paidAmount?: number;
    barcode?: string;
  }) {
    const barcode = (input.barcode ?? '').trim();
    if (!input.packageId) {
      throw new Error('اختر الباقة');
    }
    if (!barcode) {
      throw new Error('امسح بطاقة الباركود');
    }

    if (input.mode === 'new') {
      const fullName = (input.fullName ?? '').trim();
      const parentPhone = (input.parentPhone ?? '').trim();
      const level = (input.level ?? '').trim();
      if (!fullName) throw new Error('أدخل اسم التلميذ كاملا');
      if (!isValidAlgerianPhone(parentPhone)) {
        throw new Error('رقم ولي الأمر إجباري (مثال: 0661234567)');
      }
      if (!isValidLevel(level)) throw new Error('اختر المستوى الدراسي');
    } else if (!input.studentId) {
      throw new Error('اختر التلميذ المسجل');
    }

    const tx = this.db.transaction(() => {
      const pkg = this.db.prepare('SELECT * FROM packages WHERE id = ?').get(input.packageId) as
        | PackageItem
        | undefined;
      if (!pkg) throw new Error('اختر الباقة');

      const paidAmount = Number(input.paidAmount ?? 0);
      if (!Number.isFinite(paidAmount) || paidAmount < 0 || paidAmount > pkg.price) {
        throw new Error('المبلغ المدفوع يجب أن يكون بين 0 وسعر الباقة');
      }

      if (input.groupId) {
        const grp = this.db
          .prepare('SELECT id FROM groups WHERE id = ? AND subjectId = ?')
          .get(input.groupId, pkg.subjectId);
        if (!grp) throw new Error('القسم المختار لا يتبع هذه المادة');
      }

      const existingCard = this.db
        .prepare('SELECT studentId FROM cards WHERE barcode = ?')
        .get(barcode) as { studentId: number } | undefined;

      let targetStudentId: number | null =
        input.mode === 'existing' ? input.studentId! : null;

      const existingSubsOnCard = existingCard
        ? (this.db
            .prepare('SELECT subjectId, remainingSessions, status FROM subscriptions WHERE barcode = ?')
            .all(barcode) as Array<{
            subjectId: number;
            remainingSessions: number;
            status?: 'active' | 'cancelled';
          }>)
        : [];

      const check = validateCardAssignment(
        existingCard ? existingCard.studentId : null,
        targetStudentId,
        existingSubsOnCard,
        pkg.subjectId
      );
      if (!check.ok) {
        throw new Error(check.error);
      }

      const now = this.nowIso();

      if (input.mode === 'new') {
        const info = this.db
          .prepare('INSERT INTO students (fullName, parentPhone, level, createdAt) VALUES (?, ?, ?, ?)')
          .run(input.fullName!.trim(), input.parentPhone!.trim(), input.level!.trim(), now);
        targetStudentId = Number(info.lastInsertRowid);
      } else {
        const exists = this.db
          .prepare('SELECT id FROM students WHERE id = ?')
          .get(targetStudentId);
        if (!exists) throw new Error('التلميذ غير موجود');
      }

      if (!existingCard) {
        this.db
          .prepare('INSERT INTO cards (barcode, studentId, createdAt) VALUES (?, ?, ?)')
          .run(barcode, targetStudentId!, now);
      }

      const subInfo = this.db
        .prepare(
          `INSERT INTO subscriptions
           (studentId, subjectId, packageId, groupId, barcode, totalSessions, remainingSessions, price, paidAmount, createdAt)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          targetStudentId!,
          pkg.subjectId,
          pkg.id,
          input.groupId || null,
          barcode,
          pkg.sessionsCount,
          pkg.sessionsCount,
          pkg.price,
          paidAmount,
          now
        );
      const subscriptionId = Number(subInfo.lastInsertRowid);

      if (paidAmount > 0) {
        this.db
          .prepare(
            'INSERT INTO payments (subscriptionId, studentId, amount, paidAt, type) VALUES (?, ?, ?, ?, ?)'
          )
          .run(subscriptionId, targetStudentId!, paidAmount, now, 'registration');
      }

      // Permanently record card barcode & advance barcode counter if it's a 200... EAN-13 card
      const extracted = extractCounterFrom200Barcode(barcode);
      this.db
        .prepare(
          'INSERT OR IGNORE INTO issued_barcodes (barcode, sequenceNum, createdAt, printedAt) VALUES (?, ?, ?, ?)'
        )
        .run(barcode, extracted, now, now);

      if (extracted > 0) {
        const cur = Number(
          (
            this.db.prepare("SELECT value FROM app_meta WHERE key = 'barcodeCounter'").get() as {
              value: string;
            }
          )?.value || '0'
        );
        if (extracted > cur) {
          this.db
            .prepare("INSERT INTO app_meta (key, value) VALUES ('barcodeCounter', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
            .run(String(extracted));
        }
      }

      return { studentId: targetStudentId!, subscriptionId };
    });

    return tx();
  }

  // ================= ATTENDANCE SCANNER =================

  scanAttendance(input: {
    barcode?: string;
    studentId?: number;
    subscriptionId?: number;
    actorName?: string;
    clientMutationId?: string;
    nowIso?: string;
  }): ScanOutcome {
    const tx = this.db.transaction((): ScanOutcome => {
      if (input.clientMutationId) {
        const prev = this.db
          .prepare('SELECT resultJson FROM processed_mutations WHERE clientMutationId = ?')
          .get(input.clientMutationId) as { resultJson: string } | undefined;
        if (prev) {
          return JSON.parse(prev.resultJson) as ScanOutcome;
        }
      }

      let studentRow:
        | { id: number; fullName: string; parentPhone: string; level: Level; createdAt: string }
        | undefined;
      let subsPool: Subscription[] = [];

      if (input.subscriptionId) {
        const subList = this.getEnrichedSubscriptions('WHERE sub.id = ?', [input.subscriptionId]);
        if (subList.length === 0) {
          return { status: 'not_enrolled' };
        }
        studentRow = this.db
          .prepare('SELECT * FROM students WHERE id = ?')
          .get(subList[0].studentId) as typeof studentRow;
        subsPool = subList;
      } else if (input.barcode) {
        const cleanBarcode = input.barcode.trim();
        const card = this.db
          .prepare('SELECT studentId FROM cards WHERE barcode = ?')
          .get(cleanBarcode) as { studentId: number } | undefined;
        if (!card) {
          const pkgRow = this.db
            .prepare('SELECT * FROM packages WHERE barcode = ?')
            .get(cleanBarcode) as PackageItem | undefined;
          if (pkgRow) {
            const subj = this.db
              .prepare(
                `SELECT s.*, t.name as teacherName, t.percentage as teacherPercentage
                 FROM subjects s
                 JOIN teachers t ON t.id = s.teacherId
                 WHERE s.id = ?`
              )
              .get(pkgRow.subjectId) as Subject | undefined;
            if (subj) {
              return {
                status: 'package_session_prompt',
                pkg: pkgRow,
                subject: subj,
                defaultSessionPrice: this.getDropInSessionPrice(),
              };
            }
          }
          const staffMatch = this.db
            .prepare('SELECT id FROM staff WHERE badgeCode = ?')
            .get(cleanBarcode) as { id: number } | undefined;
          if (staffMatch) {
            const staffOutcome = this.executeStaffScanInTx({
              staffId: staffMatch.id,
              actorName: input.actorName,
              clientMutationId: input.clientMutationId,
              nowIso: input.nowIso,
            });
            if (staffOutcome.status !== 'unknown_staff_card') {
              return staffOutcome;
            }
          }
          return { status: 'unknown_card' };
        }
        studentRow = this.db
          .prepare('SELECT * FROM students WHERE id = ?')
          .get(card.studentId) as typeof studentRow;
        subsPool = this.getEnrichedSubscriptions('WHERE sub.barcode = ?', [cleanBarcode]);
      } else if (input.studentId) {
        studentRow = this.db
          .prepare('SELECT * FROM students WHERE id = ?')
          .get(input.studentId) as typeof studentRow;
        if (!studentRow) {
          return { status: 'not_enrolled' };
        }
        subsPool = this.getEnrichedSubscriptions('WHERE sub.studentId = ?', [input.studentId]);
      } else {
        return { status: 'unknown_card' };
      }

      if (!studentRow) {
        return { status: 'unknown_card' };
      }
      const student = this.hydrateStudent(studentRow);

      if (subsPool.length === 0) {
        return { status: 'not_enrolled', student };
      }

      const groups = this.listGroups();
      const groupsMap = new Map<number, GroupItem>(groups.map((g) => [g.id, g]));

      let chosenSub: Subscription | null = null;
      if (input.subscriptionId) {
        if (subsPool[0].status === 'cancelled') {
          return { status: 'not_enrolled', student };
        }
        if (subsPool[0].remainingSessions <= 0) {
          return { status: 'depleted', student, subscriptions: subsPool };
        }
        chosenSub = subsPool[0];
      } else {
        const decision = resolveSubscriptionForScan(subsPool, groupsMap, new Date());
        if (decision.kind === 'none') {
          return { status: 'not_enrolled', student };
        }
        if (decision.kind === 'depleted') {
          return { status: 'depleted', student, subscriptions: decision.subscriptions };
        }
        if (decision.kind === 'choose') {
          return { status: 'choose_subject', student, options: decision.options };
        }
        chosenSub = decision.subscription;
      }

      // Deduct session + create attendance + create WhatsApp message atomically
      const now = this.nowIso();
      const subject = this.db
        .prepare(
          `SELECT s.*, t.percentage as teacherPercentage, t.name as teacherName
           FROM subjects s JOIN teachers t ON t.id = s.teacherId
           WHERE s.id = ?`
        )
        .get(chosenSub.subjectId) as Subject & { teacherPercentage: number; teacherName: string };

      const newRemaining = chosenSub.remainingSessions - 1;
      this.db
        .prepare('UPDATE subscriptions SET remainingSessions = ? WHERE id = ?')
        .run(newRemaining, chosenSub.id);

      const sessionValue = calculateSessionValue(chosenSub.price, chosenSub.totalSessions);
      const attInfo = this.db
        .prepare(
          `INSERT INTO attendances
           (studentId, subscriptionId, subjectId, teacherId, attendedAt, sessionValue, teacherPercentage, teacherPayoutId)
           VALUES (?, ?, ?, ?, ?, ?, ?, NULL)`
        )
        .run(
          student.id,
          chosenSub.id,
          chosenSub.subjectId,
          subject.teacherId,
          now,
          sessionValue,
          subject.teacherPercentage
        );
      const attendanceId = Number(attInfo.lastInsertRowid);

      // Total credit across student's active/non-cancelled subscriptions
      const studentSubs = this.db
        .prepare("SELECT price, paidAmount FROM subscriptions WHERE studentId = ? AND status != 'cancelled'")
        .all(student.id) as Array<{ price: number; paidAmount: number }>;
      const totalStudentCredit = studentSubs.reduce(
        (acc, s) => acc + calculateCredit(s.price, s.paidAmount),
        0
      );

      const msgBody = buildAttendanceMessageText({
        studentName: student.fullName,
        subjectName: subject.name,
        attendedAt: now,
        remainingSessions: newRemaining,
        totalSessions: chosenSub.totalSessions,
        creditRemaining: totalStudentCredit,
      });

      const msgInfo = this.db
        .prepare(
          `INSERT INTO message_queue
           (attendanceId, studentId, studentName, parentPhone, body, status, createdAt)
           VALUES (?, ?, ?, ?, ?, 'pending', ?)`
        )
        .run(attendanceId, student.id, student.fullName, student.parentPhone, msgBody, now);

      const updatedSub: Subscription = {
        ...chosenSub,
        remainingSessions: newRemaining,
      };
      const attendance: AttendanceRecord = {
        id: attendanceId,
        studentId: student.id,
        subscriptionId: chosenSub.id,
        subjectId: chosenSub.subjectId,
        teacherId: subject.teacherId,
        attendedAt: now,
        sessionValue,
        teacherPercentage: subject.teacherPercentage,
        teacherPayoutId: null,
        studentName: student.fullName,
        subjectName: subject.name,
        teacherName: subject.teacherName,
      };
      const message: MessageQueueItem = {
        id: Number(msgInfo.lastInsertRowid),
        attendanceId,
        studentId: student.id,
        studentName: student.fullName,
        parentPhone: student.parentPhone,
        body: msgBody,
        status: 'pending',
        createdAt: now,
      };

      const outcome: ScanOutcome = {
        status: 'success',
        student,
        subscription: updatedSub,
        attendance,
        creditRemaining: totalStudentCredit,
        message,
      };

      if (input.clientMutationId) {
        this.db
          .prepare(
            'INSERT INTO processed_mutations (clientMutationId, resultJson, createdAt) VALUES (?, ?, ?)'
          )
          .run(input.clientMutationId, JSON.stringify(outcome), now);
      }

      return outcome;
    });

    return tx();
  }

  recordPackageSession(input: {
    packageId: number;
    studentName: string;
    studentId?: number | null;
    amount?: number;
    clientMutationId?: string;
  }): Extract<ScanOutcome, { status: 'package_session_success' }> {
    const tx = this.db.transaction(() => {
      if (input.clientMutationId) {
        const prev = this.db
          .prepare('SELECT resultJson FROM processed_mutations WHERE clientMutationId = ?')
          .get(input.clientMutationId) as { resultJson: string } | undefined;
        if (prev) {
          return JSON.parse(prev.resultJson) as Extract<
            ScanOutcome,
            { status: 'package_session_success' }
          >;
        }
      }

      const pkg = this.db.prepare('SELECT * FROM packages WHERE id = ?').get(input.packageId) as
        | PackageItem
        | undefined;
      if (!pkg) {
        throw new Error('الباقة غير موجودة');
      }

      const subject = this.db
        .prepare(
          `SELECT s.*, t.name as teacherName, t.percentage as teacherPercentage
           FROM subjects s
           JOIN teachers t ON t.id = s.teacherId
           WHERE s.id = ?`
        )
        .get(pkg.subjectId) as
        | (Subject & { teacherName: string; teacherPercentage: number })
        | undefined;
      if (!subject) {
        throw new Error('المادة غير موجودة');
      }

      let linkedStudentId: number | null = null;
      let cleanName = (input.studentName ?? '').trim();
      if (input.studentId) {
        const st = this.db
          .prepare('SELECT id, fullName FROM students WHERE id = ?')
          .get(Number(input.studentId)) as { id: number; fullName: string } | undefined;
        if (st) {
          linkedStudentId = st.id;
          if (!cleanName) cleanName = st.fullName;
        }
      }
      if (!cleanName) {
        throw new Error('أدخل اسم التلميذ لتسجيل الحصة');
      }

      const defaultAmt = this.getDropInSessionPrice();
      const amount =
        input.amount !== undefined && input.amount !== null
          ? Math.round(Number(input.amount) * 100) / 100
          : defaultAmt;
      if (!Number.isFinite(amount) || amount <= 0) {
        throw new Error('مبلغ الحصة يجب أن يكون أكبر من 0');
      }

      const now = this.nowIso();
      const payInfo = this.db
        .prepare(
          `INSERT INTO payments
           (subscriptionId, studentId, packageId, walkInStudentName, amount, paidAt, type)
           VALUES (NULL, ?, ?, ?, ?, ?, 'session_dropin')`
        )
        .run(linkedStudentId, pkg.id, cleanName, amount, now);
      const paymentId = Number(payInfo.lastInsertRowid);

      const attInfo = this.db
        .prepare(
          `INSERT INTO attendances
           (studentId, subscriptionId, subjectId, teacherId, packageId, walkInStudentName, paymentId, attendedAt, sessionValue, teacherPercentage, teacherPayoutId)
           VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
        )
        .run(
          linkedStudentId,
          subject.id,
          subject.teacherId,
          pkg.id,
          cleanName,
          paymentId,
          now,
          amount,
          subject.teacherPercentage
        );
      const attendanceId = Number(attInfo.lastInsertRowid);

      const attendance: AttendanceRecord = {
        id: attendanceId,
        studentId: linkedStudentId,
        subscriptionId: null,
        subjectId: subject.id,
        teacherId: subject.teacherId,
        packageId: pkg.id,
        walkInStudentName: cleanName,
        paymentId,
        attendedAt: now,
        sessionValue: amount,
        teacherPercentage: subject.teacherPercentage,
        teacherPayoutId: null,
        studentName: cleanName,
        subjectName: subject.name,
        teacherName: subject.teacherName,
        packageName: pkg.name,
        isDropIn: true,
      };

      const payment: PaymentRecord = {
        id: paymentId,
        subscriptionId: null,
        studentId: linkedStudentId,
        packageId: pkg.id,
        walkInStudentName: cleanName,
        amount,
        paidAt: now,
        type: 'session_dropin',
        studentName: cleanName,
        subjectName: subject.name,
        packageName: pkg.name,
      };

      const outcome: Extract<ScanOutcome, { status: 'package_session_success' }> = {
        status: 'package_session_success',
        pkg,
        subject,
        studentName: cleanName,
        studentId: linkedStudentId,
        amount,
        attendance,
        payment,
      };

      if (input.clientMutationId) {
        this.db
          .prepare(
            'INSERT INTO processed_mutations (clientMutationId, resultJson, createdAt) VALUES (?, ?, ?)'
          )
          .run(input.clientMutationId, JSON.stringify(outcome), now);
      }

      return outcome;
    });

    return tx();
  }

  cancelSubscriptionWithRefund(
    subscriptionId: number,
    customRefundAmount?: number
  ): {
    subscription: Subscription;
    refundPayment: PaymentRecord | null;
    usedSessions: number;
    sessionValue: number;
    deductedAmount: number;
    refundAmount: number;
  } {
    const tx = this.db.transaction(() => {
      const sub = this.db
        .prepare('SELECT * FROM subscriptions WHERE id = ?')
        .get(subscriptionId) as Subscription | undefined;
      if (!sub) {
        throw new Error('الاشتراك غير موجود');
      }
      if (sub.status === 'cancelled') {
        throw new Error('هذا الاشتراك ملغى مسبقا');
      }

      const calc = calculateSubscriptionCancelRefund({
        price: sub.price,
        paidAmount: sub.paidAmount,
        totalSessions: sub.totalSessions,
        remainingSessions: sub.remainingSessions,
      });

      const refundAmount =
        customRefundAmount !== undefined && customRefundAmount !== null
          ? Math.round(Number(customRefundAmount) * 100) / 100
          : calc.refundAmount;

      if (!Number.isFinite(refundAmount) || refundAmount < 0 || refundAmount > sub.paidAmount + 0.01) {
        throw new Error(`مبلغ الاسترجاع يجب أن يكون بين 0 و ${sub.paidAmount} دج`);
      }

      const appliedRefund = Math.min(sub.paidAmount, refundAmount);
      const netPaidAfterRefund = Math.max(
        0,
        Math.round((sub.paidAmount - appliedRefund) * 100) / 100
      );
      const settledPrice =
        appliedRefund > 0
          ? netPaidAfterRefund
          : Math.max(calc.deductedAmount, netPaidAfterRefund);

      const now = this.nowIso();

      this.db
        .prepare(
          `UPDATE subscriptions
           SET status = 'cancelled',
               cancelledAt = ?,
               refundedAmount = ?,
               remainingSessions = 0,
               paidAmount = ?,
               price = ?
           WHERE id = ?`
        )
        .run(now, appliedRefund, netPaidAfterRefund, settledPrice, subscriptionId);

      let refundPayment: PaymentRecord | null = null;
      if (appliedRefund > 0) {
        const negAmount = -appliedRefund;
        const pInfo = this.db
          .prepare(
            `INSERT INTO payments
             (subscriptionId, studentId, packageId, walkInStudentName, amount, paidAt, type)
             VALUES (?, ?, ?, NULL, ?, ?, 'refund')`
          )
          .run(subscriptionId, sub.studentId, sub.packageId, negAmount, now);
        refundPayment = {
          id: Number(pInfo.lastInsertRowid),
          subscriptionId,
          studentId: sub.studentId,
          packageId: sub.packageId,
          amount: negAmount,
          paidAt: now,
          type: 'refund',
        };
      }

      const updatedSub = this.getEnrichedSubscriptions('WHERE sub.id = ?', [subscriptionId])[0];
      return {
        subscription: updatedSub,
        refundPayment,
        usedSessions: calc.usedSessions,
        sessionValue: calc.sessionValue,
        deductedAmount: calc.deductedAmount,
        refundAmount: appliedRefund,
      };
    });

    return tx();
  }

  undoAttendance(attendanceId: number): {
    attendanceId: number;
    studentId: number | null;
    subscription: Subscription | null;
  } {
    const tx = this.db.transaction(() => {
      const att = this.db
        .prepare('SELECT * FROM attendances WHERE id = ?')
        .get(attendanceId) as AttendanceRecord | undefined;
      if (!att) {
        throw new Error('عملية الحضور غير موجودة');
      }
      if (att.teacherPayoutId !== null) {
        throw new Error('لا يمكن التراجع عن حضور تمت تسويته مع الأستاذ مسبقا');
      }

      // Cancel unsent or failed queued messages linked to this mistaken attendance
      this.db
        .prepare(
          "DELETE FROM message_queue WHERE attendanceId = ? AND status IN ('pending', 'failed')"
        )
        .run(attendanceId);
      this.db
        .prepare('UPDATE message_queue SET attendanceId = NULL WHERE attendanceId = ?')
        .run(attendanceId);

      this.db.prepare('DELETE FROM attendances WHERE id = ?').run(attendanceId);

      if (att.subscriptionId === null) {
        if (att.paymentId) {
          this.db.prepare('DELETE FROM payments WHERE id = ?').run(att.paymentId);
        }
        return {
          attendanceId,
          studentId: att.studentId,
          subscription: null,
        };
      }

      this.db
        .prepare(
          "UPDATE subscriptions SET remainingSessions = MIN(totalSessions, remainingSessions + 1) WHERE id = ? AND status != 'cancelled'"
        )
        .run(att.subscriptionId);

      const updatedSub =
        this.getEnrichedSubscriptions('WHERE sub.id = ?', [att.subscriptionId])[0] ?? null;

      return {
        attendanceId,
        studentId: att.studentId,
        subscription: updatedSub,
      };
    });

    return tx();
  }

  updateAttendanceSubscription(attendanceId: number, newSubscriptionId: number): AttendanceRecord {
    const tx = this.db.transaction(() => {
      const att = this.db
        .prepare('SELECT * FROM attendances WHERE id = ?')
        .get(attendanceId) as AttendanceRecord | undefined;
      if (!att) {
        throw new Error('عملية الحضور غير موجودة');
      }
      if (att.teacherPayoutId !== null) {
        throw new Error('لا يمكن تعديل حضور تمت تسويته مع الأستاذ مسبقا');
      }
      if (att.subscriptionId === null || att.studentId === null) {
        throw new Error('لا يمكن نقل حصة الدفع الفردي إلى اشتراك؛ يمكنك التراجع عنها');
      }

      if (att.subscriptionId === newSubscriptionId) {
        const current = this.db
          .prepare(
            `SELECT a.*, st.fullName as studentName, subj.name as subjectName, t.name as teacherName
             FROM attendances a
             LEFT JOIN students st ON st.id = a.studentId
             JOIN subjects subj ON subj.id = a.subjectId
             JOIN teachers t ON t.id = a.teacherId
             WHERE a.id = ?`
          )
          .get(attendanceId) as AttendanceRecord;
        return current;
      }

      const newSub = this.db
        .prepare('SELECT * FROM subscriptions WHERE id = ?')
        .get(newSubscriptionId) as Subscription | undefined;
      if (!newSub) {
        throw new Error('الاشتراك المختار غير موجود');
      }
      if (newSub.status === 'cancelled') {
        throw new Error('لا يمكن نقل الحصة إلى اشتراك ملغى');
      }
      if (newSub.studentId !== att.studentId) {
        throw new Error('الاشتراك المختار لا يتبع نفس التلميذ');
      }
      if (newSub.remainingSessions <= 0) {
        throw new Error('رصيد الحصص في هذا الاشتراك منتهٍ');
      }

      const subject = this.db
        .prepare(
          `SELECT s.*, t.percentage as teacherPercentage, t.name as teacherName
           FROM subjects s JOIN teachers t ON t.id = s.teacherId
           WHERE s.id = ?`
        )
        .get(newSub.subjectId) as Subject & { teacherPercentage: number; teacherName: string };
      if (!subject) {
        throw new Error('المادة غير موجودة');
      }

      // Restore 1 session to old subscription and deduct 1 from new subscription
      this.db
        .prepare(
          "UPDATE subscriptions SET remainingSessions = MIN(totalSessions, remainingSessions + 1) WHERE id = ? AND status != 'cancelled'"
        )
        .run(att.subscriptionId);

      const newRemaining = newSub.remainingSessions - 1;
      this.db
        .prepare('UPDATE subscriptions SET remainingSessions = ? WHERE id = ?')
        .run(newRemaining, newSub.id);

      const sessionValue = calculateSessionValue(newSub.price, newSub.totalSessions);
      this.db
        .prepare(
          `UPDATE attendances
           SET subscriptionId = ?, subjectId = ?, teacherId = ?, sessionValue = ?, teacherPercentage = ?
           WHERE id = ?`
        )
        .run(
          newSub.id,
          newSub.subjectId,
          subject.teacherId,
          sessionValue,
          subject.teacherPercentage,
          attendanceId
        );

      const student = this.db
        .prepare('SELECT fullName FROM students WHERE id = ?')
        .get(att.studentId) as { fullName: string };
      const studentSubs = this.db
        .prepare("SELECT price, paidAmount FROM subscriptions WHERE studentId = ? AND status != 'cancelled'")
        .all(att.studentId) as Array<{ price: number; paidAmount: number }>;
      const totalStudentCredit = studentSubs.reduce(
        (acc, s) => acc + calculateCredit(s.price, s.paidAmount),
        0
      );

      const updatedMsgBody = buildAttendanceMessageText({
        studentName: student.fullName,
        subjectName: subject.name,
        attendedAt: att.attendedAt,
        remainingSessions: newRemaining,
        totalSessions: newSub.totalSessions,
        creditRemaining: totalStudentCredit,
      });

      this.db
        .prepare("UPDATE message_queue SET body = ? WHERE attendanceId = ? AND status = 'pending'")
        .run(updatedMsgBody, attendanceId);

      return {
        ...att,
        subscriptionId: newSub.id,
        subjectId: newSub.subjectId,
        teacherId: subject.teacherId,
        sessionValue,
        teacherPercentage: subject.teacherPercentage,
        studentName: student.fullName,
        subjectName: subject.name,
        teacherName: subject.teacherName,
      };
    });

    return tx();
  }

  updateSubscriptionDetails(
    subscriptionId: number,
    input: { remainingSessions?: number; totalSessions?: number; groupId?: number | null }
  ): Subscription {
    const tx = this.db.transaction(() => {
      const sub = this.db
        .prepare('SELECT * FROM subscriptions WHERE id = ?')
        .get(subscriptionId) as Subscription | undefined;
      if (!sub) {
        throw new Error('الاشتراك غير موجود');
      }

      const nextTotal =
        input.totalSessions !== undefined ? Number(input.totalSessions) : sub.totalSessions;
      if (!Number.isInteger(nextTotal) || nextTotal <= 0) {
        throw new Error('إجمالي الحصص يجب أن يكون عددا صحيحا موجبا');
      }

      const nextRemaining =
        input.remainingSessions !== undefined
          ? Number(input.remainingSessions)
          : Math.min(sub.remainingSessions, nextTotal);
      if (!Number.isInteger(nextRemaining) || nextRemaining < 0 || nextRemaining > nextTotal) {
        throw new Error(`الحصص المتبقية يجب أن تكون بين 0 و ${nextTotal}`);
      }

      let nextGroupId: number | null = sub.groupId;
      if (input.groupId !== undefined) {
        if (input.groupId === null) {
          nextGroupId = null;
        } else {
          const grp = this.db
            .prepare('SELECT id FROM groups WHERE id = ? AND subjectId = ?')
            .get(Number(input.groupId), sub.subjectId);
          if (!grp) {
            throw new Error('القسم المختار لا يتبع هذه المادة');
          }
          nextGroupId = Number(input.groupId);
        }
      }

      this.db
        .prepare(
          'UPDATE subscriptions SET totalSessions = ?, remainingSessions = ?, groupId = ? WHERE id = ?'
        )
        .run(nextTotal, nextRemaining, nextGroupId, subscriptionId);

      return this.getEnrichedSubscriptions('WHERE sub.id = ?', [subscriptionId])[0];
    });

    return tx();
  }

  renewSubscription(input: {
    oldSubscriptionId: number;
    packageId: number;
    paidAmount: number;
  }): Subscription {
    const tx = this.db.transaction(() => {
      const oldSub = this.db
        .prepare('SELECT * FROM subscriptions WHERE id = ?')
        .get(input.oldSubscriptionId) as Subscription | undefined;
      if (!oldSub) throw new Error('الاشتراك غير موجود');

      const allSameSubject = this.db
        .prepare(
          'SELECT remainingSessions, status FROM subscriptions WHERE studentId = ? AND subjectId = ?'
        )
        .all(oldSub.studentId, oldSub.subjectId) as Array<{
        remainingSessions: number;
        status?: 'active' | 'cancelled';
      }>;

      if (!canRenewSubscription(allSameSubject)) {
        throw new Error('لا يمكن تجديد الاشتراك قبل نفاد الحصص المتبقية');
      }

      const pkg = this.db.prepare('SELECT * FROM packages WHERE id = ?').get(input.packageId) as
        | PackageItem
        | undefined;
      if (!pkg || pkg.subjectId !== oldSub.subjectId) {
        throw new Error('اختر باقة تابعة لنفس المادة');
      }

      const paidAmount = Number(input.paidAmount ?? 0);
      if (!Number.isFinite(paidAmount) || paidAmount < 0 || paidAmount > pkg.price) {
        throw new Error('المبلغ المدفوع غير صالح');
      }

      const now = this.nowIso();
      const info = this.db
        .prepare(
          `INSERT INTO subscriptions
           (studentId, subjectId, packageId, groupId, barcode, totalSessions, remainingSessions, price, paidAmount, createdAt)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          oldSub.studentId,
          oldSub.subjectId,
          pkg.id,
          oldSub.groupId,
          oldSub.barcode,
          pkg.sessionsCount,
          pkg.sessionsCount,
          pkg.price,
          paidAmount,
          now
        );
      const newSubId = Number(info.lastInsertRowid);

      if (paidAmount > 0) {
        this.db
          .prepare(
            'INSERT INTO payments (subscriptionId, studentId, amount, paidAt, type) VALUES (?, ?, ?, ?, ?)'
          )
          .run(newSubId, oldSub.studentId, paidAmount, now, 'renewal');
      }

      return this.getEnrichedSubscriptions('WHERE sub.id = ?', [newSubId])[0];
    });

    return tx();
  }

  // ================= CREDITS & SETTLEMENTS =================

  listCredits() {
    const rows = this.db
      .prepare(
        `SELECT sub.id as subscriptionId,
                sub.studentId,
                st.fullName as studentName,
                st.parentPhone,
                subj.name as subjectName,
                sub.price,
                sub.paidAmount,
                (sub.price - sub.paidAmount) as credit
         FROM subscriptions sub
         JOIN students st ON st.id = sub.studentId
         JOIN subjects subj ON subj.id = sub.subjectId
         WHERE sub.status != 'cancelled' AND (sub.price - sub.paidAmount) > 0.01
         ORDER BY credit DESC, sub.id DESC`
      )
      .all() as Array<{
      subscriptionId: number;
      studentId: number;
      studentName: string;
      parentPhone: string;
      subjectName: string;
      price: number;
      paidAmount: number;
      credit: number;
    }>;

    const recentSettlements = this.db
      .prepare(
        `SELECT p.id, p.subscriptionId, p.studentId, p.amount, p.paidAt, p.type,
                st.fullName as studentName, subj.name as subjectName
         FROM payments p
         JOIN students st ON st.id = p.studentId
         JOIN subscriptions sub ON sub.id = p.subscriptionId
         JOIN subjects subj ON subj.id = sub.subjectId
         WHERE p.type = 'credit_settlement'
         ORDER BY p.paidAt DESC, p.id DESC
         LIMIT 15`
      )
      .all() as PaymentRecord[];

    return {
      debts: rows,
      totalCount: rows.length,
      totalAmount: rows.reduce((acc, r) => acc + r.credit, 0),
      recentSettlements,
    };
  }

  settleCredit(subscriptionId: number, amount: number): PaymentRecord {
    const tx = this.db.transaction(() => {
      const sub = this.db
        .prepare('SELECT * FROM subscriptions WHERE id = ?')
        .get(subscriptionId) as Subscription | undefined;
      if (!sub) throw new Error('الاشتراك غير موجود');
      if (sub.status === 'cancelled') throw new Error('لا يمكن تسوية كريدي اشتراك ملغى');

      const credit = calculateCredit(sub.price, sub.paidAmount);
      if (credit <= 0) throw new Error('لا يوجد دين على هذا الاشتراك');
      if (!Number.isFinite(amount) || amount <= 0 || amount > credit + 0.01) {
        throw new Error(`المبلغ يجب أن يكون بين 1 و ${credit} دج`);
      }

      const applied = Math.min(amount, credit);
      const now = this.nowIso();
      this.db
        .prepare('UPDATE subscriptions SET paidAmount = paidAmount + ? WHERE id = ?')
        .run(applied, subscriptionId);

      const info = this.db
        .prepare(
          "INSERT INTO payments (subscriptionId, studentId, amount, paidAt, type) VALUES (?, ?, ?, ?, 'credit_settlement')"
        )
        .run(subscriptionId, sub.studentId, applied, now);

      return {
        id: Number(info.lastInsertRowid),
        subscriptionId,
        studentId: sub.studentId,
        amount: applied,
        paidAt: now,
        type: 'credit_settlement' as const,
      };
    });

    return tx();
  }

  undoCreditSettlement(paymentId: number): void {
    const tx = this.db.transaction(() => {
      const payment = this.db
        .prepare('SELECT * FROM payments WHERE id = ?')
        .get(paymentId) as PaymentRecord | undefined;
      if (!payment || payment.type !== 'credit_settlement') {
        throw new Error('التسوية غير موجودة');
      }
      this.db
        .prepare('UPDATE subscriptions SET paidAmount = MAX(0, paidAmount - ?) WHERE id = ?')
        .run(payment.amount, payment.subscriptionId);
      this.db.prepare('DELETE FROM payments WHERE id = ?').run(paymentId);
    });

    tx();
  }

  // ================= TEACHERS & PAYOUTS =================

  getTeachersOverview(includeFinance = true) {
    const teachers = this.listTeachers();
    const subjects = this.listSubjects();
    const todayDow = new Date().getDay();
    const todayGroups = this.db
      .prepare(
        `SELECT g.*, s.name as subjectName, s.level as subjectLevel, t.name as teacherName, t.id as teacherId
         FROM groups g
         JOIN subjects s ON s.id = g.subjectId
         JOIN teachers t ON t.id = s.teacherId
         WHERE g.dayOfWeek = ?
         ORDER BY g.timeHHMM ASC`
      )
      .all(todayDow) as Array<
      GroupItem & { subjectName: string; subjectLevel: Level; teacherName: string; teacherId: number }
    >;

    if (!includeFinance) {
      return {
        todayGroups,
        teachers: teachers.map((t) => ({
          id: t.id,
          name: t.name,
          createdAt: t.createdAt,
          subjects: subjects
            .filter((s) => s.teacherId === t.id)
            .map(({ teacherPercentage: _tp, ...s }) => s),
        })),
      };
    }

    const unpaidStats = this.db
      .prepare(
        `SELECT teacherId,
                COUNT(*) as unpaidSessions,
                COALESCE(SUM(sessionValue * teacherPercentage / 100.0), 0) as unpaidAmount
         FROM attendances
         WHERE teacherPayoutId IS NULL
         GROUP BY teacherId`
      )
      .all() as Array<{ teacherId: number; unpaidSessions: number; unpaidAmount: number }>;

    const unpaidMap = new Map(unpaidStats.map((u) => [u.teacherId, u]));

    return {
      todayGroups,
      teachers: teachers.map((t) => ({
        ...t,
        subjects: subjects.filter((s) => s.teacherId === t.id),
        unpaidSessions: unpaidMap.get(t.id)?.unpaidSessions ?? 0,
        unpaidAmount: Math.round((unpaidMap.get(t.id)?.unpaidAmount ?? 0) * 100) / 100,
      })),
    };
  }

  getTeacherProfile(teacherId: number, includeFinance: boolean) {
    const teacher = this.db.prepare('SELECT * FROM teachers WHERE id = ?').get(teacherId) as
      | Teacher
      | undefined;
    if (!teacher) return null;

    const subjects = this.listSubjects().filter((s) => s.teacherId === teacherId);
    const subjectIds = subjects.map((s) => s.id);
    const groups = subjectIds.length
      ? (this.db
          .prepare(
            `SELECT g.*, s.name as subjectName, s.level as subjectLevel
             FROM groups g JOIN subjects s ON s.id = g.subjectId
             WHERE g.subjectId IN (${subjectIds.map(() => '?').join(',')})
             ORDER BY g.dayOfWeek ASC, g.timeHHMM ASC`
          )
          .all(...subjectIds) as Array<GroupItem & { subjectName: string; subjectLevel: Level }>)
      : [];

    const students = subjectIds.length
      ? (this.db
          .prepare(
            `SELECT sub.id as subscriptionId,
                    sub.studentId,
                    st.fullName as studentName,
                    st.parentPhone,
                    st.level,
                    sub.subjectId,
                    subj.name as subjectName,
                    sub.groupId,
                    grp.name as groupName,
                    sub.remainingSessions,
                    sub.totalSessions
             FROM subscriptions sub
             JOIN students st ON st.id = sub.studentId
             JOIN subjects subj ON subj.id = sub.subjectId
             LEFT JOIN groups grp ON grp.id = sub.groupId
             WHERE sub.subjectId IN (${subjectIds.map(() => '?').join(',')})
               AND sub.remainingSessions > 0
               AND sub.status != 'cancelled'
             ORDER BY st.fullName ASC`
          )
          .all(...subjectIds) as Array<{
          subscriptionId: number;
          studentId: number;
          studentName: string;
          parentPhone: string;
          level: Level;
          subjectId: number;
          subjectName: string;
          groupId: number | null;
          groupName: string | null;
          remainingSessions: number;
          totalSessions: number;
        }>)
      : [];

    if (!includeFinance) {
      return {
        teacher: {
          id: teacher.id,
          name: teacher.name,
          createdAt: teacher.createdAt,
        },
        subjects: subjects.map(({ teacherPercentage: _tp, ...s }) => s),
        groups,
        stats: null,
        monthlyIncome: [],
        students,
        payouts: [],
      };
    }

    const attendances = this.db
      .prepare(
        `SELECT a.*, sub.groupId
         FROM attendances a
         LEFT JOIN subscriptions sub ON sub.id = a.subscriptionId
         WHERE a.teacherId = ?
         ORDER BY a.attendedAt DESC`
      )
      .all(teacherId) as Array<AttendanceRecord & { groupId: number | null }>;

    let unpaidAmount = 0;
    let paidAmount = 0;
    const monthlyMap = new Map<
      string,
      {
        month: string;
        sessionsCount: number;
        totalShare: number;
        unpaidSessions: number;
        unpaidShare: number;
        isFullyPaid: boolean;
      }
    >();

    for (const a of attendances) {
      const share = calculateTeacherShare(a.sessionValue, a.teacherPercentage);
      if (a.teacherPayoutId === null) unpaidAmount += share;
      else paidAmount += share;

      const month = a.attendedAt.slice(0, 7);
      const entry = monthlyMap.get(month) ?? {
        month,
        sessionsCount: 0,
        totalShare: 0,
        unpaidSessions: 0,
        unpaidShare: 0,
        isFullyPaid: true,
      };
      entry.sessionsCount += 1;
      entry.totalShare = Math.round((entry.totalShare + share) * 100) / 100;
      if (a.teacherPayoutId === null) {
        entry.unpaidSessions += 1;
        entry.unpaidShare = Math.round((entry.unpaidShare + share) * 100) / 100;
        entry.isFullyPaid = false;
      }
      monthlyMap.set(month, entry);
    }

    const payouts = this.db
      .prepare('SELECT * FROM teacher_payouts WHERE teacherId = ? ORDER BY createdAt DESC, id DESC')
      .all(teacherId) as TeacherPayout[];

    return {
      teacher,
      subjects,
      groups,
      stats: {
        completedSessions: attendances.length,
        unpaidAmount: Math.round(unpaidAmount * 100) / 100,
        paidAmount: Math.round(paidAmount * 100) / 100,
      },
      monthlyIncome: Array.from(monthlyMap.values()).sort((a, b) =>
        b.month.localeCompare(a.month)
      ),
      students,
      payouts,
    };
  }

  payTeacher(teacherId: number, monthYYYYMM?: string): TeacherPayout {
    const tx = this.db.transaction(() => {
      const teacher = this.db.prepare('SELECT * FROM teachers WHERE id = ?').get(teacherId) as
        | Teacher
        | undefined;
      if (!teacher) throw new Error('الأستاذ غير موجود');

      const allUnpaid = this.db
        .prepare('SELECT * FROM attendances WHERE teacherId = ? AND teacherPayoutId IS NULL')
        .all(teacherId) as AttendanceRecord[];

      const targetAttendances = monthYYYYMM
        ? filterUnpaidAttendancesForMonth(allUnpaid, teacherId, monthYYYYMM)
        : allUnpaid;

      if (targetAttendances.length === 0) {
        throw new Error('لا توجد حصص غير مدفوعة للتسوية');
      }

      const amount =
        Math.round(
          targetAttendances.reduce(
            (acc, a) => acc + calculateTeacherShare(a.sessionValue, a.teacherPercentage),
            0
          ) * 100
        ) / 100;

      const labelMonth = monthYYYYMM || this.nowIso().slice(0, 7);
      const now = this.nowIso();

      const info = this.db
        .prepare(
          'INSERT INTO teacher_payouts (teacherId, amount, sessionsCount, month, createdAt) VALUES (?, ?, ?, ?, ?)'
        )
        .run(teacherId, amount, targetAttendances.length, labelMonth, now);
      const payoutId = Number(info.lastInsertRowid);

      const updateStmt = this.db.prepare(
        'UPDATE attendances SET teacherPayoutId = ? WHERE id = ?'
      );
      for (const att of targetAttendances) {
        updateStmt.run(payoutId, att.id);
      }

      return {
        id: payoutId,
        teacherId,
        teacherName: teacher.name,
        amount,
        sessionsCount: targetAttendances.length,
        month: labelMonth,
        createdAt: now,
      };
    });

    return tx();
  }

  // ================= DASHBOARD, MESSAGES, REVENUE, ADMIN =================

  getDashboardSummary(includeFinanceMetrics: boolean) {
    const today = this.todayPrefix();
    const studentCount = (
      this.db.prepare('SELECT COUNT(*) as cnt FROM students').get() as { cnt: number }
    ).cnt;
    const todayAttendanceCount = (
      this.db
        .prepare('SELECT COUNT(*) as cnt FROM attendances WHERE substr(attendedAt, 1, 10) = ?')
        .get(today) as { cnt: number }
    ).cnt;
    const todayDropInCount = (
      this.db
        .prepare(
          'SELECT COUNT(*) as cnt FROM attendances WHERE substr(attendedAt, 1, 10) = ? AND subscriptionId IS NULL'
        )
        .get(today) as { cnt: number }
    ).cnt;
    const totalCredit = (
      this.db
        .prepare(
          "SELECT COALESCE(SUM(MAX(0, price - paidAmount)), 0) as total FROM subscriptions WHERE status != 'cancelled'"
        )
        .get() as { total: number }
    ).total;
    const expiredSubscriptionsCount = (
      this.db
        .prepare(
          "SELECT COUNT(*) as cnt FROM subscriptions WHERE remainingSessions = 0 AND status != 'cancelled'"
        )
        .get() as { cnt: number }
    ).cnt;

    const recentAttendances = (
      this.db
        .prepare(
          `SELECT a.*,
                  COALESCE(st.fullName, a.walkInStudentName, 'تلميذ بالحصة') as studentName,
                  subj.name as subjectName,
                  t.name as teacherName,
                  pkg.name as packageName
           FROM attendances a
           LEFT JOIN students st ON st.id = a.studentId
           JOIN subjects subj ON subj.id = a.subjectId
           JOIN teachers t ON t.id = a.teacherId
           LEFT JOIN packages pkg ON pkg.id = a.packageId
           ORDER BY a.attendedAt DESC, a.id DESC
           LIMIT 8`
        )
        .all() as AttendanceRecord[]
    ).map((a) => {
      if (includeFinanceMetrics) {
        return { ...a, isDropIn: a.subscriptionId === null };
      }
      const { teacherPercentage: _tp, ...rest } = a;
      return { ...rest, isDropIn: a.subscriptionId === null };
    });

    const pendingMessagesCount = (
      this.db
        .prepare("SELECT COUNT(*) as cnt FROM message_queue WHERE status = 'pending'")
        .get() as { cnt: number }
    ).cnt;

    const todayAttAgg = this.db
      .prepare(
        `SELECT COALESCE(SUM(sessionValue), 0) as sessionsRevenue,
                COALESCE(SUM(sessionValue * teacherPercentage / 100.0), 0) as teacherShares
         FROM attendances
         WHERE substr(attendedAt, 1, 10) = ?`
      )
      .get(today) as { sessionsRevenue: number; teacherShares: number };

    const todayPayAgg = this.db
      .prepare(
        `SELECT COALESCE(SUM(amount), 0) as netCash,
                COALESCE(SUM(CASE WHEN amount > 0 THEN amount ELSE 0 END), 0) as positiveCash,
                COALESCE(SUM(CASE WHEN amount < 0 THEN amount ELSE 0 END), 0) as refundsTotal,
                COALESCE(SUM(CASE WHEN type = 'session_dropin' THEN amount ELSE 0 END), 0) as dropInCash
         FROM payments
         WHERE substr(paidAt, 1, 10) = ?`
      )
      .get(today) as {
      netCash: number;
      positiveCash: number;
      refundsTotal: number;
      dropInCash: number;
    };

    const todayStats = {
      todayAttendanceCount,
      todayDropInCount,
      cashReceived: Math.round(todayPayAgg.netCash * 100) / 100,
      positiveCash: Math.round(todayPayAgg.positiveCash * 100) / 100,
      refundsTotal: Math.round(todayPayAgg.refundsTotal * 100) / 100,
      dropInCash: Math.round(todayPayAgg.dropInCash * 100) / 100,
      sessionsValue: Math.round(todayAttAgg.sessionsRevenue * 100) / 100,
      teacherShares: includeFinanceMetrics
        ? Math.round(todayAttAgg.teacherShares * 100) / 100
        : null,
      schoolProfit: includeFinanceMetrics
        ? Math.round((todayAttAgg.sessionsRevenue - todayAttAgg.teacherShares) * 100) / 100
        : null,
    };

    let finance = null;
    if (includeFinanceMetrics) {
      const attAgg = this.db
        .prepare(
          `SELECT COALESCE(SUM(sessionValue), 0) as sessionsRevenue,
                  COALESCE(SUM(sessionValue * teacherPercentage / 100.0), 0) as teacherShares,
                  COALESCE(SUM(CASE WHEN teacherPayoutId IS NULL THEN sessionValue * teacherPercentage / 100.0 ELSE 0 END), 0) as unpaidTeacherShares
           FROM attendances`
        )
        .get() as { sessionsRevenue: number; teacherShares: number; unpaidTeacherShares: number };

      const cashCollected = (
        this.db.prepare('SELECT COALESCE(SUM(amount), 0) as total FROM payments').get() as {
          total: number;
        }
      ).total;

      finance = {
        sessionsRevenue: Math.round(attAgg.sessionsRevenue * 100) / 100,
        cashCollected: Math.round(cashCollected * 100) / 100,
        teacherShares: Math.round(attAgg.teacherShares * 100) / 100,
        unpaidTeacherShares: Math.round(attAgg.unpaidTeacherShares * 100) / 100,
        schoolProfit: Math.round((attAgg.sessionsRevenue - attAgg.teacherShares) * 100) / 100,
      };
    }

    const twoHourSummary = this.getTwoHourPaymentsSummary();

    return {
      studentCount,
      todayAttendanceCount,
      totalCredit: Math.round(totalCredit * 100) / 100,
      expiredSubscriptionsCount,
      recentAttendances,
      pendingMessagesCount,
      todayStats,
      twoHourPayments: {
        periodLabel: twoHourSummary.periodLabel,
        totalAmount: twoHourSummary.totalAmount,
        paymentsCount: twoHourSummary.paymentsCount,
        byType: twoHourSummary.byType,
      },
      finance,
    };
  }

  getTwoHourPaymentsSummary(
    targetDateYYYYMMDD?: string,
    slotStartIso?: string,
    now: Date = new Date()
  ): TwoHourPaymentsSummary {
    const currentBounds = getTwoHourWindowBounds(now);
    const activeDateStr =
      targetDateYYYYMMDD && /^\d{4}-\d{2}-\d{2}$/.test(targetDateYYYYMMDD)
        ? targetDateYYYYMMDD
        : currentBounds.dateYYYYMMDD;

    const [yr, mo, dy] = activeDateStr.split('-').map(Number);
    const dayStart = new Date(yr, mo - 1, dy, 0, 0, 0, 0);
    const dayEnd = new Date(yr, mo - 1, dy + 1, 0, 0, 0, 0);

    const dayPayments = this.db
      .prepare(
        `SELECT p.*,
                COALESCE(st.fullName, p.walkInStudentName, 'تلميذ بالحصة') as studentName,
                COALESCE(subj.name, pkgSubj.name) as subjectName,
                pkg.name as packageName
         FROM payments p
         LEFT JOIN students st ON st.id = p.studentId
         LEFT JOIN subscriptions sub ON sub.id = p.subscriptionId
         LEFT JOIN subjects subj ON subj.id = sub.subjectId
         LEFT JOIN packages pkg ON pkg.id = COALESCE(p.packageId, sub.packageId)
         LEFT JOIN subjects pkgSubj ON pkgSubj.id = pkg.subjectId
         WHERE p.paidAt >= ? AND p.paidAt < ?
         ORDER BY p.paidAt DESC, p.id DESC`
      )
      .all(dayStart.toISOString(), dayEnd.toISOString()) as PaymentRecord[];

    let selectedBounds =
      activeDateStr === currentBounds.dateYYYYMMDD
        ? currentBounds
        : getTwoHourWindowBounds(new Date(yr, mo - 1, dy, now.getHours(), 0, 0, 0));

    if (slotStartIso) {
      const parsed = new Date(slotStartIso);
      if (Number.isFinite(parsed.getTime())) {
        const candidate = getTwoHourWindowBounds(parsed);
        if (candidate.dateYYYYMMDD === activeDateStr) {
          selectedBounds = candidate;
        }
      }
    }

    const slotBuckets = new Map<
      number,
      { totalAmount: number; positiveAmount: number; refundAmount: number; paymentsCount: number }
    >();
    for (const p of dayPayments) {
      const paidMs = new Date(p.paidAt).getTime();
      const slotIdx = Math.max(
        0,
        Math.min(11, Math.floor((paidMs - dayStart.getTime()) / OBSERVER_NOTE_INTERVAL_MS))
      );
      const cur = slotBuckets.get(slotIdx) ?? {
        totalAmount: 0,
        positiveAmount: 0,
        refundAmount: 0,
        paymentsCount: 0,
      };
      cur.totalAmount = Math.round((cur.totalAmount + p.amount) * 100) / 100;
      if (p.amount >= 0) {
        cur.positiveAmount = Math.round((cur.positiveAmount + p.amount) * 100) / 100;
      } else {
        cur.refundAmount = Math.round((cur.refundAmount + p.amount) * 100) / 100;
      }
      cur.paymentsCount += 1;
      slotBuckets.set(slotIdx, cur);
    }

    const currentSlotIdx =
      activeDateStr === currentBounds.dateYYYYMMDD
        ? Math.floor(now.getHours() / 2)
        : -1;
    const selectedSlotIdx = Math.max(
      0,
      Math.min(
        11,
        Math.floor((new Date(selectedBounds.startIso).getTime() - dayStart.getTime()) / OBSERVER_NOTE_INTERVAL_MS)
      )
    );

    const todaySlots: TwoHourPaymentSlot[] = [];
    for (let idx = 0; idx < 12; idx++) {
      const bucket = slotBuckets.get(idx);
      const isCurrent = idx === currentSlotIdx;
      const isSelected = idx === selectedSlotIdx;
      if (!bucket && !isCurrent && !isSelected) continue;
      const sStart = new Date(dayStart.getTime() + idx * OBSERVER_NOTE_INTERVAL_MS);
      const sEnd = new Date(sStart.getTime() + OBSERVER_NOTE_INTERVAL_MS);
      todaySlots.push({
        periodLabel: formatTwoHourPeriodLabel(sStart),
        startIso: sStart.toISOString(),
        endIso: sEnd.toISOString(),
        totalAmount: bucket?.totalAmount ?? 0,
        positiveAmount: bucket?.positiveAmount ?? 0,
        refundAmount: bucket?.refundAmount ?? 0,
        paymentsCount: bucket?.paymentsCount ?? 0,
        isCurrent,
      });
    }

    const selectedPayments = dayPayments.filter(
      (p) => p.paidAt >= selectedBounds.startIso && p.paidAt < selectedBounds.endIso
    );

    const byType = {
      registration: 0,
      credit_settlement: 0,
      renewal: 0,
      session_dropin: 0,
      refund: 0,
    };
    let totalAmount = 0;
    for (const p of selectedPayments) {
      totalAmount = Math.round((totalAmount + p.amount) * 100) / 100;
      if (p.type === 'registration') {
        byType.registration = Math.round((byType.registration + p.amount) * 100) / 100;
      } else if (p.type === 'credit_settlement') {
        byType.credit_settlement = Math.round((byType.credit_settlement + p.amount) * 100) / 100;
      } else if (p.type === 'renewal') {
        byType.renewal = Math.round((byType.renewal + p.amount) * 100) / 100;
      } else if (p.type === 'session_dropin') {
        byType.session_dropin = Math.round((byType.session_dropin + p.amount) * 100) / 100;
      } else if (p.type === 'refund') {
        byType.refund = Math.round((byType.refund + p.amount) * 100) / 100;
      }
    }

    return {
      date: activeDateStr,
      periodLabel: selectedBounds.periodLabel,
      windowStartIso: selectedBounds.startIso,
      windowEndIso: selectedBounds.endIso,
      totalAmount,
      paymentsCount: selectedPayments.length,
      byType,
      payments: selectedPayments,
      todaySlots,
    };
  }

  listMessages(statusFilter?: MessageStatus): MessageQueueItem[] {
    if (statusFilter) {
      return this.db
        .prepare('SELECT * FROM message_queue WHERE status = ? ORDER BY createdAt DESC, id DESC LIMIT 150')
        .all(statusFilter) as MessageQueueItem[];
    }
    return this.db
      .prepare('SELECT * FROM message_queue ORDER BY createdAt DESC, id DESC LIMIT 150')
      .all() as MessageQueueItem[];
  }

  updateMessageStatus(id: number, status: MessageStatus): void {
    this.db.prepare('UPDATE message_queue SET status = ? WHERE id = ?').run(status, id);
  }

  getMessageById(id: number): MessageQueueItem | null {
    const row = this.db
      .prepare('SELECT * FROM message_queue WHERE id = ?')
      .get(id) as MessageQueueItem | undefined;
    return row ?? null;
  }

  getOldestPendingMessage(): MessageQueueItem | null {
    const row = this.db
      .prepare("SELECT * FROM message_queue WHERE status = 'pending' ORDER BY id ASC LIMIT 1")
      .get() as MessageQueueItem | undefined;
    return row ?? null;
  }

  getPendingMessagesCount(): number {
    const row = this.db
      .prepare("SELECT COUNT(*) as cnt FROM message_queue WHERE status = 'pending'")
      .get() as { cnt: number };
    return row.cnt;
  }

  requeueFailedMessages(): number {
    const info = this.db
      .prepare("UPDATE message_queue SET status = 'pending' WHERE status = 'failed'")
      .run();
    return Number(info.changes ?? 0);
  }

  queueBulkMessages(
    items: Array<{ studentId: number; studentName: string; parentPhone: string; body: string }>
  ): number {
    if (items.length === 0) return 0;
    const now = this.nowIso();
    const tx = this.db.transaction(() => {
      const stmt = this.db.prepare(
        `INSERT INTO message_queue (attendanceId, studentId, studentName, parentPhone, body, status, createdAt)
         VALUES (NULL, ?, ?, ?, ?, 'pending', ?)`
      );
      for (const item of items) {
        stmt.run(item.studentId, item.studentName, item.parentPhone, item.body, now);
      }
      return items.length;
    });
    return tx();
  }

  getDailyRevenue(
    dateYYYYMMDD: string,
    slotStartIso?: string,
    includeTeacherFinance = true
  ) {
    const payments = this.db
      .prepare(
        `SELECT p.*,
                COALESCE(st.fullName, p.walkInStudentName, 'تلميذ بالحصة') as studentName,
                COALESCE(subj.name, pkgSubj.name) as subjectName,
                pkg.name as packageName
         FROM payments p
         LEFT JOIN students st ON st.id = p.studentId
         LEFT JOIN subscriptions sub ON sub.id = p.subscriptionId
         LEFT JOIN subjects subj ON subj.id = sub.subjectId
         LEFT JOIN packages pkg ON pkg.id = COALESCE(p.packageId, sub.packageId)
         LEFT JOIN subjects pkgSubj ON pkgSubj.id = pkg.subjectId
         WHERE substr(p.paidAt, 1, 10) = ?
         ORDER BY p.paidAt DESC, p.id DESC`
      )
      .all(dateYYYYMMDD) as PaymentRecord[];

    const attAgg = this.db
      .prepare(
        `SELECT COUNT(*) as sessionsCount,
                COALESCE(SUM(CASE WHEN subscriptionId IS NULL THEN 1 ELSE 0 END), 0) as dropInSessionsCount,
                COALESCE(SUM(sessionValue), 0) as sessionsValue,
                COALESCE(SUM(sessionValue * teacherPercentage / 100.0), 0) as teacherShares,
                COALESCE(SUM(sessionValue * (1.0 - teacherPercentage / 100.0)), 0) as schoolShare
         FROM attendances
         WHERE substr(attendedAt, 1, 10) = ?`
      )
      .get(dateYYYYMMDD) as {
      sessionsCount: number;
      dropInSessionsCount: number;
      sessionsValue: number;
      teacherShares: number;
      schoolShare: number;
    };

    const cashReceived = payments.reduce((acc, p) => acc + p.amount, 0);
    const positiveCash = payments.filter((p) => p.amount > 0).reduce((acc, p) => acc + p.amount, 0);
    const refundsTotal = payments.filter((p) => p.amount < 0).reduce((acc, p) => acc + p.amount, 0);
    const dropInCash = payments
      .filter((p) => p.type === 'session_dropin')
      .reduce((acc, p) => acc + p.amount, 0);

    // Last 7 days relative to today
    const last7Days: Array<{ date: string; cashReceived: number; sessionsCount: number }> = [];
    const base = new Date();
    for (let i = 6; i >= 0; i--) {
      const d = new Date(base);
      d.setDate(base.getDate() - i);
      const dayStr = this.todayPrefix(d);
      const dayPay = (
        this.db
          .prepare('SELECT COALESCE(SUM(amount), 0) as total FROM payments WHERE substr(paidAt, 1, 10) = ?')
          .get(dayStr) as { total: number }
      ).total;
      const dayAtt = (
        this.db
          .prepare('SELECT COUNT(*) as cnt FROM attendances WHERE substr(attendedAt, 1, 10) = ?')
          .get(dayStr) as { cnt: number }
      ).cnt;
      last7Days.push({
        date: dayStr,
        cashReceived: Math.round(dayPay * 100) / 100,
        sessionsCount: dayAtt,
      });
    }

    const twoHourSummary = this.getTwoHourPaymentsSummary(dateYYYYMMDD, slotStartIso);

    return {
      date: dateYYYYMMDD,
      cashReceived: Math.round(cashReceived * 100) / 100,
      positiveCash: Math.round(positiveCash * 100) / 100,
      refundsTotal: Math.round(refundsTotal * 100) / 100,
      dropInCash: Math.round(dropInCash * 100) / 100,
      sessionsCount: attAgg.sessionsCount,
      dropInSessionsCount: attAgg.dropInSessionsCount,
      sessionsValue: Math.round(attAgg.sessionsValue * 100) / 100,
      teacherShares: includeTeacherFinance ? Math.round(attAgg.teacherShares * 100) / 100 : null,
      schoolShare: includeTeacherFinance ? Math.round(attAgg.schoolShare * 100) / 100 : null,
      payments,
      last7Days,
      twoHourSummary,
    };
  }

  getDailyAttendanceStats(dateYYYYMMDD: string, includeTeacherFinance = true) {
    const rawAttendances = (
      this.db
        .prepare(
          `SELECT a.id,
                  a.studentId,
                  a.subscriptionId,
                  a.subjectId,
                  a.teacherId,
                  a.packageId,
                  a.walkInStudentName,
                  a.attendedAt,
                  a.sessionValue,
                  a.teacherPercentage,
                  a.teacherPayoutId,
                  COALESCE(st.fullName, a.walkInStudentName, 'تلميذ بالحصة') as studentName,
                  st.level as studentLevel,
                  subj.name as subjectName,
                  t.name as teacherName,
                  grp.name as groupName,
                  pkg.name as packageName,
                  sub.remainingSessions,
                  sub.totalSessions
           FROM attendances a
           LEFT JOIN students st ON st.id = a.studentId
           LEFT JOIN subscriptions sub ON sub.id = a.subscriptionId
           JOIN subjects subj ON subj.id = a.subjectId
           JOIN teachers t ON t.id = a.teacherId
           LEFT JOIN groups grp ON grp.id = sub.groupId
           LEFT JOIN packages pkg ON pkg.id = COALESCE(a.packageId, sub.packageId)
           WHERE substr(a.attendedAt, 1, 10) = ?
           ORDER BY a.attendedAt DESC, a.id DESC`
        )
        .all(dateYYYYMMDD) as Array<{
        id: number;
        studentId: number | null;
        subscriptionId: number | null;
        subjectId: number;
        teacherId: number;
        packageId: number | null;
        walkInStudentName: string | null;
        attendedAt: string;
        sessionValue: number;
        teacherPercentage: number;
        teacherPayoutId: number | null;
        studentName: string;
        studentLevel: Level | null;
        subjectName: string;
        teacherName: string;
        groupName: string | null;
        packageName: string | null;
        remainingSessions: number | null;
        totalSessions: number | null;
      }>
    ).map((a) => ({
      ...a,
      isDropIn: a.subscriptionId === null,
    }));

    const uniqueStudents = new Set<string>();
    const subjectMap = new Map<
      number,
      { subjectId: number; subjectName: string; teacherName: string; count: number; dropInCount: number }
    >();

    let totalSessionsValue = 0;
    let totalSchoolShare = 0;
    let dropInCount = 0;

    for (const a of rawAttendances) {
      uniqueStudents.add(
        a.studentId ? `S:${a.studentId}` : `W:${(a.walkInStudentName || a.studentName || a.id)}`
      );
      totalSessionsValue = Math.round((totalSessionsValue + a.sessionValue) * 100) / 100;
      totalSchoolShare =
        Math.round(
          (totalSchoolShare + a.sessionValue * (1 - a.teacherPercentage / 100)) * 100
        ) / 100;
      if (a.isDropIn) dropInCount += 1;

      const cur = subjectMap.get(a.subjectId) ?? {
        subjectId: a.subjectId,
        subjectName: a.subjectName,
        teacherName: a.teacherName,
        count: 0,
        dropInCount: 0,
      };
      cur.count += 1;
      if (a.isDropIn) cur.dropInCount += 1;
      subjectMap.set(a.subjectId, cur);
    }

    const attendances = includeTeacherFinance
      ? rawAttendances
      : rawAttendances.map(({ teacherPercentage: _tp, ...rest }) => rest);

    const notesCount = (
      this.db
        .prepare('SELECT COUNT(*) as cnt FROM observer_notes WHERE substr(createdAt, 1, 10) = ?')
        .get(dateYYYYMMDD) as { cnt: number }
    ).cnt;

    const last7Days: Array<{ date: string; attendancesCount: number }> = [];
    const base = new Date();
    for (let i = 6; i >= 0; i--) {
      const d = new Date(base);
      d.setDate(base.getDate() - i);
      const dayStr = this.todayPrefix(d);
      const dayAtt = (
        this.db
          .prepare('SELECT COUNT(*) as cnt FROM attendances WHERE substr(attendedAt, 1, 10) = ?')
          .get(dayStr) as { cnt: number }
      ).cnt;
      last7Days.push({ date: dayStr, attendancesCount: dayAtt });
    }

    return {
      date: dateYYYYMMDD,
      totalAttendances: attendances.length,
      dropInCount,
      uniqueStudentsCount: uniqueStudents.size,
      subjectsCount: subjectMap.size,
      notesCount,
      totalSessionsValue,
      totalSchoolShare: includeTeacherFinance ? totalSchoolShare : null,
      bySubject: Array.from(subjectMap.values()).sort((a, b) => b.count - a.count),
      last7Days,
      attendances,
    };
  }

  getAdminFinanceOverview() {
    const summary = this.getDashboardSummary(true);
    const unpaidTeachers = this.db
      .prepare(
        `SELECT t.id as teacherId,
                t.name as teacherName,
                t.percentage,
                COUNT(a.id) as unpaidSessions,
                COALESCE(SUM(a.sessionValue * a.teacherPercentage / 100.0), 0) as unpaidAmount
         FROM teachers t
         JOIN attendances a ON a.teacherId = t.id AND a.teacherPayoutId IS NULL
         GROUP BY t.id
         HAVING unpaidSessions > 0
         ORDER BY unpaidAmount DESC`
      )
      .all() as Array<{
      teacherId: number;
      teacherName: string;
      percentage: number;
      unpaidSessions: number;
      unpaidAmount: number;
    }>;

    const autoBackupDirRow = this.db
      .prepare("SELECT value FROM app_meta WHERE key = 'autoBackupDir'")
      .get() as { value: string } | undefined;

    return {
      finance: summary.finance!,
      unpaidTeachers: unpaidTeachers.map((u) => ({
        ...u,
        unpaidAmount: Math.round(u.unpaidAmount * 100) / 100,
      })),
      pairingCode: this.getPairingCode(),
      devices: this.listPairedDevices(),
      autoBackupDir: autoBackupDirRow?.value ?? '',
    };
  }

  setAutoBackupDir(dirPath: string): void {
    this.db
      .prepare(
        "INSERT INTO app_meta (key, value) VALUES ('autoBackupDir', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
      )
      .run(dirPath.trim());
  }

  // ================= OBSERVER NOTES (EVERY 2 HOURS) =================

  private hydrateObserverNote(row: ObserverNote): ObserverNote {
    return row;
  }

  listObserverNotes(limit = 120): ObserverNote[] {
    const rows = this.db
      .prepare(
        `SELECT n.*,
                st.fullName as studentName,
                CASE
                  WHEN grp.id IS NOT NULL THEN (subj.name || ' - ' || grp.name)
                  ELSE NULL
                END as groupName
         FROM observer_notes n
         LEFT JOIN students st ON st.id = n.studentId
         LEFT JOIN groups grp ON grp.id = n.groupId
         LEFT JOIN subjects subj ON subj.id = grp.subjectId
         ORDER BY n.createdAt DESC, n.id DESC
         LIMIT ?`
      )
      .all(limit) as ObserverNote[];
    return rows.map((r) => this.hydrateObserverNote(r));
  }

  getObserverNoteQuota(userId: number, role: UserRole, now = new Date()): ObserverNoteQuotaStatus {
    const latest = this.db
      .prepare(
        `SELECT n.*,
                st.fullName as studentName,
                CASE
                  WHEN grp.id IS NOT NULL THEN (subj.name || ' - ' || grp.name)
                  ELSE NULL
                END as groupName
         FROM observer_notes n
         LEFT JOIN students st ON st.id = n.studentId
         LEFT JOIN groups grp ON grp.id = n.groupId
         LEFT JOIN subjects subj ON subj.id = grp.subjectId
         WHERE n.authorId = ?
         ORDER BY n.createdAt DESC, n.id DESC
         LIMIT 1`
      )
      .get(userId) as ObserverNote | undefined;

    const cooldown = checkObserverNoteCooldown(latest?.createdAt ?? null, role, now);
    return {
      canCreateNow: cooldown.canCreate,
      cooldownMinutesRemaining: Math.ceil(cooldown.remainingMs / 60000),
      nextAvailableAt: cooldown.nextAvailableAt,
      currentPeriodLabel: formatTwoHourPeriodLabel(now),
      latestOwnNote: latest ?? null,
    };
  }

  createObserverNote(
    actor: { userId: number; name: string; role: UserRole },
    input: {
      category?: ObserverNoteCategory;
      content?: string;
      studentId?: number | null;
      groupId?: number | null;
    },
    now = new Date()
  ): ObserverNote {
    const category = (input.category ?? 'general') as ObserverNoteCategory;
    if (!['general', 'student', 'group'].includes(category)) {
      throw new Error('تصنيف الملاحظة غير صالح');
    }

    const content = (input.content ?? '').trim();
    if (content.length < 2) {
      throw new Error('أدخل نص الملاحظة');
    }

    let studentId: number | null = null;
    if (category === 'student') {
      if (!input.studentId) throw new Error('اختر التلميذ المعني بالملاحظة');
      const st = this.db.prepare('SELECT id FROM students WHERE id = ?').get(Number(input.studentId));
      if (!st) throw new Error('التلميذ غير موجود');
      studentId = Number(input.studentId);
    }

    let groupId: number | null = null;
    if (category === 'group') {
      if (!input.groupId) throw new Error('اختر الفوج أو الحصة المعنية بالملاحظة');
      const grp = this.db.prepare('SELECT id FROM groups WHERE id = ?').get(Number(input.groupId));
      if (!grp) throw new Error('الفوج غير موجود');
      groupId = Number(input.groupId);
    }

    const quota = this.getObserverNoteQuota(actor.userId, actor.role, now);
    if (!quota.canCreateNow) {
      throw new Error(
        `يمكن للمراقب إضافة ملاحظة جديدة كل ساعتين فقط — متبقي ${quota.cooldownMinutesRemaining} دقيقة (يمكنك تعديل ملاحظتك الحالية)`
      );
    }

    const nowIso = now.toISOString();
    const periodLabel = formatTwoHourPeriodLabel(now);

    const info = this.db
      .prepare(
        `INSERT INTO observer_notes
         (authorId, authorName, authorRole, category, studentId, groupId, periodLabel, content, createdAt, updatedAt)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        actor.userId,
        actor.name,
        actor.role,
        category,
        studentId,
        groupId,
        periodLabel,
        content,
        nowIso,
        nowIso
      );

    return this.db
      .prepare(
        `SELECT n.*,
                st.fullName as studentName,
                CASE
                  WHEN grp.id IS NOT NULL THEN (subj.name || ' - ' || grp.name)
                  ELSE NULL
                END as groupName
         FROM observer_notes n
         LEFT JOIN students st ON st.id = n.studentId
         LEFT JOIN groups grp ON grp.id = n.groupId
         LEFT JOIN subjects subj ON subj.id = grp.subjectId
         WHERE n.id = ?`
      )
      .get(Number(info.lastInsertRowid)) as ObserverNote;
  }

  updateObserverNote(
    noteId: number,
    actor: { userId: number; role: UserRole },
    content: string,
    now = new Date()
  ): ObserverNote {
    const clean = (content ?? '').trim();
    if (clean.length < 2) {
      throw new Error('أدخل نص الملاحظة');
    }

    const existing = this.db
      .prepare('SELECT * FROM observer_notes WHERE id = ?')
      .get(noteId) as ObserverNote | undefined;
    if (!existing) {
      throw new Error('الملاحظة غير موجودة');
    }

    if (actor.role !== 'director') {
      if (existing.authorId !== actor.userId) {
        throw new Error('لا يمكنك تعديل ملاحظة مراقب آخر');
      }
      const elapsed = now.getTime() - new Date(existing.createdAt).getTime();
      if (elapsed > OBSERVER_NOTE_INTERVAL_MS) {
        throw new Error('انتهت مهلة الساعتين لتعديل هذه الملاحظة');
      }
    }

    const updatedAt = now.toISOString();
    this.db
      .prepare('UPDATE observer_notes SET content = ?, updatedAt = ? WHERE id = ?')
      .run(clean, updatedAt, noteId);

    return this.db
      .prepare(
        `SELECT n.*,
                st.fullName as studentName,
                CASE
                  WHEN grp.id IS NOT NULL THEN (subj.name || ' - ' || grp.name)
                  ELSE NULL
                END as groupName
         FROM observer_notes n
         LEFT JOIN students st ON st.id = n.studentId
         LEFT JOIN groups grp ON grp.id = n.groupId
         LEFT JOIN subjects subj ON subj.id = grp.subjectId
         WHERE n.id = ?`
      )
      .get(noteId) as ObserverNote;
  }

  deleteObserverNote(noteId: number, actor: { userId: number; role: UserRole }): void {
    const existing = this.db
      .prepare('SELECT authorId FROM observer_notes WHERE id = ?')
      .get(noteId) as { authorId: number } | undefined;
    if (!existing) {
      throw new Error('الملاحظة غير موجودة');
    }
    if (actor.role !== 'director' && existing.authorId !== actor.userId) {
      throw new Error('لا يمكنك حذف ملاحظة مراقب آخر');
    }
    this.db.prepare('DELETE FROM observer_notes WHERE id = ?').run(noteId);
  }

  // ================= STAFF / EMPLOYEE ATTENDANCE =================

  private generateStaffBadgeCode(): string {
    for (let attempt = 0; attempt < 30; attempt++) {
      const candidate = generateStaffEan13(100000000 + crypto.randomInt(899999999));
      const exists = this.db.prepare('SELECT 1 FROM staff WHERE badgeCode = ?').get(candidate);
      if (!exists) return candidate;
    }
    return generateStaffEan13(100000000 + (Date.now() % 899999999));
  }

  private hydrateStaffMember(row: {
    id: number;
    fullName: string;
    roleTitle: string;
    phone: string;
    badgeCode: string;
    active: number;
    createdAt: string;
  }): StaffMember {
    const today = this.todayPrefix();
    const todayRows = this.db
      .prepare(
        `SELECT id, checkInAt, checkOutAt, durationMinutes
         FROM staff_attendances
         WHERE staffId = ? AND workDate = ?
         ORDER BY checkInAt DESC, id DESC`
      )
      .all(row.id, today) as Array<{
      id: number;
      checkInAt: string;
      checkOutAt: string | null;
      durationMinutes: number | null;
    }>;

    const openShift = todayRows.find((r) => r.checkOutAt === null) ?? null;
    let todayWorkedMinutes = 0;
    let lastEventAt: string | null = null;

    for (const r of todayRows) {
      if (r.durationMinutes !== null) {
        todayWorkedMinutes += r.durationMinutes;
      }
      const ev = r.checkOutAt || r.checkInAt;
      if (!lastEventAt || ev > lastEventAt) {
        lastEventAt = ev;
      }
    }

    return {
      id: row.id,
      fullName: row.fullName,
      roleTitle: row.roleTitle,
      phone: row.phone,
      badgeCode: row.badgeCode,
      active: Boolean(row.active),
      createdAt: row.createdAt,
      currentlyCheckedIn: Boolean(openShift),
      openCheckInAt: openShift ? openShift.checkInAt : null,
      lastEventAt,
      todayWorkedMinutes,
    };
  }

  listStaff(): StaffMember[] {
    const rows = this.db
      .prepare('SELECT * FROM staff ORDER BY active DESC, fullName ASC, id DESC')
      .all() as Array<{
      id: number;
      fullName: string;
      roleTitle: string;
      phone: string;
      badgeCode: string;
      active: number;
      createdAt: string;
    }>;
    return rows.map((r) => this.hydrateStaffMember(r));
  }

  createStaff(input: { fullName: string; roleTitle: string; phone?: string }): StaffMember {
    const fullName = (input.fullName ?? '').trim();
    const roleTitle = (input.roleTitle ?? '').trim();
    const phone = (input.phone ?? '').trim();
    if (!fullName) {
      throw new Error('أدخل اسم الموظف كاملاً');
    }
    if (!roleTitle) {
      throw new Error('أدخل الوظيفة أو المنصب');
    }
    if (phone && !/^[\d+\s()-]{8,20}$/.test(phone)) {
      throw new Error('رقم الهاتف غير صالح');
    }

    const badgeCode = this.generateStaffBadgeCode();
    const createdAt = this.nowIso();
    const info = this.db
      .prepare(
        'INSERT INTO staff (fullName, roleTitle, phone, badgeCode, active, createdAt) VALUES (?, ?, ?, ?, 1, ?)'
      )
      .run(fullName, roleTitle, phone, badgeCode, createdAt);
    const id = Number(info.lastInsertRowid);
    return {
      id,
      fullName,
      roleTitle,
      phone,
      badgeCode,
      active: true,
      createdAt,
      currentlyCheckedIn: false,
      openCheckInAt: null,
      lastEventAt: null,
      todayWorkedMinutes: 0,
    };
  }

  updateStaff(
    staffId: number,
    input: { fullName?: string; roleTitle?: string; phone?: string; active?: boolean }
  ): StaffMember {
    const existing = this.db.prepare('SELECT * FROM staff WHERE id = ?').get(staffId) as
      | {
          id: number;
          fullName: string;
          roleTitle: string;
          phone: string;
          badgeCode: string;
          active: number;
          createdAt: string;
        }
      | undefined;
    if (!existing) {
      throw new Error('الموظف غير موجود');
    }

    const fullName = input.fullName !== undefined ? input.fullName.trim() : existing.fullName;
    const roleTitle = input.roleTitle !== undefined ? input.roleTitle.trim() : existing.roleTitle;
    const phone = input.phone !== undefined ? input.phone.trim() : existing.phone;
    const active = input.active !== undefined ? (input.active ? 1 : 0) : existing.active;

    if (!fullName) throw new Error('أدخل اسم الموظف كاملاً');
    if (!roleTitle) throw new Error('أدخل الوظيفة أو المنصب');
    if (phone && !/^[\d+\s()-]{8,20}$/.test(phone)) {
      throw new Error('رقم الهاتف غير صالح');
    }

    this.db
      .prepare('UPDATE staff SET fullName = ?, roleTitle = ?, phone = ?, active = ? WHERE id = ?')
      .run(fullName, roleTitle, phone, active, staffId);

    const updated = this.db.prepare('SELECT * FROM staff WHERE id = ?').get(staffId) as typeof existing;
    return this.hydrateStaffMember(updated);
  }

  rotateStaffBadge(staffId: number): string {
    const existing = this.db.prepare('SELECT id FROM staff WHERE id = ?').get(staffId);
    if (!existing) {
      throw new Error('الموظف غير موجود');
    }
    const fresh = this.generateStaffBadgeCode();
    this.db.prepare('UPDATE staff SET badgeCode = ? WHERE id = ?').run(fresh, staffId);
    return fresh;
  }

  deleteStaff(staffId: number): void {
    const existing = this.db.prepare('SELECT id FROM staff WHERE id = ?').get(staffId);
    if (!existing) {
      throw new Error('الموظف غير موجود');
    }
    this.db.prepare('DELETE FROM staff WHERE id = ?').run(staffId);
  }

  private executeStaffScanInTx(input: {
    barcode?: string;
    staffId?: number;
    actorName?: string;
    note?: string;
    clientMutationId?: string;
    nowIso?: string;
  }): StaffScanOutcome {
    if (input.clientMutationId) {
      const prev = this.db
        .prepare('SELECT resultJson FROM processed_mutations WHERE clientMutationId = ?')
        .get(input.clientMutationId) as { resultJson: string } | undefined;
      if (prev) {
        return JSON.parse(prev.resultJson) as StaffScanOutcome;
      }
    }

    let staffRow:
      | {
          id: number;
          fullName: string;
          roleTitle: string;
          phone: string;
          badgeCode: string;
          active: number;
          createdAt: string;
        }
      | undefined;

    if (input.staffId) {
      staffRow = this.db.prepare('SELECT * FROM staff WHERE id = ?').get(input.staffId) as typeof staffRow;
    } else if (input.barcode) {
      staffRow = this.db
        .prepare('SELECT * FROM staff WHERE badgeCode = ?')
        .get(input.barcode.trim()) as typeof staffRow;
    }

    if (!staffRow) {
      return { status: 'unknown_staff_card' };
    }

    if (!staffRow.active) {
      return {
        status: 'staff_inactive',
        staff: this.hydrateStaffMember(staffRow),
      };
    }

    const nowDate = input.nowIso ? new Date(input.nowIso) : new Date();
    const now = nowDate.toISOString();
    const workDate = this.todayPrefix(nowDate);
    const recordedBy = (input.actorName ?? '').trim();
    const note = (input.note ?? '').trim();

    // Look for an open shift today (or within the last 14 hours across midnight)
    const openShift = this.db
      .prepare(
        `SELECT * FROM staff_attendances
         WHERE staffId = ? AND checkOutAt IS NULL
         ORDER BY checkInAt DESC, id DESC
         LIMIT 1`
      )
      .get(staffRow.id) as
      | {
          id: number;
          staffId: number;
          workDate: string;
          checkInAt: string;
          checkOutAt: string | null;
          durationMinutes: number | null;
          recordedBy: string;
          note: string;
        }
      | undefined;

    const canCloseOpenShift =
      openShift &&
      (openShift.workDate === workDate ||
        nowDate.getTime() - new Date(openShift.checkInAt).getTime() <= 14 * 60 * 60 * 1000);

    let outcome: StaffScanOutcome;

    if (canCloseOpenShift && openShift) {
      const durationMinutes = calculateShiftDurationMinutes(openShift.checkInAt, now);
      const nextNote = note || openShift.note;
      this.db
        .prepare(
          'UPDATE staff_attendances SET checkOutAt = ?, durationMinutes = ?, note = ? WHERE id = ?'
        )
        .run(now, durationMinutes, nextNote, openShift.id);

      const attendance: StaffAttendanceRecord = {
        id: openShift.id,
        staffId: staffRow.id,
        staffName: staffRow.fullName,
        roleTitle: staffRow.roleTitle,
        badgeCode: staffRow.badgeCode,
        workDate: openShift.workDate,
        checkInAt: openShift.checkInAt,
        checkOutAt: now,
        durationMinutes,
        recordedBy: openShift.recordedBy || recordedBy,
        note: nextNote,
      };
      outcome = {
        status: 'staff_checkout',
        staff: this.hydrateStaffMember(staffRow),
        attendance,
      };
    } else {
      const info = this.db
        .prepare(
          `INSERT INTO staff_attendances (staffId, workDate, checkInAt, checkOutAt, durationMinutes, recordedBy, note)
           VALUES (?, ?, ?, NULL, NULL, ?, ?)`
        )
        .run(staffRow.id, workDate, now, recordedBy, note);

      const attendance: StaffAttendanceRecord = {
        id: Number(info.lastInsertRowid),
        staffId: staffRow.id,
        staffName: staffRow.fullName,
        roleTitle: staffRow.roleTitle,
        badgeCode: staffRow.badgeCode,
        workDate,
        checkInAt: now,
        checkOutAt: null,
        durationMinutes: null,
        recordedBy,
        note,
      };
      outcome = {
        status: 'staff_checkin',
        staff: this.hydrateStaffMember(staffRow),
        attendance,
      };
    }

    if (input.clientMutationId) {
      this.db
        .prepare(
          'INSERT INTO processed_mutations (clientMutationId, resultJson, createdAt) VALUES (?, ?, ?)'
        )
        .run(input.clientMutationId, JSON.stringify(outcome), now);
    }

    return outcome;
  }

  scanStaffAttendance(input: {
    barcode?: string;
    staffId?: number;
    actorName?: string;
    note?: string;
    clientMutationId?: string;
    nowIso?: string;
  }): StaffScanOutcome {
    const tx = this.db.transaction(() => this.executeStaffScanInTx(input));
    return tx();
  }

  undoStaffAttendance(
    attendanceId: number,
    mode: 'auto' | 'delete' = 'auto'
  ): { attendanceId: number; deleted: boolean; reopenedCheckIn: boolean } {
    const tx = this.db.transaction(() => {
      const row = this.db
        .prepare('SELECT id, checkOutAt FROM staff_attendances WHERE id = ?')
        .get(attendanceId) as { id: number; checkOutAt: string | null } | undefined;
      if (!row) {
        throw new Error('سجل حضور الموظف غير موجود');
      }
      if (mode === 'delete' || row.checkOutAt === null) {
        this.db.prepare('DELETE FROM staff_attendances WHERE id = ?').run(attendanceId);
        return { attendanceId, deleted: true, reopenedCheckIn: false };
      }
      this.db
        .prepare('UPDATE staff_attendances SET checkOutAt = NULL, durationMinutes = NULL WHERE id = ?')
        .run(attendanceId);
      return { attendanceId, deleted: false, reopenedCheckIn: true };
    });
    return tx();
  }

  getStaffAttendanceOverview(params?: { date?: string; month?: string }) {
    const date =
      params?.date && /^\d{4}-\d{2}-\d{2}$/.test(params.date)
        ? params.date
        : this.todayPrefix();
    const month =
      params?.month && /^\d{4}-\d{2}$/.test(params.month)
        ? params.month
        : date.slice(0, 7);

    const staffList = this.listStaff();

    const records = this.db
      .prepare(
        `SELECT sa.id, sa.staffId, st.fullName as staffName, st.roleTitle, st.badgeCode,
                sa.workDate, sa.checkInAt, sa.checkOutAt, sa.durationMinutes, sa.recordedBy, sa.note
         FROM staff_attendances sa
         JOIN staff st ON st.id = sa.staffId
         WHERE sa.workDate = ?
         ORDER BY sa.checkInAt DESC, sa.id DESC`
      )
      .all(date) as StaffAttendanceRecord[];

    const checkedInStaffSet = new Set<number>();
    let completedTodayCount = 0;
    let totalWorkedMinutesToday = 0;

    for (const rec of records) {
      checkedInStaffSet.add(rec.staffId);
      if (rec.checkOutAt !== null) {
        completedTodayCount += 1;
        totalWorkedMinutesToday += rec.durationMinutes ?? 0;
      }
    }

    const monthlyRaw = this.db
      .prepare(
        `SELECT staffId, workDate, checkOutAt, durationMinutes
         FROM staff_attendances
         WHERE substr(workDate, 1, 7) = ?`
      )
      .all(month) as Array<{
      staffId: number;
      workDate: string;
      checkOutAt: string | null;
      durationMinutes: number | null;
    }>;

    const monthAggMap = new Map<
      number,
      {
        days: Set<string>;
        shiftsCount: number;
        completedShiftsCount: number;
        openShiftsCount: number;
        totalMinutes: number;
      }
    >();
    for (const r of monthlyRaw) {
      const entry = monthAggMap.get(r.staffId) ?? {
        days: new Set<string>(),
        shiftsCount: 0,
        completedShiftsCount: 0,
        openShiftsCount: 0,
        totalMinutes: 0,
      };
      entry.days.add(r.workDate);
      entry.shiftsCount += 1;
      if (r.checkOutAt !== null) {
        entry.completedShiftsCount += 1;
        entry.totalMinutes += r.durationMinutes ?? 0;
      } else {
        entry.openShiftsCount += 1;
      }
      monthAggMap.set(r.staffId, entry);
    }

    const monthlySummary: StaffMonthlySummaryRow[] = staffList.map((st) => {
      const agg = monthAggMap.get(st.id);
      return {
        staffId: st.id,
        fullName: st.fullName,
        roleTitle: st.roleTitle,
        active: st.active,
        daysWorked: agg?.days.size ?? 0,
        shiftsCount: agg?.shiftsCount ?? 0,
        completedShiftsCount: agg?.completedShiftsCount ?? 0,
        openShiftsCount: agg?.openShiftsCount ?? 0,
        totalMinutes: agg?.totalMinutes ?? 0,
      };
    });

    return {
      date,
      month,
      staff: staffList,
      records,
      stats: {
        totalStaff: staffList.length,
        activeStaff: staffList.filter((s) => s.active).length,
        checkedInNow: staffList.filter((s) => s.currentlyCheckedIn).length,
        checkedInTodayCount: checkedInStaffSet.size,
        completedTodayCount,
        totalWorkedMinutesToday,
      },
      monthlySummary,
    };
  }

  // ================= BACKUP EXPORT & ATOMIC IMPORT =================

  exportBackupJson() {
    const tables = {
      app_meta: this.db.prepare('SELECT * FROM app_meta').all(),
      users: this.db.prepare('SELECT * FROM users').all(),
      paired_devices: this.db.prepare('SELECT * FROM paired_devices').all(),
      teachers: this.db.prepare('SELECT * FROM teachers').all(),
      subjects: this.db.prepare('SELECT * FROM subjects').all(),
      packages: this.db.prepare('SELECT * FROM packages').all(),
      groups: this.db.prepare('SELECT * FROM groups').all(),
      students: this.db.prepare('SELECT * FROM students').all(),
      cards: this.db.prepare('SELECT * FROM cards').all(),
      issued_barcodes: this.db.prepare('SELECT * FROM issued_barcodes').all(),
      subscriptions: this.db.prepare('SELECT * FROM subscriptions').all(),
      teacher_payouts: this.db.prepare('SELECT * FROM teacher_payouts').all(),
      attendances: this.db.prepare('SELECT * FROM attendances').all(),
      payments: this.db.prepare('SELECT * FROM payments').all(),
      message_queue: this.db.prepare('SELECT * FROM message_queue').all(),
      observer_notes: this.db.prepare('SELECT * FROM observer_notes').all(),
      staff: this.db.prepare('SELECT * FROM staff').all(),
      staff_attendances: this.db.prepare('SELECT * FROM staff_attendances').all(),
    };
    return {
      schemaVersion: 1,
      school: 'EDIFICE ELITE',
      exportedAt: this.nowIso(),
      tables,
    };
  }

  importBackupJson(raw: unknown): void {
    if (!raw || typeof raw !== 'object') {
      throw new Error('ملف النسخة الاحتياطية غير صالح');
    }
    const data = raw as { schemaVersion?: number; tables?: Record<string, unknown[]> };
    if (data.schemaVersion !== 1 || !data.tables || typeof data.tables !== 'object') {
      throw new Error('بنية النسخة الاحتياطية غير مطابقة');
    }

    const requiredKeys = [
      'app_meta',
      'users',
      'teachers',
      'subjects',
      'packages',
      'groups',
      'students',
      'cards',
      'subscriptions',
      'teacher_payouts',
      'attendances',
      'payments',
      'message_queue',
    ];
    for (const k of requiredKeys) {
      if (!Array.isArray(data.tables[k])) {
        throw new Error(`الجدول ${k} مفقود أو غير صالح`);
      }
    }

    const users = data.tables.users as Array<{ id: number; name: string; role: string; pinHash: string; pinSalt: string; createdAt: string }>;
    if (!users.some((u) => u.role === 'director')) {
      throw new Error('يجب أن تحتوي النسخة الاحتياطية على حساب مدير واحد على الأقل');
    }

    // Referential integrity pre-checks
    const teacherIds = new Set((data.tables.teachers as Array<{ id: number }>).map((t) => t.id));
    const subjectIds = new Set((data.tables.subjects as Array<{ id: number }>).map((s) => s.id));
    const packageIds = new Set((data.tables.packages as Array<{ id: number }>).map((p) => p.id));
    const studentIds = new Set((data.tables.students as Array<{ id: number }>).map((s) => s.id));
    const subIds = new Set((data.tables.subscriptions as Array<{ id: number }>).map((s) => s.id));

    for (const s of data.tables.subjects as Array<{ teacherId: number; level: string }>) {
      if (!teacherIds.has(s.teacherId) || !isValidLevel(s.level)) {
        throw new Error('خطأ في روابط المواد والأساتذة');
      }
    }
    for (const c of data.tables.cards as Array<{ studentId: number }>) {
      if (!studentIds.has(c.studentId)) {
        throw new Error('خطأ في روابط البطاقات والتلاميذ');
      }
    }
    for (const sub of data.tables.subscriptions as Array<{
      studentId: number;
      subjectId: number;
      packageId: number;
    }>) {
      if (
        !studentIds.has(sub.studentId) ||
        !subjectIds.has(sub.subjectId) ||
        !packageIds.has(sub.packageId)
      ) {
        throw new Error('خطأ في روابط الاشتراكات');
      }
    }
    for (const p of data.tables.payments as Array<{
      subscriptionId: number | null;
      studentId: number | null;
      packageId?: number | null;
    }>) {
      if (p.subscriptionId !== null && p.subscriptionId !== undefined && !subIds.has(p.subscriptionId)) {
        throw new Error('خطأ في روابط المدفوعات');
      }
      if (p.studentId !== null && p.studentId !== undefined && !studentIds.has(p.studentId)) {
        throw new Error('خطأ في روابط المدفوعات');
      }
      if (p.packageId !== null && p.packageId !== undefined && !packageIds.has(p.packageId)) {
        throw new Error('خطأ في روابط المدفوعات');
      }
    }

    if (Array.isArray(data.tables.staff_attendances)) {
      const staffIds = new Set(
        Array.isArray(data.tables.staff)
          ? (data.tables.staff as Array<{ id: number }>).map((st) => st.id)
          : []
      );
      for (const sa of data.tables.staff_attendances as Array<{ staffId: number }>) {
        if (!staffIds.has(sa.staffId)) {
          throw new Error('خطأ في روابط حضور الموظفين');
        }
      }
    }

    const tx = this.db.transaction(() => {
      this.db.pragma('foreign_keys = OFF');
      const deleteOrder = [
        'processed_mutations',
        'staff_attendances',
        'staff',
        'observer_notes',
        'message_queue',
        'payments',
        'attendances',
        'teacher_payouts',
        'subscriptions',
        'cards',
        'issued_barcodes',
        'students',
        'groups',
        'packages',
        'subjects',
        'teachers',
        'paired_devices',
        'users',
        'app_meta',
      ];
      for (const tbl of deleteOrder) {
        this.db.prepare(`DELETE FROM ${tbl}`).run();
      }

      const insertRows = (tableName: string, cols: string[], rows: Record<string, unknown>[]) => {
        if (rows.length === 0) return;
        const placeholders = cols.map(() => '?').join(', ');
        const stmt = this.db.prepare(
          `INSERT INTO ${tableName} (${cols.join(', ')}) VALUES (${placeholders})`
        );
        for (const row of rows) {
          stmt.run(...cols.map((c) => row[c] ?? null));
        }
      };

      insertRows('app_meta', ['key', 'value'], data.tables!.app_meta as Record<string, unknown>[]);
      insertRows(
        'users',
        ['id', 'name', 'role', 'pinHash', 'pinSalt', 'badgeCode', 'createdAt'],
        data.tables!.users as Record<string, unknown>[]
      );
      if (Array.isArray(data.tables!.paired_devices)) {
        insertRows(
          'paired_devices',
          ['id', 'name', 'ip', 'tokenHash', 'connectedAt', 'lastSeenAt', 'revoked'],
          data.tables!.paired_devices as Record<string, unknown>[]
        );
      }
      insertRows(
        'teachers',
        ['id', 'name', 'percentage', 'createdAt'],
        data.tables!.teachers as Record<string, unknown>[]
      );
      insertRows(
        'subjects',
        ['id', 'name', 'level', 'teacherId', 'createdAt'],
        data.tables!.subjects as Record<string, unknown>[]
      );
      const pkgRows = (data.tables!.packages as Record<string, unknown>[]).map((p) => ({
        ...p,
        barcode: p.barcode || generatePackageEan13(Number(p.id)),
      }));
      insertRows(
        'packages',
        ['id', 'subjectId', 'name', 'sessionsCount', 'price', 'barcode', 'createdAt'],
        pkgRows
      );
      insertRows(
        'groups',
        ['id', 'subjectId', 'name', 'dayOfWeek', 'timeHHMM', 'createdAt'],
        data.tables!.groups as Record<string, unknown>[]
      );
      insertRows(
        'students',
        ['id', 'fullName', 'parentPhone', 'level', 'createdAt'],
        data.tables!.students as Record<string, unknown>[]
      );
      insertRows(
        'cards',
        ['barcode', 'studentId', 'createdAt'],
        data.tables!.cards as Record<string, unknown>[]
      );
      const subRows = (data.tables!.subscriptions as Record<string, unknown>[]).map((s) => ({
        ...s,
        status: s.status || 'active',
        cancelledAt: s.cancelledAt ?? null,
        refundedAmount: s.refundedAmount ?? 0,
      }));
      insertRows(
        'subscriptions',
        [
          'id',
          'studentId',
          'subjectId',
          'packageId',
          'groupId',
          'barcode',
          'totalSessions',
          'remainingSessions',
          'price',
          'paidAmount',
          'status',
          'cancelledAt',
          'refundedAmount',
          'createdAt',
        ],
        subRows
      );
      insertRows(
        'teacher_payouts',
        ['id', 'teacherId', 'amount', 'sessionsCount', 'month', 'createdAt'],
        data.tables!.teacher_payouts as Record<string, unknown>[]
      );
      insertRows(
        'attendances',
        [
          'id',
          'studentId',
          'subscriptionId',
          'subjectId',
          'teacherId',
          'packageId',
          'walkInStudentName',
          'paymentId',
          'attendedAt',
          'sessionValue',
          'teacherPercentage',
          'teacherPayoutId',
        ],
        data.tables!.attendances as Record<string, unknown>[]
      );
      insertRows(
        'payments',
        ['id', 'subscriptionId', 'studentId', 'packageId', 'walkInStudentName', 'amount', 'paidAt', 'type'],
        data.tables!.payments as Record<string, unknown>[]
      );
      insertRows(
        'message_queue',
        ['id', 'attendanceId', 'studentId', 'studentName', 'parentPhone', 'body', 'status', 'createdAt'],
        data.tables!.message_queue as Record<string, unknown>[]
      );
      if (Array.isArray(data.tables!.observer_notes)) {
        insertRows(
          'observer_notes',
          [
            'id',
            'authorId',
            'authorName',
            'authorRole',
            'category',
            'studentId',
            'groupId',
            'periodLabel',
            'content',
            'createdAt',
            'updatedAt',
          ],
          data.tables!.observer_notes as Record<string, unknown>[]
        );
      }

      if (Array.isArray(data.tables!.staff)) {
        insertRows(
          'staff',
          ['id', 'fullName', 'roleTitle', 'phone', 'badgeCode', 'active', 'createdAt'],
          (data.tables!.staff as Record<string, unknown>[]).map((st) => ({
            ...st,
            phone: st.phone ?? '',
            active: st.active === false || st.active === 0 ? 0 : 1,
          }))
        );
      }

      if (Array.isArray(data.tables!.staff_attendances)) {
        insertRows(
          'staff_attendances',
          ['id', 'staffId', 'workDate', 'checkInAt', 'checkOutAt', 'durationMinutes', 'recordedBy', 'note'],
          data.tables!.staff_attendances as Record<string, unknown>[]
        );
      }

      if (Array.isArray(data.tables!.issued_barcodes)) {
        insertRows(
          'issued_barcodes',
          ['barcode', 'sequenceNum', 'createdAt', 'printedAt'],
          data.tables!.issued_barcodes as Record<string, unknown>[]
        );
      }

      this.db.exec(`
        INSERT OR IGNORE INTO issued_barcodes (barcode, sequenceNum, createdAt, printedAt)
        SELECT
          barcode,
          CASE
            WHEN length(barcode) = 13 AND substr(barcode, 1, 3) = '200' AND substr(barcode, 4, 9) GLOB '[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]'
            THEN CAST(substr(barcode, 4, 9) AS INTEGER)
            ELSE 0
          END,
          createdAt,
          createdAt
        FROM cards;

        INSERT OR IGNORE INTO issued_barcodes (barcode, sequenceNum, createdAt, printedAt)
        SELECT
          barcode,
          CASE
            WHEN length(barcode) = 13 AND substr(barcode, 1, 3) = '200' AND substr(barcode, 4, 9) GLOB '[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]'
            THEN CAST(substr(barcode, 4, 9) AS INTEGER)
            ELSE 0
          END,
          MIN(createdAt),
          MIN(createdAt)
        FROM subscriptions
        GROUP BY barcode;
      `);

      this.db.pragma('foreign_keys = ON');
    });

    tx();
  }
}
