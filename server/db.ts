import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import { generatePackageEan13 } from '../src/shared/rules';

export function createDatabase(dbFilePath?: string): Database.Database {
  const resolvedPath =
    dbFilePath ||
    process.env.DB_PATH ||
    path.join(process.cwd(), 'data', 'edifice.db');

  if (resolvedPath !== ':memory:') {
    const dir = path.dirname(resolvedPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  const db = new Database(resolvedPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  db.exec(`
    CREATE TABLE IF NOT EXISTS app_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('director', 'observer')),
      pinHash TEXT NOT NULL,
      pinSalt TEXT NOT NULL,
      badgeCode TEXT,
      createdAt TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS paired_devices (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      ip TEXT NOT NULL,
      tokenHash TEXT NOT NULL,
      connectedAt TEXT NOT NULL,
      lastSeenAt TEXT NOT NULL,
      revoked INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS teachers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      percentage REAL NOT NULL CHECK (percentage >= 0 AND percentage <= 100),
      createdAt TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS subjects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      level TEXT NOT NULL CHECK (level IN ('1AM','2AM','3AM','4AM','1AS','2AS','3AS')),
      teacherId INTEGER NOT NULL,
      createdAt TEXT NOT NULL,
      FOREIGN KEY (teacherId) REFERENCES teachers(id) ON DELETE RESTRICT
    );

    CREATE TABLE IF NOT EXISTS packages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      subjectId INTEGER NOT NULL,
      name TEXT NOT NULL,
      sessionsCount INTEGER NOT NULL CHECK (sessionsCount > 0),
      price REAL NOT NULL CHECK (price >= 0),
      barcode TEXT,
      createdAt TEXT NOT NULL,
      FOREIGN KEY (subjectId) REFERENCES subjects(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS groups (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      subjectId INTEGER NOT NULL,
      name TEXT NOT NULL,
      dayOfWeek INTEGER NOT NULL CHECK (dayOfWeek >= 0 AND dayOfWeek <= 6),
      timeHHMM TEXT NOT NULL,
      createdAt TEXT NOT NULL,
      FOREIGN KEY (subjectId) REFERENCES subjects(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS students (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      fullName TEXT NOT NULL,
      parentPhone TEXT NOT NULL,
      level TEXT NOT NULL CHECK (level IN ('1AM','2AM','3AM','4AM','1AS','2AS','3AS')),
      createdAt TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS cards (
      barcode TEXT PRIMARY KEY,
      studentId INTEGER NOT NULL,
      createdAt TEXT NOT NULL,
      FOREIGN KEY (studentId) REFERENCES students(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS issued_barcodes (
      barcode TEXT PRIMARY KEY,
      sequenceNum INTEGER NOT NULL DEFAULT 0,
      createdAt TEXT NOT NULL,
      printedAt TEXT
    );

    CREATE TABLE IF NOT EXISTS subscriptions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      studentId INTEGER NOT NULL,
      subjectId INTEGER NOT NULL,
      packageId INTEGER NOT NULL,
      groupId INTEGER,
      barcode TEXT NOT NULL,
      totalSessions INTEGER NOT NULL CHECK (totalSessions > 0),
      remainingSessions INTEGER NOT NULL CHECK (remainingSessions >= 0),
      price REAL NOT NULL CHECK (price >= 0),
      paidAmount REAL NOT NULL CHECK (paidAmount >= 0),
      status TEXT NOT NULL DEFAULT 'active',
      cancelledAt TEXT,
      refundedAmount REAL NOT NULL DEFAULT 0,
      createdAt TEXT NOT NULL,
      FOREIGN KEY (studentId) REFERENCES students(id) ON DELETE CASCADE,
      FOREIGN KEY (subjectId) REFERENCES subjects(id) ON DELETE RESTRICT,
      FOREIGN KEY (packageId) REFERENCES packages(id) ON DELETE RESTRICT,
      FOREIGN KEY (groupId) REFERENCES groups(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS teacher_payouts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      teacherId INTEGER NOT NULL,
      amount REAL NOT NULL CHECK (amount >= 0),
      sessionsCount INTEGER NOT NULL CHECK (sessionsCount >= 0),
      month TEXT NOT NULL,
      createdAt TEXT NOT NULL,
      FOREIGN KEY (teacherId) REFERENCES teachers(id) ON DELETE RESTRICT
    );

    CREATE TABLE IF NOT EXISTS attendances (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      studentId INTEGER,
      subscriptionId INTEGER,
      subjectId INTEGER NOT NULL,
      teacherId INTEGER NOT NULL,
      packageId INTEGER,
      walkInStudentName TEXT,
      paymentId INTEGER,
      attendedAt TEXT NOT NULL,
      sessionValue REAL NOT NULL,
      teacherPercentage REAL NOT NULL,
      teacherPayoutId INTEGER,
      FOREIGN KEY (studentId) REFERENCES students(id) ON DELETE CASCADE,
      FOREIGN KEY (subscriptionId) REFERENCES subscriptions(id) ON DELETE CASCADE,
      FOREIGN KEY (subjectId) REFERENCES subjects(id) ON DELETE RESTRICT,
      FOREIGN KEY (teacherId) REFERENCES teachers(id) ON DELETE RESTRICT,
      FOREIGN KEY (packageId) REFERENCES packages(id) ON DELETE SET NULL,
      FOREIGN KEY (teacherPayoutId) REFERENCES teacher_payouts(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      subscriptionId INTEGER,
      studentId INTEGER,
      packageId INTEGER,
      walkInStudentName TEXT,
      amount REAL NOT NULL CHECK (amount != 0),
      paidAt TEXT NOT NULL,
      type TEXT NOT NULL CHECK (type IN ('registration', 'credit_settlement', 'renewal', 'session_dropin', 'refund')),
      FOREIGN KEY (subscriptionId) REFERENCES subscriptions(id) ON DELETE CASCADE,
      FOREIGN KEY (studentId) REFERENCES students(id) ON DELETE CASCADE,
      FOREIGN KEY (packageId) REFERENCES packages(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS message_queue (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      attendanceId INTEGER,
      studentId INTEGER NOT NULL,
      studentName TEXT NOT NULL,
      parentPhone TEXT NOT NULL,
      body TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('pending', 'simulated', 'opened', 'sent', 'failed')),
      createdAt TEXT NOT NULL,
      FOREIGN KEY (attendanceId) REFERENCES attendances(id) ON DELETE SET NULL,
      FOREIGN KEY (studentId) REFERENCES students(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS processed_mutations (
      clientMutationId TEXT PRIMARY KEY,
      resultJson TEXT NOT NULL,
      createdAt TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS observer_notes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      authorId INTEGER NOT NULL,
      authorName TEXT NOT NULL,
      authorRole TEXT NOT NULL CHECK (authorRole IN ('director', 'observer')),
      category TEXT NOT NULL CHECK (category IN ('general', 'student', 'group')),
      studentId INTEGER,
      groupId INTEGER,
      periodLabel TEXT NOT NULL,
      content TEXT NOT NULL,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL,
      FOREIGN KEY (authorId) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (studentId) REFERENCES students(id) ON DELETE SET NULL,
      FOREIGN KEY (groupId) REFERENCES groups(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS staff (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      fullName TEXT NOT NULL,
      roleTitle TEXT NOT NULL,
      phone TEXT NOT NULL DEFAULT '',
      badgeCode TEXT NOT NULL UNIQUE,
      active INTEGER NOT NULL DEFAULT 1,
      createdAt TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS staff_attendances (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      staffId INTEGER NOT NULL,
      workDate TEXT NOT NULL,
      checkInAt TEXT NOT NULL,
      checkOutAt TEXT,
      durationMinutes INTEGER,
      recordedBy TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT '',
      FOREIGN KEY (staffId) REFERENCES staff(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_subs_barcode ON subscriptions(barcode);
    CREATE INDEX IF NOT EXISTS idx_subs_student ON subscriptions(studentId);
    CREATE INDEX IF NOT EXISTS idx_att_student ON attendances(studentId);
    CREATE INDEX IF NOT EXISTS idx_att_teacher ON attendances(teacherId);
    CREATE INDEX IF NOT EXISTS idx_att_date ON attendances(attendedAt);
    CREATE INDEX IF NOT EXISTS idx_pay_date ON payments(paidAt);
    CREATE INDEX IF NOT EXISTS idx_msg_status ON message_queue(status);
    CREATE INDEX IF NOT EXISTS idx_notes_author ON observer_notes(authorId, createdAt);
    CREATE INDEX IF NOT EXISTS idx_notes_date ON observer_notes(createdAt);
    CREATE INDEX IF NOT EXISTS idx_issued_barcodes_seq ON issued_barcodes(sequenceNum);
    CREATE INDEX IF NOT EXISTS idx_issued_barcodes_printed ON issued_barcodes(printedAt);
    CREATE INDEX IF NOT EXISTS idx_staff_badge ON staff(badgeCode);
    CREATE INDEX IF NOT EXISTS idx_staff_att_staff_date ON staff_attendances(staffId, workDate);
    CREATE INDEX IF NOT EXISTS idx_staff_att_date ON staff_attendances(workDate);
  `);

  // Safe migration if an existing DB was created before 'sent'/'failed' statuses
  const msgSchema = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'message_queue'")
    .get() as { sql: string } | undefined;
  if (msgSchema && !msgSchema.sql.includes("'sent'")) {
    db.exec(`
      PRAGMA foreign_keys = OFF;
      CREATE TABLE message_queue_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        attendanceId INTEGER,
        studentId INTEGER NOT NULL,
        studentName TEXT NOT NULL,
        parentPhone TEXT NOT NULL,
        body TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('pending', 'simulated', 'opened', 'sent', 'failed')),
        createdAt TEXT NOT NULL,
        FOREIGN KEY (attendanceId) REFERENCES attendances(id) ON DELETE SET NULL,
        FOREIGN KEY (studentId) REFERENCES students(id) ON DELETE CASCADE
      );
      INSERT INTO message_queue_new SELECT * FROM message_queue;
      DROP TABLE message_queue;
      ALTER TABLE message_queue_new RENAME TO message_queue;
      CREATE INDEX IF NOT EXISTS idx_msg_status ON message_queue(status);
      PRAGMA foreign_keys = ON;
    `);
  }

  // Safe migration for observer quick-login badgeCode on existing DBs
  const userCols = db.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>;
  if (!userCols.some((c) => c.name === 'badgeCode')) {
    db.exec('ALTER TABLE users ADD COLUMN badgeCode TEXT');
  }
  db.exec(
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_users_badge ON users(badgeCode) WHERE badgeCode IS NOT NULL'
  );

  // Safe migration for packages.barcode
  const pkgCols = db.prepare('PRAGMA table_info(packages)').all() as Array<{ name: string }>;
  if (!pkgCols.some((c) => c.name === 'barcode')) {
    db.exec('ALTER TABLE packages ADD COLUMN barcode TEXT');
  }
  db.exec(
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_packages_barcode ON packages(barcode) WHERE barcode IS NOT NULL'
  );

  // Backfill barcodes for any existing packages without one
  const missingPkgBarcodes = db
    .prepare("SELECT id FROM packages WHERE barcode IS NULL OR barcode = ''")
    .all() as Array<{ id: number }>;
  if (missingPkgBarcodes.length > 0) {
    const updPkg = db.prepare('UPDATE packages SET barcode = ? WHERE id = ?');
    for (const p of missingPkgBarcodes) {
      updPkg.run(generatePackageEan13(p.id), p.id);
    }
  }

  // Safe migration for subscriptions cancellation fields
  const subCols = db.prepare('PRAGMA table_info(subscriptions)').all() as Array<{ name: string }>;
  if (!subCols.some((c) => c.name === 'status')) {
    db.exec("ALTER TABLE subscriptions ADD COLUMN status TEXT NOT NULL DEFAULT 'active'");
  }
  if (!subCols.some((c) => c.name === 'cancelledAt')) {
    db.exec('ALTER TABLE subscriptions ADD COLUMN cancelledAt TEXT');
  }
  if (!subCols.some((c) => c.name === 'refundedAmount')) {
    db.exec('ALTER TABLE subscriptions ADD COLUMN refundedAmount REAL NOT NULL DEFAULT 0');
  }

  // Safe migration for attendances (nullable studentId/subscriptionId + walk-in drop-in columns)
  const attCols = db.prepare('PRAGMA table_info(attendances)').all() as Array<{ name: string }>;
  if (!attCols.some((c) => c.name === 'walkInStudentName')) {
    db.exec(`
      PRAGMA foreign_keys = OFF;
      CREATE TABLE attendances_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        studentId INTEGER,
        subscriptionId INTEGER,
        subjectId INTEGER NOT NULL,
        teacherId INTEGER NOT NULL,
        packageId INTEGER,
        walkInStudentName TEXT,
        paymentId INTEGER,
        attendedAt TEXT NOT NULL,
        sessionValue REAL NOT NULL,
        teacherPercentage REAL NOT NULL,
        teacherPayoutId INTEGER,
        FOREIGN KEY (studentId) REFERENCES students(id) ON DELETE CASCADE,
        FOREIGN KEY (subscriptionId) REFERENCES subscriptions(id) ON DELETE CASCADE,
        FOREIGN KEY (subjectId) REFERENCES subjects(id) ON DELETE RESTRICT,
        FOREIGN KEY (teacherId) REFERENCES teachers(id) ON DELETE RESTRICT,
        FOREIGN KEY (packageId) REFERENCES packages(id) ON DELETE SET NULL,
        FOREIGN KEY (teacherPayoutId) REFERENCES teacher_payouts(id) ON DELETE SET NULL
      );
      INSERT INTO attendances_new (id, studentId, subscriptionId, subjectId, teacherId, attendedAt, sessionValue, teacherPercentage, teacherPayoutId)
      SELECT id, studentId, subscriptionId, subjectId, teacherId, attendedAt, sessionValue, teacherPercentage, teacherPayoutId FROM attendances;
      DROP TABLE attendances;
      ALTER TABLE attendances_new RENAME TO attendances;
      CREATE INDEX IF NOT EXISTS idx_att_student ON attendances(studentId);
      CREATE INDEX IF NOT EXISTS idx_att_teacher ON attendances(teacherId);
      CREATE INDEX IF NOT EXISTS idx_att_date ON attendances(attendedAt);
      PRAGMA foreign_keys = ON;
    `);
  }

  // Safe migration for payments (nullable studentId/subscriptionId + negative refunds + drop-in sessions)
  const paySchema = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'payments'")
    .get() as { sql: string } | undefined;
  if (
    paySchema &&
    (!paySchema.sql.includes("'session_dropin'") ||
      !paySchema.sql.includes("'refund'") ||
      !paySchema.sql.includes('walkInStudentName'))
  ) {
    db.exec(`
      PRAGMA foreign_keys = OFF;
      CREATE TABLE payments_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        subscriptionId INTEGER,
        studentId INTEGER,
        packageId INTEGER,
        walkInStudentName TEXT,
        amount REAL NOT NULL CHECK (amount != 0),
        paidAt TEXT NOT NULL,
        type TEXT NOT NULL CHECK (type IN ('registration', 'credit_settlement', 'renewal', 'session_dropin', 'refund')),
        FOREIGN KEY (subscriptionId) REFERENCES subscriptions(id) ON DELETE CASCADE,
        FOREIGN KEY (studentId) REFERENCES students(id) ON DELETE CASCADE,
        FOREIGN KEY (packageId) REFERENCES packages(id) ON DELETE SET NULL
      );
      INSERT INTO payments_new (id, subscriptionId, studentId, amount, paidAt, type)
      SELECT id, subscriptionId, studentId, amount, paidAt, type FROM payments;
      DROP TABLE payments;
      ALTER TABLE payments_new RENAME TO payments;
      CREATE INDEX IF NOT EXISTS idx_pay_date ON payments(paidAt);
      PRAGMA foreign_keys = ON;
    `);
  }

  // Initialize default pairing code & barcode counter if missing
  const existingCode = db
    .prepare('SELECT value FROM app_meta WHERE key = ?')
    .get('pairingCode') as { value: string } | undefined;
  if (!existingCode) {
    const code = String(Math.floor(100000 + Math.random() * 900000));
    db.prepare('INSERT INTO app_meta (key, value) VALUES (?, ?)').run('pairingCode', code);
  }

  const existingCounter = db
    .prepare('SELECT value FROM app_meta WHERE key = ?')
    .get('barcodeCounter') as { value: string } | undefined;
  if (!existingCounter) {
    db.prepare('INSERT INTO app_meta (key, value) VALUES (?, ?)').run('barcodeCounter', '0');
  }

  // Backfill permanent issued_barcodes registry from any existing cards/subscriptions
  db.exec(`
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

  return db;
}
