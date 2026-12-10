import {
  buildAttendanceMessageText,
  calculateCredit,
  calculateSessionValue,
  calculateTeacherShare,
  generateEan13,
  generatePackageEan13,
} from '../src/shared/rules';
import { LEVELS, Level } from '../src/shared/types';
import { SchoolStore } from './store';

const FIRST_NAMES = [
  'أمين', 'ياسين', 'آدم', 'أيمن', 'وليد', 'بلال', 'زكريا', 'أنس', 'إسلام', 'مهدي',
  'يوسف', 'رياض', 'عبد الرحمن', 'محمد', 'عمر', 'سارة', 'مريم', 'إيناس', 'لينة', 'نور',
  'ملاك', 'رحاب', 'آية', 'شهد', 'شيماء', 'نسرين', 'أميرة', 'يسرى', 'فرح', 'كنزة',
];

const LAST_NAMES = [
  'بن علي', 'قاسمي', 'منصوري', 'بلحاج', 'زروقي', 'بن عمر', 'مزياني', 'بوزيد',
  'شريف', 'حداد', 'براهيمي', 'سليماني', 'عيساوي', 'مرابط', 'رحماني', 'خليفي',
  'بوعلام', 'سعيدي', 'تيجاني', 'مختاري', 'عجو', 'دحماني', 'صالح', 'حسيني',
];

export function seedDemoData(store: SchoolStore): {
  teachers: number;
  subjects: number;
  students: number;
  attendances: number;
} {
  const db = store.db;

  const tx = db.transaction(() => {
    // Clear existing operational data while preserving users, app_meta, paired_devices
    db.prepare('DELETE FROM processed_mutations').run();
    db.prepare('DELETE FROM message_queue').run();
    db.prepare('DELETE FROM payments').run();
    db.prepare('DELETE FROM attendances').run();
    db.prepare('DELETE FROM teacher_payouts').run();
    db.prepare('DELETE FROM subscriptions').run();
    db.prepare('DELETE FROM cards').run();
    db.prepare('DELETE FROM students').run();
    db.prepare('DELETE FROM groups').run();
    db.prepare('DELETE FROM packages').run();
    db.prepare('DELETE FROM subjects').run();
    db.prepare('DELETE FROM teachers').run();

    const now = new Date();
    const daysAgoIso = (daysAgo: number, hour = 14, min = 30) => {
      const d = new Date(now);
      d.setDate(d.getDate() - daysAgo);
      d.setHours(hour, min, 0, 0);
      return d.toISOString();
    };

    // 1. 8 Teachers
    const teacherSpecs = [
      { name: 'بوعلام بن علي', percentage: 60 },
      { name: 'نادية قاسمي', percentage: 65 },
      { name: 'كريم منصوري', percentage: 60 },
      { name: 'سعاد بلحاج', percentage: 70 },
      { name: 'يوسف زروقي', percentage: 55 },
      { name: 'فاطمة بن عمر', percentage: 60 },
      { name: 'رشيد مزياني', percentage: 65 },
      { name: 'سليم بوزيد', percentage: 60 },
    ];
    const teacherIds: number[] = [];
    const insTeacher = db.prepare(
      'INSERT INTO teachers (name, percentage, createdAt) VALUES (?, ?, ?)'
    );
    for (const t of teacherSpecs) {
      const info = insTeacher.run(t.name, t.percentage, daysAgoIso(45));
      teacherIds.push(Number(info.lastInsertRowid));
    }

    // 2. Subjects across levels
    const subjectSpecs: Array<{ name: string; level: Level; teacherIdx: number; basePrice4: number; basePrice8: number }> = [
      { name: 'رياضيات', level: '4AM', teacherIdx: 0, basePrice4: 1800, basePrice8: 3200 },
      { name: 'فيزياء', level: '4AM', teacherIdx: 2, basePrice4: 1800, basePrice8: 3200 },
      { name: 'رياضيات', level: '3AS', teacherIdx: 0, basePrice4: 2400, basePrice8: 4400 },
      { name: 'فيزياء', level: '3AS', teacherIdx: 2, basePrice4: 2400, basePrice8: 4400 },
      { name: 'علوم طبيعية', level: '3AS', teacherIdx: 1, basePrice4: 2200, basePrice8: 4000 },
      { name: 'لغة عربية', level: '3AS', teacherIdx: 3, basePrice4: 1600, basePrice8: 2800 },
      { name: 'إنجليزية', level: '2AS', teacherIdx: 4, basePrice4: 1600, basePrice8: 2800 },
      { name: 'فرنسية', level: '1AS', teacherIdx: 5, basePrice4: 1600, basePrice8: 2800 },
      { name: 'رياضيات', level: '3AM', teacherIdx: 6, basePrice4: 1600, basePrice8: 2800 },
      { name: 'تسيير واقتصاد', level: '3AS', teacherIdx: 7, basePrice4: 2000, basePrice8: 3600 },
    ];

    const insSubject = db.prepare(
      'INSERT INTO subjects (name, level, teacherId, createdAt) VALUES (?, ?, ?, ?)'
    );
    const insPkg = db.prepare(
      'INSERT INTO packages (subjectId, name, sessionsCount, price, createdAt) VALUES (?, ?, ?, ?, ?)'
    );
    const insGrp = db.prepare(
      'INSERT INTO groups (subjectId, name, dayOfWeek, timeHHMM, createdAt) VALUES (?, ?, ?, ?, ?)'
    );

    const createdSubjects: Array<{
      id: number;
      name: string;
      level: Level;
      teacherId: number;
      teacherName: string;
      teacherPercentage: number;
      pkg4Id: number;
      pkg4Price: number;
      pkg8Id: number;
      pkg8Price: number;
      grp1Id: number;
      grp2Id: number;
    }> = [];

    const todayDow = now.getDay();

    subjectSpecs.forEach((sp, idx) => {
      const teacherId = teacherIds[sp.teacherIdx];
      const teacherSpec = teacherSpecs[sp.teacherIdx];
      const sInfo = insSubject.run(sp.name, sp.level, teacherId, daysAgoIso(40));
      const subjectId = Number(sInfo.lastInsertRowid);

      const p4 = insPkg.run(subjectId, 'باقة 4 حصص', 4, sp.basePrice4, daysAgoIso(40));
      const p4Id = Number(p4.lastInsertRowid);
      db.prepare('UPDATE packages SET barcode = ? WHERE id = ?').run(generatePackageEan13(p4Id), p4Id);
      const p8 = insPkg.run(subjectId, 'باقة 8 حصص', 8, sp.basePrice8, daysAgoIso(40));
      const p8Id = Number(p8.lastInsertRowid);
      db.prepare('UPDATE packages SET barcode = ? WHERE id = ?').run(generatePackageEan13(p8Id), p8Id);

      // Schedule group 1 on today's day-of-week for half of subjects so auto-match is demonstrable
      const dow1 = idx % 2 === 0 ? todayDow : (todayDow + 2) % 7;
      const dow2 = (todayDow + 4) % 7;
      const h1 = String(14 + (idx % 4)).padStart(2, '0');
      const g1 = insGrp.run(subjectId, 'القسم الأول', dow1, `${h1}:00`, daysAgoIso(40));
      const g2 = insGrp.run(subjectId, 'القسم الثاني', dow2, '16:30', daysAgoIso(40));

      createdSubjects.push({
        id: subjectId,
        name: sp.name,
        level: sp.level,
        teacherId,
        teacherName: teacherSpec.name,
        teacherPercentage: teacherSpec.percentage,
        pkg4Id: Number(p4.lastInsertRowid),
        pkg4Price: sp.basePrice4,
        pkg8Id: Number(p8.lastInsertRowid),
        pkg8Price: sp.basePrice8,
        grp1Id: Number(g1.lastInsertRowid),
        grp2Id: Number(g2.lastInsertRowid),
      });
    });

    // 3. 120 Students with Algerian names, phone numbers, EAN-13 cards, multi-subject enrollments
    const insStudent = db.prepare(
      'INSERT INTO students (fullName, parentPhone, level, createdAt) VALUES (?, ?, ?, ?)'
    );
    const insCard = db.prepare(
      'INSERT INTO cards (barcode, studentId, createdAt) VALUES (?, ?, ?)'
    );
    const insIssuedBarcode = db.prepare(
      'INSERT OR IGNORE INTO issued_barcodes (barcode, sequenceNum, createdAt, printedAt) VALUES (?, ?, ?, ?)'
    );
    const insSub = db.prepare(
      `INSERT INTO subscriptions
       (studentId, subjectId, packageId, groupId, barcode, totalSessions, remainingSessions, price, paidAmount, createdAt)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const insPay = db.prepare(
      'INSERT INTO payments (subscriptionId, studentId, amount, paidAt, type) VALUES (?, ?, ?, ?, ?)'
    );
    const insAtt = db.prepare(
      `INSERT INTO attendances
       (studentId, subscriptionId, subjectId, teacherId, attendedAt, sessionValue, teacherPercentage, teacherPayoutId)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const insMsg = db.prepare(
      `INSERT INTO message_queue
       (attendanceId, studentId, studentName, parentPhone, body, status, createdAt)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    );

    const prefixes = ['05', '06', '07'];
    let totalAttendances = 0;

    for (let i = 1; i <= 120; i++) {
      const fn = FIRST_NAMES[(i * 7) % FIRST_NAMES.length];
      const ln = LAST_NAMES[(i * 5 + Math.floor(i / 6)) % LAST_NAMES.length];
      const fullName = `${fn} ${ln}`;
      const phone = `${prefixes[i % 3]}${String(50000000 + i * 13791).slice(0, 8)}`;
      const level = LEVELS[i % LEVELS.length];
      const createdAt = daysAgoIso(30 - (i % 20), 10, 0);

      const stInfo = insStudent.run(fullName, phone, level, createdAt);
      const studentId = Number(stInfo.lastInsertRowid);

      const barcode = generateEan13(i);
      insCard.run(barcode, studentId, createdAt);
      insIssuedBarcode.run(barcode, i, createdAt, createdAt);

      // Enroll 1, 2, or 3 subjects on the same card
      const subjectsForStudent = i % 3 === 0 ? 2 : i % 10 === 0 ? 3 : 1;
      for (let sIdx = 0; sIdx < subjectsForStudent; sIdx++) {
        const subj = createdSubjects[(i + sIdx * 3) % createdSubjects.length];
        const use8 = (i + sIdx) % 2 === 0;
        const pkgId = use8 ? subj.pkg8Id : subj.pkg4Id;
        const totalSessions = use8 ? 8 : 4;
        const price = use8 ? subj.pkg8Price : subj.pkg4Price;
        const grpId = i % 2 === 0 ? subj.grp1Id : subj.grp2Id;

        // Some students have full payment, some partial (credit), some depleted
        const hasCredit = i % 5 === 0 && sIdx === 0;
        const isDepleted = i % 11 === 0 && sIdx === 0;
        const paidAtReg = hasCredit ? Math.round(price * 0.5) : price;
        const attendedCount = isDepleted ? totalSessions : (i % 3) + 1;
        const remaining = Math.max(0, totalSessions - attendedCount);

        const subInfo = insSub.run(
          studentId,
          subj.id,
          pkgId,
          grpId,
          barcode,
          totalSessions,
          remaining,
          price,
          paidAtReg,
          createdAt
        );
        const subId = Number(subInfo.lastInsertRowid);

        if (paidAtReg > 0) {
          insPay.run(subId, studentId, paidAtReg, createdAt, 'registration');
        }

        // Some credit settlements
        if (hasCredit && i % 10 === 0) {
          const settleAmt = Math.round((price - paidAtReg) * 0.5);
          if (settleAmt > 0) {
            db.prepare('UPDATE subscriptions SET paidAmount = paidAmount + ? WHERE id = ?').run(
              settleAmt,
              subId
            );
            insPay.run(subId, studentId, settleAmt, daysAgoIso(2, 16, 0), 'credit_settlement');
          }
        }

        // Historical attendances over recent weeks
        const sessionValue = calculateSessionValue(price, totalSessions);
        for (let a = 0; a < attendedCount; a++) {
          const daysAgo = a === 0 && i <= 18 ? 0 : (a + 1) * 4 + (i % 5);
          const attAt = daysAgoIso(daysAgo, 14 + (a % 3), (i * 7) % 55);
          const attInfo = insAtt.run(
            studentId,
            subId,
            subj.id,
            subj.teacherId,
            attAt,
            sessionValue,
            subj.teacherPercentage,
            null
          );
          const attId = Number(attInfo.lastInsertRowid);
          totalAttendances += 1;

          // Create queue messages for recent attendances with varied statuses
          if (daysAgo <= 3) {
            const msgStatus =
              i % 4 === 0 ? 'simulated' : i % 4 === 1 ? 'opened' : 'pending';
            const creditRem = calculateCredit(price, paidAtReg);
            const body = buildAttendanceMessageText({
              studentName: fullName,
              subjectName: subj.name,
              attendedAt: attAt,
              remainingSessions: remaining,
              totalSessions,
              creditRemaining: creditRem,
            });
            insMsg.run(attId, studentId, fullName, phone, body, msgStatus, attAt);
          }
        }
      }
    }

    // Update barcodeCounter to 120
    db.prepare(
      "INSERT INTO app_meta (key, value) VALUES ('barcodeCounter', '120') ON CONFLICT(key) DO UPDATE SET value = excluded.value"
    ).run();

    // 4. Payouts for first 3 teachers for previous month (or attendances older than 7 days)
    const prevMonthDate = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const prevMonth = `${prevMonthDate.getFullYear()}-${String(prevMonthDate.getMonth() + 1).padStart(2, '0')}`;
    const insPayout = db.prepare(
      'INSERT INTO teacher_payouts (teacherId, amount, sessionsCount, month, createdAt) VALUES (?, ?, ?, ?, ?)'
    );

    for (let tIdx = 0; tIdx < 3; tIdx++) {
      const tid = teacherIds[tIdx];
      const unpaidPrev = db
        .prepare(
          'SELECT id, sessionValue, teacherPercentage FROM attendances WHERE teacherId = ? AND substr(attendedAt, 1, 7) = ? AND teacherPayoutId IS NULL'
        )
        .all(tid, prevMonth) as Array<{ id: number; sessionValue: number; teacherPercentage: number }>;

      if (unpaidPrev.length > 0) {
        const amt =
          Math.round(
            unpaidPrev.reduce(
              (acc, a) => acc + calculateTeacherShare(a.sessionValue, a.teacherPercentage),
              0
            ) * 100
          ) / 100;
        const pInfo = insPayout.run(tid, amt, unpaidPrev.length, prevMonth, daysAgoIso(1));
        const payoutId = Number(pInfo.lastInsertRowid);
        const upd = db.prepare('UPDATE attendances SET teacherPayoutId = ? WHERE id = ?');
        for (const a of unpaidPrev) {
          upd.run(payoutId, a.id);
        }
      }
    }

    return {
      teachers: teacherIds.length,
      subjects: createdSubjects.length,
      students: 120,
      attendances: totalAttendances,
    };
  });

  return tx();
}
