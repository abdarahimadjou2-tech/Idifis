import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';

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
      studentId INTEGER NOT NULL,
      subscriptionId INTEGER NOT NULL,
      subjectId INTEGER NOT NULL,
      teacherId INTEGER NOT NULL,
      attendedAt TEXT NOT NULL,
      sessionValue REAL NOT NULL,
      teacherPercentage REAL NOT NULL,
      teacherPayoutId INTEGER,
      FOREIGN KEY (studentId) REFERENCES students(id) ON DELETE CASCADE,
      FOREIGN KEY (subscriptionId) REFERENCES subscriptions(id) ON DELETE CASCADE,
      FOREIGN KEY (subjectId) REFERENCES subjects(id) ON DELETE RESTRICT,
      FOREIGN KEY (teacherId) REFERENCES teachers(id) ON DELETE RESTRICT,
      FOREIGN KEY (teacherPayoutId) REFERENCES teacher_payouts(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      subscriptionId INTEGER NOT NULL,
      studentId INTEGER NOT NULL,
      amount REAL NOT NULL CHECK (amount > 0),
      paidAt TEXT NOT NULL,
      type TEXT NOT NULL CHECK (type IN ('registration', 'credit_settlement', 'renewal')),
      FOREIGN KEY (subscriptionId) REFERENCES subscriptions(id) ON DELETE CASCADE,
      FOREIGN KEY (studentId) REFERENCES students(id) ON DELETE CASCADE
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

    CREATE INDEX IF NOT EXISTS idx_subs_barcode ON subscriptions(barcode);
    CREATE INDEX IF NOT EXISTS idx_subs_student ON subscriptions(studentId);
    CREATE INDEX IF NOT EXISTS idx_att_student ON attendances(studentId);
    CREATE INDEX IF NOT EXISTS idx_att_teacher ON attendances(teacherId);
    CREATE INDEX IF NOT EXISTS idx_att_date ON attendances(attendedAt);
    CREATE INDEX IF NOT EXISTS idx_pay_date ON payments(paidAt);
    CREATE INDEX IF NOT EXISTS idx_msg_status ON message_queue(status);
    CREATE INDEX IF NOT EXISTS idx_notes_author ON observer_notes(authorId, createdAt);
    CREATE INDEX IF NOT EXISTS idx_notes_date ON observer_notes(createdAt);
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

  return db;
}
