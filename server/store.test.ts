import test from 'node:test';
import assert from 'node:assert/strict';
import { createDatabase } from './db';
import { SchoolStore } from './store';
import { isValidEan13 } from '../src/shared/rules';

function makeStore() {
  const db = createDatabase(':memory:');
  const store = new SchoolStore(db);
  store.setupFirstDirector('عجو عبد الرحيم', '1234');
  const t = store.createTeacher('بوعلام بن علي', 60);
  const s = store.createSubject('رياضيات', '3AS', t.id);
  const pkg = store.createPackage(s.id, 'باقة 4 حصص', 4, 2000);
  const s2 = store.createSubject('فيزياء', '3AS', t.id);
  const pkg2 = store.createPackage(s2.id, 'باقة 4 حصص', 4, 2400);
  return { store, t, s, pkg, s2, pkg2 };
}

test('Transactional attendance deducts 1 session, creates message, and is idempotent with clientMutationId', () => {
  const { store, pkg } = makeStore();
  const barcodes = store.generateNewBarcodes(1);
  assert.equal(isValidEan13(barcodes[0]), true);

  const reg = store.registerEnrollment({
    mode: 'new',
    fullName: 'أمين بن علي',
    parentPhone: '0661234567',
    level: '3AS',
    packageId: pkg.id,
    paidAmount: 1000,
    barcode: barcodes[0],
  });

  const mutId = 'offline-scan-uuid-1';
  const res1 = store.scanAttendance({ barcode: barcodes[0], clientMutationId: mutId });
  assert.equal(res1.status, 'success');
  if (res1.status === 'success') {
    assert.equal(res1.subscription.remainingSessions, 3);
    assert.equal(res1.creditRemaining, 1000);
  }

  // Re-sending same clientMutationId does not deduct another session
  const res2 = store.scanAttendance({ barcode: barcodes[0], clientMutationId: mutId });
  assert.equal(res2.status, 'success');
  if (res2.status === 'success') {
    assert.equal(res2.subscription.remainingSessions, 3);
  }

  const profile = store.getStudentProfile(reg.studentId)!;
  assert.equal(profile.attendances.length, 1);
  assert.equal(store.listMessages().length, 1);
});

test('Prevent card reuse across different students and enforce renewal only after depletion', () => {
  const { store, pkg, pkg2 } = makeStore();
  const [card1] = store.generateNewBarcodes(1);

  const reg1 = store.registerEnrollment({
    mode: 'new',
    fullName: 'سارة قاسمي',
    parentPhone: '0551234567',
    level: '3AS',
    packageId: pkg.id,
    paidAmount: 2000,
    barcode: card1,
  });

  // Cannot assign card1 to another new student
  assert.throws(() => {
    store.registerEnrollment({
      mode: 'new',
      fullName: 'تلميذ آخر',
      parentPhone: '0771234567',
      level: '3AS',
      packageId: pkg.id,
      paidAmount: 2000,
      barcode: card1,
    });
  }, /هذه البطاقة مرتبطة مسبقا بتلميذ آخر/);

  // Can add a second subject on same card for same student
  store.registerEnrollment({
    mode: 'existing',
    studentId: reg1.studentId,
    packageId: pkg2.id,
    paidAmount: 2400,
    barcode: card1,
  });

  // Cannot renew while sessions remain
  assert.throws(() => {
    store.renewSubscription({
      oldSubscriptionId: reg1.subscriptionId,
      packageId: pkg.id,
      paidAmount: 2000,
    });
  }, /لا يمكن تجديد الاشتراك قبل نفاد الحصص/);

  // Exhaust all 4 sessions
  for (let i = 0; i < 4; i++) {
    const out = store.scanAttendance({ subscriptionId: reg1.subscriptionId });
    assert.equal(out.status, 'success');
  }

  // Now scanning that specific depleted subscription returns depleted
  const depleted = store.scanAttendance({ subscriptionId: reg1.subscriptionId });
  assert.equal(depleted.status, 'depleted');

  // Now renewal succeeds
  const renewed = store.renewSubscription({
    oldSubscriptionId: reg1.subscriptionId,
    packageId: pkg.id,
    paidAmount: 2000,
  });
  assert.equal(renewed.remainingSessions, 4);
});

test('Credit settlement and undo settlement restore exact debt', () => {
  const { store, pkg } = makeStore();
  const [card1] = store.generateNewBarcodes(1);
  const reg = store.registerEnrollment({
    mode: 'new',
    fullName: 'وليد حداد',
    parentPhone: '0661112233',
    level: '3AS',
    packageId: pkg.id,
    paidAmount: 500,
    barcode: card1,
  });

  let credits = store.listCredits();
  assert.equal(credits.totalAmount, 1500);

  const payment = store.settleCredit(reg.subscriptionId, 700);
  credits = store.listCredits();
  assert.equal(credits.totalAmount, 800);
  assert.equal(credits.recentSettlements.length, 1);

  store.undoCreditSettlement(payment.id);
  credits = store.listCredits();
  assert.equal(credits.totalAmount, 1500);
  assert.equal(credits.recentSettlements.length, 0);
});

test('Monthly teacher payout settles only target month attendances', () => {
  const { store, t, pkg } = makeStore();
  const [card1] = store.generateNewBarcodes(1);
  const reg = store.registerEnrollment({
    mode: 'new',
    fullName: 'مريم عيساوي',
    parentPhone: '0771112233',
    level: '3AS',
    packageId: pkg.id,
    paidAmount: 2000,
    barcode: card1,
  });

  // Record 2 attendances, backdate one to 2026-10 and keep one in 2026-11
  store.scanAttendance({ subscriptionId: reg.subscriptionId });
  store.scanAttendance({ subscriptionId: reg.subscriptionId });
  store.db.prepare("UPDATE attendances SET attendedAt = '2026-10-15T14:00:00.000Z' WHERE id = 1").run();
  store.db.prepare("UPDATE attendances SET attendedAt = '2026-11-15T14:00:00.000Z' WHERE id = 2").run();

  const payoutOct = store.payTeacher(t.id, '2026-10');
  assert.equal(payoutOct.sessionsCount, 1);
  assert.equal(payoutOct.amount, 300); // 500 * 60%

  const prof = store.getTeacherProfile(t.id, true)!;
  assert.ok(prof.stats);
  assert.equal(prof.stats.paidAmount, 300);
  assert.equal(prof.stats.unpaidAmount, 300);
});

test('Barcode generator never repeats and stays valid EAN-13 starting with 200', () => {
  const { store } = makeStore();
  const batch1 = store.generateNewBarcodes(5);
  const batch2 = store.generateNewBarcodes(5);
  const all = new Set([...batch1, ...batch2]);
  assert.equal(all.size, 10);
  for (const code of all) {
    assert.equal(code.startsWith('200'), true);
    assert.equal(isValidEan13(code), true);
  }
});

test('Bulk message queue, oldest pending lookup, and WhatsApp sent/failed status updates', () => {
  const { store, pkg } = makeStore();
  const [c1, c2] = store.generateNewBarcodes(2);
  const s1 = store.registerEnrollment({
    mode: 'new',
    fullName: 'تلميذ 1',
    parentPhone: '0661000001',
    level: '3AS',
    packageId: pkg.id,
    paidAmount: 2000,
    barcode: c1,
  });
  const s2 = store.registerEnrollment({
    mode: 'new',
    fullName: 'تلميذ 2',
    parentPhone: '0661000002',
    level: '3AS',
    packageId: pkg.id,
    paidAmount: 2000,
    barcode: c2,
  });

  const count = store.queueBulkMessages([
    { studentId: s1.studentId, studentName: 'تلميذ 1', parentPhone: '0661000001', body: 'رسالة 1' },
    { studentId: s2.studentId, studentName: 'تلميذ 2', parentPhone: '0661000002', body: 'رسالة 2' },
  ]);
  assert.equal(count, 2);

  const first = store.getOldestPendingMessage();
  assert.ok(first);
  assert.equal(first.studentName, 'تلميذ 1');

  store.updateMessageStatus(first.id, 'sent');
  assert.equal(store.getMessageById(first.id)?.status, 'sent');

  const second = store.getOldestPendingMessage();
  assert.ok(second);
  assert.equal(second.studentName, 'تلميذ 2');

  store.updateMessageStatus(second.id, 'failed');
  assert.equal(store.getMessageById(second.id)?.status, 'failed');
  assert.equal(store.getOldestPendingMessage(), null);
});

test('Observer badge barcode authenticates observer and invalidates old code upon rotation', () => {
  const { store } = makeStore();
  const obs = store.createObserver('كريم المراقب', '4321');
  assert.ok(obs.badgeCode && obs.badgeCode.startsWith('202') && isValidEan13(obs.badgeCode));

  const authed = store.authenticateByBadgeCode(obs.badgeCode);
  assert.ok(authed);
  assert.equal(authed.id, obs.id);
  assert.equal(authed.role, 'observer');

  const rotated = store.rotateObserverBadge(obs.id);
  assert.ok(rotated.startsWith('202') && isValidEan13(rotated));
  assert.notEqual(rotated, obs.badgeCode);
  assert.equal(store.authenticateByBadgeCode(obs.badgeCode), null);
  assert.equal(store.authenticateByBadgeCode(rotated)?.id, obs.id);

  // Legacy EDF- code is auto-upgraded to 202 EAN-13 on listUsersWithBadges()
  store.db.prepare('UPDATE users SET badgeCode = ? WHERE id = ?').run('EDF-LEGACY1234', obs.id);
  const upgraded = store.listUsersWithBadges().find((u) => u.id === obs.id);
  assert.ok(upgraded?.badgeCode && upgraded.badgeCode.startsWith('202') && isValidEan13(upgraded.badgeCode));
});

test('Undo attendance restores session and cancels pending message; prevents undo after teacher payout', () => {
  const { store, t, pkg } = makeStore();
  const [card] = store.generateNewBarcodes(1);
  const reg = store.registerEnrollment({
    mode: 'new',
    fullName: 'يوسف منصوري',
    parentPhone: '0661234567',
    level: '3AS',
    packageId: pkg.id,
    paidAmount: 2000,
    barcode: card,
  });

  const scan1 = store.scanAttendance({ subscriptionId: reg.subscriptionId });
  assert.equal(scan1.status, 'success');
  if (scan1.status === 'success') {
    assert.equal(scan1.subscription.remainingSessions, 3);
    assert.equal(store.listMessages('pending').length, 1);

    const undone = store.undoAttendance(scan1.attendance.id);
    assert.equal(undone.subscription?.remainingSessions, 4);
    assert.equal(store.listMessages().length, 0);
    assert.equal(store.getStudentProfile(reg.studentId)?.attendances.length, 0);
  }

  // Record another attendance and settle teacher payout -> undo must be rejected
  const scan2 = store.scanAttendance({ subscriptionId: reg.subscriptionId });
  assert.equal(scan2.status, 'success');
  store.payTeacher(t.id);
  if (scan2.status === 'success') {
    assert.throws(() => {
      store.undoAttendance(scan2.attendance.id);
    }, /لا يمكن التراجع عن حضور تمت تسويته/);
  }
});

test('Edit attendance subscription moves session between subjects and edit subscription updates sessions and group', () => {
  const { store, s, s2, pkg, pkg2 } = makeStore();
  const g1 = store.createGroup(s.id, 'فوج أ', 1, '14:00');
  const [card] = store.generateNewBarcodes(1);

  const r1 = store.registerEnrollment({
    mode: 'new',
    fullName: 'إيمان بن عمر',
    parentPhone: '0551234567',
    level: '3AS',
    packageId: pkg.id,
    paidAmount: 2000,
    barcode: card,
  });
  const r2 = store.registerEnrollment({
    mode: 'existing',
    studentId: r1.studentId,
    packageId: pkg2.id,
    paidAmount: 2400,
    barcode: card,
  });

  const scan = store.scanAttendance({ subscriptionId: r1.subscriptionId });
  assert.equal(scan.status, 'success');
  if (scan.status === 'success') {
    const moved = store.updateAttendanceSubscription(scan.attendance.id, r2.subscriptionId);
    assert.equal(moved.subjectId, s2.id);

    const prof = store.getStudentProfile(r1.studentId)!;
    const sub1 = prof.subscriptions.find((x) => x.id === r1.subscriptionId)!;
    const sub2 = prof.subscriptions.find((x) => x.id === r2.subscriptionId)!;
    assert.equal(sub1.remainingSessions, 4);
    assert.equal(sub2.remainingSessions, 3);
    assert.match(store.listMessages()[0].body, /فيزياء/);

    const updatedSub1 = store.updateSubscriptionDetails(r1.subscriptionId, {
      remainingSessions: 2,
      totalSessions: 6,
      groupId: g1.id,
    });
    assert.equal(updatedSub1.remainingSessions, 2);
    assert.equal(updatedSub1.totalSessions, 6);
    assert.equal(updatedSub1.groupId, g1.id);
  }
});

test('Observer notes allow one new note per 2 hours for observers, edits within 2 hours, and unrestricted for director', () => {
  const { store, pkg } = makeStore();
  const [card] = store.generateNewBarcodes(1);
  const reg = store.registerEnrollment({
    mode: 'new',
    fullName: 'آدم زروقي',
    parentPhone: '0771234567',
    level: '3AS',
    packageId: pkg.id,
    paidAmount: 2000,
    barcode: card,
  });

  const obs = store.createObserver('سفيان المراقب', '1111');
  const t0 = new Date('2026-12-10T10:00:00.000Z');
  const t1 = new Date('2026-12-10T11:00:00.000Z');
  const t2 = new Date('2026-12-10T12:05:00.000Z');

  const n1 = store.createObserverNote(
    { userId: obs.id, name: obs.name, role: 'observer' },
    { category: 'student', studentId: reg.studentId, content: 'وصل متأخرا 10 دقائق' },
    t0
  );
  assert.equal(n1.studentName, 'آدم زروقي');

  // Blocked within 2 hours
  assert.throws(() => {
    store.createObserverNote(
      { userId: obs.id, name: obs.name, role: 'observer' },
      { category: 'general', content: 'ملاحظة ثانية' },
      t1
    );
  }, /كل ساعتين فقط/);

  // Can edit existing note within 2 hours
  const edited = store.updateObserverNote(
    n1.id,
    { userId: obs.id, role: 'observer' },
    'وصل متأخرا 10 دقائق وتم تنبيهه',
    t1
  );
  assert.match(edited.content, /تم تنبيهه/);

  // Allowed again after 2 hours
  const n2 = store.createObserverNote(
    { userId: obs.id, name: obs.name, role: 'observer' },
    { category: 'general', content: 'الفترة المسائية هادئة' },
    t2
  );
  assert.equal(store.listObserverNotes().length, 2);

  // Director can add anytime and delete
  const dir = store.listUsersPublic().find((u) => u.role === 'director')!;
  const dn = store.createObserverNote(
    { userId: dir.id, name: dir.name, role: 'director' },
    { category: 'general', content: 'ملاحظة المدير' },
    t2
  );
  assert.equal(store.listObserverNotes().length, 3);
  store.deleteObserverNote(dn.id, { userId: dir.id, role: 'director' });
  store.deleteObserverNote(n2.id, { userId: obs.id, role: 'observer' });
  assert.equal(store.listObserverNotes().length, 1);
});

test('Daily attendance stats returns counts, unique students, subject breakdown, and 7-day history', () => {
  const { store, pkg, pkg2 } = makeStore();
  const [c1] = store.generateNewBarcodes(1);
  const r1 = store.registerEnrollment({
    mode: 'new',
    fullName: 'نسيم بن يحيى',
    parentPhone: '0661234567',
    level: '3AS',
    packageId: pkg.id,
    paidAmount: 2000,
    barcode: c1,
  });
  const r2 = store.registerEnrollment({
    mode: 'existing',
    studentId: r1.studentId,
    packageId: pkg2.id,
    paidAmount: 2400,
    barcode: c1,
  });

  store.scanAttendance({ subscriptionId: r1.subscriptionId });
  store.scanAttendance({ subscriptionId: r2.subscriptionId });

  const today = new Date().toISOString().slice(0, 10);
  const stats = store.getDailyAttendanceStats(today);
  assert.equal(stats.totalAttendances, 2);
  assert.equal(stats.uniqueStudentsCount, 1);
  assert.equal(stats.subjectsCount, 2);
  assert.equal(stats.bySubject.length, 2);
  assert.equal(stats.last7Days.length, 7);
});

test('Printed and issued barcodes are permanently recorded and never regenerated even after student deletion or counter reset', () => {
  const { store, pkg } = makeStore();

  const batch1 = store.generateNewBarcodes(4);
  assert.equal(batch1.length, 4);
  assert.equal(new Set(batch1).size, 4);

  const markRes = store.markBarcodesPrinted(batch1);
  assert.equal(markRes.markedCount, 4);

  // Register student with one of the printed cards, then delete student
  const reg = store.registerEnrollment({
    mode: 'new',
    fullName: 'تلميذ تجريبي',
    parentPhone: '0661234567',
    level: '1AS',
    packageId: pkg.id,
    paidAmount: 2000,
    barcode: batch1[0],
  });
  store.db.prepare('DELETE FROM students WHERE id = ?').run(reg.studentId);

  // Even if app_meta.barcodeCounter were lowered, issued_barcodes prevents any reuse
  store.db
    .prepare("UPDATE app_meta SET value = '0' WHERE key = 'barcodeCounter'")
    .run();

  const batch2 = store.generateNewBarcodes(4);
  for (const code of batch2) {
    assert.equal(batch1.includes(code), false, `Barcode ${code} must never be regenerated`);
  }

  const regStats = store.getBarcodeRegistryStats();
  assert.equal(regStats.totalIssued, 8);
  assert.equal(regStats.totalPrinted, 4);
  assert.equal(regStats.unprintedCount, 4);

  // Backup export & import keeps issued_barcodes intact
  const backup = store.exportBackupJson();
  store.importBackupJson(backup);
  const regStatsAfterImport = store.getBarcodeRegistryStats();
  assert.equal(regStatsAfterImport.totalIssued, 8);
  assert.equal(regStatsAfterImport.totalPrinted, 4);
});

test('Observer dashboard and 2-hour payments summary aggregate current 2-hour window payments accurately', () => {
  const { store, pkg } = makeStore();
  const [card] = store.generateNewBarcodes(1);

  const reg = store.registerEnrollment({
    mode: 'new',
    fullName: 'ياسين بوعلام',
    parentPhone: '0661234567',
    level: '2AS',
    packageId: pkg.id,
    paidAmount: 1500,
    barcode: card,
  });

  store.settleCredit(reg.subscriptionId, 500);

  const twoHour = store.getTwoHourPaymentsSummary();
  assert.equal(twoHour.totalAmount, 2000);
  assert.equal(twoHour.paymentsCount, 2);
  assert.equal(twoHour.byType.registration, 1500);
  assert.equal(twoHour.byType.credit_settlement, 500);
  assert.equal(twoHour.payments.length, 2);

  // Observer dashboard sees 2-hour payments summary and today's profits while director-only global finance remains null
  const obsDash = store.getDashboardSummary(false);
  assert.equal(obsDash.finance, null);
  assert.equal(obsDash.twoHourPayments.totalAmount, 2000);
  assert.equal(obsDash.twoHourPayments.paymentsCount, 2);
  assert.equal(obsDash.todayStats.cashReceived, 2000);
});

test('Package barcode scan prompts for student name, records pay-per-session drop-in profit, and supports undo', () => {
  const { store, t, pkg } = makeStore();
  assert.equal(pkg.barcode.startsWith('201'), true);
  assert.equal(isValidEan13(pkg.barcode), true);

  assert.equal(store.getDropInSessionPrice(), 400);

  const scanRes = store.scanAttendance({ barcode: pkg.barcode });
  assert.equal(scanRes.status, 'package_session_prompt');
  if (scanRes.status === 'package_session_prompt') {
    assert.equal(scanRes.pkg.id, pkg.id);
    assert.equal(scanRes.defaultSessionPrice, 400);
  }

  const dropIn = store.recordPackageSession({
    packageId: pkg.id,
    studentName: 'رامي بلقاسم',
    clientMutationId: 'dropin-mut-1',
  });
  assert.equal(dropIn.status, 'package_session_success');
  assert.equal(dropIn.amount, 400);
  assert.equal(dropIn.attendance.isDropIn, true);
  assert.equal(dropIn.attendance.subscriptionId, null);

  // Idempotent retry
  const dropInRetry = store.recordPackageSession({
    packageId: pkg.id,
    studentName: 'رامي بلقاسم',
    clientMutationId: 'dropin-mut-1',
  });
  assert.equal(dropInRetry.attendance.id, dropIn.attendance.id);

  // Verify Observer dashboard hides teacher shares & school profit while keeping cash/sessions stats
  const obsDash = store.getDashboardSummary(false);
  assert.equal(obsDash.todayStats.todayDropInCount, 1);
  assert.equal(obsDash.todayStats.dropInCash, 400);
  assert.equal(obsDash.todayStats.cashReceived, 400);
  assert.equal(obsDash.todayStats.sessionsValue, 400);
  assert.equal(obsDash.todayStats.teacherShares, null);
  assert.equal(obsDash.todayStats.schoolProfit, null);
  assert.equal(obsDash.twoHourPayments.totalAmount, 400);
  assert.equal(obsDash.twoHourPayments.byType.session_dropin, 400);

  // Director dashboard sees full teacher shares & school profit breakdown (60% of 400 = 240, school = 160)
  const dirDash = store.getDashboardSummary(true);
  assert.equal(dirDash.todayStats.teacherShares, 240);
  assert.equal(dirDash.todayStats.schoolProfit, 160);

  const todayStr = new Date().toISOString().slice(0, 10);
  const obsRev = store.getDailyRevenue(todayStr, undefined, false);
  assert.equal(obsRev.dropInCash, 400);
  assert.equal(obsRev.dropInSessionsCount, 1);
  assert.equal(obsRev.teacherShares, null);
  assert.equal(obsRev.schoolShare, null);

  const dirRev = store.getDailyRevenue(todayStr, undefined, true);
  assert.equal(dirRev.teacherShares, 240);
  assert.equal(dirRev.schoolShare, 160);

  const obsStats = store.getDailyAttendanceStats(todayStr, false);
  assert.equal(obsStats.totalAttendances, 1);
  assert.equal(obsStats.dropInCount, 1);
  assert.equal(obsStats.uniqueStudentsCount, 1);
  assert.equal(obsStats.totalSchoolShare, null);

  const teacherProf = store.getTeacherProfile(t.id, true)!;
  assert.equal(teacherProf.stats!.unpaidAmount, 240);

  // Undo deletes both the drop-in attendance and payment
  store.undoAttendance(dropIn.attendance.id);
  const revAfterUndo = store.getDailyRevenue(todayStr);
  assert.equal(revAfterUndo.cashReceived, 0);
  assert.equal(revAfterUndo.sessionsCount, 0);
});

test('Cancelling a subscription after 1 studied session records negative refund in current 2-hour window', () => {
  const { store, t, pkg } = makeStore(); // 4 sessions = 2000 => 500 per session
  const [card] = store.generateNewBarcodes(1);
  const reg = store.registerEnrollment({
    mode: 'new',
    fullName: 'عبد النور منصوري',
    parentPhone: '0661234567',
    level: '3AS',
    packageId: pkg.id,
    paidAmount: 2000,
    barcode: card,
  });

  // Backdate the initial registration payment by 4 hours so it belongs to a previous 2-hour window
  const fourHoursAgo = new Date(Date.now() - 4 * 60 * 60 * 1000).toISOString();
  store.db
    .prepare('UPDATE payments SET paidAt = ? WHERE subscriptionId = ?')
    .run(fourHoursAgo, reg.subscriptionId);

  // Student studies 1 session (500 دج deducted)
  const att = store.scanAttendance({ subscriptionId: reg.subscriptionId });
  assert.equal(att.status, 'success');

  // Now student cancels subscription -> remaining 1500 دج refunded in current 2-hour window as -1500
  const cancelRes = store.cancelSubscriptionWithRefund(reg.subscriptionId);
  assert.equal(cancelRes.usedSessions, 1);
  assert.equal(cancelRes.deductedAmount, 500);
  assert.equal(cancelRes.refundAmount, 1500);
  assert.equal(cancelRes.subscription.status, 'cancelled');
  assert.equal(cancelRes.subscription.remainingSessions, 0);
  assert.equal(cancelRes.refundPayment?.amount, -1500);
  assert.equal(cancelRes.refundPayment?.type, 'refund');

  // Current 2-hour window shows negative total (-1500)
  const twoHour = store.getTwoHourPaymentsSummary();
  assert.equal(twoHour.totalAmount, -1500);
  assert.equal(twoHour.byType.refund, -1500);

  // Observer dashboard shows negative 2-hour balance and no credit remaining on cancelled sub
  const obsDash = store.getDashboardSummary(false);
  assert.equal(obsDash.twoHourPayments.totalAmount, -1500);
  assert.equal(obsDash.totalCredit, 0);

  // Teacher still earns 60% of the 1 studied session (300 دج)
  const teacherProf = store.getTeacherProfile(t.id, true)!;
  assert.equal(teacherProf.stats!.unpaidAmount, 300);

  // Cancelled card can no longer be scanned for that cancelled sub
  const postCancelScan = store.scanAttendance({ barcode: card });
  assert.equal(postCancelScan.status, 'not_enrolled');
});

test('Teacher share and payout are 100% independent of student credit (teacher is paid in all cases)', () => {
  const { store, t, pkg } = makeStore(); // 4 sessions = 2000 => 500/session, teacher 60% => 300/session
  const [card1, card2] = store.generateNewBarcodes(2);

  // Student 1 registers with 0 DZD paid (100% credit = 2000 DZD)
  const reg1 = store.registerEnrollment({
    mode: 'new',
    fullName: 'أمين بن سالم',
    parentPhone: '0661112233',
    level: '3AS',
    packageId: pkg.id,
    paidAmount: 0,
    barcode: card1,
  });

  // Student attends 2 sessions despite having 2000 DZD unpaid credit
  const scan1 = store.scanAttendance({ subscriptionId: reg1.subscriptionId });
  const scan2 = store.scanAttendance({ subscriptionId: reg1.subscriptionId });
  assert.equal(scan1.status, 'success');
  assert.equal(scan2.status, 'success');

  // Cash collected is 0, credit is 2000, yet teacher gets full 600 DZD (2 * 300)
  const adminOv = store.getAdminFinanceOverview();
  assert.equal(adminOv.finance.cashCollected, 0);
  assert.equal(adminOv.finance.teacherShares, 600);
  assert.equal(adminOv.finance.unpaidTeacherShares, 600);
  assert.equal(adminOv.unpaidTeachers.length, 1);
  assert.equal(adminOv.unpaidTeachers[0].unpaidAmount, 600);

  const teacherProf = store.getTeacherProfile(t.id, true)!;
  assert.equal(teacherProf.stats!.unpaidAmount, 600);

  // Director pays teacher full 600 DZD even with 0 cash collected from student
  const payout = store.payTeacher(t.id);
  assert.equal(payout.amount, 600);
  assert.equal(payout.sessionsCount, 2);

  // Later settling the student's credit updates school cash without altering or double-paying teacher
  store.settleCredit(reg1.subscriptionId, 2000);
  const teacherProfAfterSettle = store.getTeacherProfile(t.id, true)!;
  assert.equal(teacherProfAfterSettle.stats!.paidAmount, 600);
  assert.equal(teacherProfAfterSettle.stats!.unpaidAmount, 0);

  // Student 2 registers with 0 DZD paid, attends 1 session, then cancels -> teacher still earns 300 DZD
  const reg2 = store.registerEnrollment({
    mode: 'new',
    fullName: 'سارة قاسمي',
    parentPhone: '0551234567',
    level: '3AS',
    packageId: pkg.id,
    paidAmount: 0,
    barcode: card2,
  });
  const scanS2 = store.scanAttendance({ subscriptionId: reg2.subscriptionId });
  assert.equal(scanS2.status, 'success');
  const cancelS2 = store.cancelSubscriptionWithRefund(reg2.subscriptionId);
  assert.equal(cancelS2.refundAmount, 0);

  const teacherProf2 = store.getTeacherProfile(t.id, true)!;
  assert.equal(teacherProf2.stats!.unpaidAmount, 300);

  // Cancelled subscription does not leak into totalCredit or future attendance credit alerts
  const credits = store.listCredits();
  assert.equal(credits.totalAmount, 0);
});

test('Observer views redact all teacher percentages, shares, monthly income, payouts, and school profit splits', () => {
  const { store, t, s, pkg } = makeStore();
  const [card] = store.generateNewBarcodes(1);
  const reg = store.registerEnrollment({
    mode: 'new',
    fullName: 'خالد زغدود',
    parentPhone: '0661998877',
    level: '3AS',
    packageId: pkg.id,
    paidAmount: 2000,
    barcode: card,
  });

  const scan = store.scanAttendance({ subscriptionId: reg.subscriptionId });
  assert.equal(scan.status, 'success');
  store.payTeacher(t.id);

  // Teachers overview for observer omits percentage, unpaidSessions, unpaidAmount, and subject teacherPercentage
  const obsTeachers = store.getTeachersOverview(false);
  assert.equal(obsTeachers.teachers.length, 1);
  const obsT = obsTeachers.teachers[0] as unknown as Record<string, unknown>;
  assert.equal('percentage' in obsT, false);
  assert.equal('unpaidSessions' in obsT, false);
  assert.equal('unpaidAmount' in obsT, false);
  assert.equal(obsTeachers.teachers[0].subjects.length, 2);
  const obsSubj = obsTeachers.teachers[0].subjects[0] as unknown as Record<string, unknown>;
  assert.equal('teacherPercentage' in obsSubj, false);

  // Director sees full teacher overview
  const dirTeachers = store.getTeachersOverview(true);
  const dirT = dirTeachers.teachers[0] as { percentage?: number; unpaidAmount?: number };
  assert.equal(dirT.percentage, 60);
  assert.equal(dirT.unpaidAmount, 0);

  // Teacher profile for observer omits percentage, stats, monthlyIncome, payouts, while preserving groups/students
  const obsProf = store.getTeacherProfile(t.id, false)!;
  assert.equal('percentage' in (obsProf.teacher as unknown as Record<string, unknown>), false);
  assert.equal('teacherPercentage' in (obsProf.subjects[0] as unknown as Record<string, unknown>), false);
  assert.equal(obsProf.stats, null);
  assert.equal(obsProf.monthlyIncome.length, 0);
  assert.equal(obsProf.payouts.length, 0);
  assert.equal(obsProf.students.length, 1);
  assert.equal(obsProf.students[0].studentName, 'خالد زغدود');

  // Student profile for observer omits teacherPercentage in attendances
  const obsStudProf = store.getStudentProfile(reg.studentId, false)!;
  assert.equal(obsStudProf.attendances.length, 1);
  assert.equal('teacherPercentage' in (obsStudProf.attendances[0] as unknown as Record<string, unknown>), false);

  // Daily stats & revenue for observer omit teacherPercentage, totalSchoolShare, teacherShares, schoolShare
  const todayStr = new Date().toISOString().slice(0, 10);
  const obsDailyStats = store.getDailyAttendanceStats(todayStr, false);
  assert.equal(obsDailyStats.totalSchoolShare, null);
  assert.equal('teacherPercentage' in (obsDailyStats.attendances[0] as unknown as Record<string, unknown>), false);

  const obsDailyRev = store.getDailyRevenue(todayStr, undefined, false);
  assert.equal(obsDailyRev.teacherShares, null);
  assert.equal(obsDailyRev.schoolShare, null);
  assert.equal(obsDailyRev.cashReceived, 2000);
  assert.equal(obsDailyRev.sessionsValue, 500);

  // Dashboard summary for observer omits teacherPercentage in recentAttendances and teacherShares/schoolProfit
  const obsDash = store.getDashboardSummary(false);
  assert.equal(obsDash.todayStats.teacherShares, null);
  assert.equal(obsDash.todayStats.schoolProfit, null);
  assert.equal('teacherPercentage' in (obsDash.recentAttendances[0] as unknown as Record<string, unknown>), false);
  assert.equal(s.id > 0, true);
});

test('Multiple observer devices (two or more) can pair simultaneously and operate independently', () => {
  const { store } = makeStore();
  const code = store.getPairingCode();

  const dev1 = store.pairObserverDevice(code, 'جهاز المراقب 1', '192.168.1.21');
  const dev2 = store.pairObserverDevice(code, 'جهاز المراقب 2', '192.168.1.22');

  assert.notEqual(dev1.deviceId, dev2.deviceId);
  assert.notEqual(dev1.deviceToken, dev2.deviceToken);
  assert.equal(store.verifyPairedDevice(dev1.deviceId, dev1.deviceToken), true);
  assert.equal(store.verifyPairedDevice(dev2.deviceId, dev2.deviceToken), true);

  const devices = store.listPairedDevices();
  assert.equal(devices.length, 2);

  // Disconnecting device 1 keeps device 2 connected
  store.revokePairedDevice(dev1.deviceId);
  assert.equal(store.verifyPairedDevice(dev1.deviceId, dev1.deviceToken), false);
  assert.equal(store.verifyPairedDevice(dev2.deviceId, dev2.deviceToken), true);
  assert.equal(store.listPairedDevices().length, 1);
  assert.equal(store.listPairedDevices()[0].id, dev2.deviceId);
});

test('Staff barcode attendance handles check-in, check-out, unified scanner routing, badge rotation, inactive blocking, undo, monthly summary, and backup roundtrip', () => {
  const { store } = makeStore();

  const staff = store.createStaff({
    fullName: 'أمين بوزيد',
    roleTitle: 'أستاذ',
    phone: '0661234567',
  });
  assert.equal(staff.badgeCode.startsWith('203'), true);
  assert.equal(isValidEan13(staff.badgeCode), true);
  assert.equal(staff.active, true);

  // Check-in via scanStaffAttendance with idempotency
  const checkIn = store.scanStaffAttendance({
    barcode: staff.badgeCode,
    actorName: 'عجو عبد الرحيم',
    clientMutationId: 'staff-mut-1',
    nowIso: '2026-12-14T08:00:00.000Z',
  });
  assert.equal(checkIn.status, 'staff_checkin');
  if (checkIn.status === 'staff_checkin') {
    assert.equal(checkIn.staff.id, staff.id);
    assert.equal(checkIn.attendance.workDate, '2026-12-14');
    assert.equal(checkIn.attendance.checkOutAt, null);
  }

  // Idempotent retry returns same check-in without toggling to check-out
  const checkInDup = store.scanStaffAttendance({
    barcode: staff.badgeCode,
    clientMutationId: 'staff-mut-1',
    nowIso: '2026-12-14T08:05:00.000Z',
  });
  assert.equal(checkInDup.status, 'staff_checkin');

  // Unified main gate scanner routes 203... barcode to check-out
  const checkOut = store.scanAttendance({
    barcode: staff.badgeCode,
    actorName: 'عجو عبد الرحيم',
    nowIso: '2026-12-14T12:30:00.000Z',
  });
  assert.equal(checkOut.status, 'staff_checkout');
  if (checkOut.status === 'staff_checkout') {
    assert.equal(checkOut.attendance.durationMinutes, 270);
    assert.equal(checkOut.attendance.checkOutAt, '2026-12-14T12:30:00.000Z');
  }

  // Undo check-out reopens the open shift
  if (checkOut.status === 'staff_checkout') {
    const undone = store.undoStaffAttendance(checkOut.attendance.id, 'auto');
    assert.equal(undone.reopenedCheckIn, true);
    assert.equal(undone.deleted, false);
  }

  // Re-close shift at 13:00 (300 mins = 5h)
  const reClosed = store.scanStaffAttendance({
    barcode: staff.badgeCode,
    nowIso: '2026-12-14T13:00:00.000Z',
  });
  assert.equal(reClosed.status, 'staff_checkout');
  if (reClosed.status === 'staff_checkout') {
    assert.equal(reClosed.attendance.durationMinutes, 300);
  }

  // Overview & monthly hours summary
  const overview = store.getStaffAttendanceOverview({ date: '2026-12-14', month: '2026-12' });
  assert.equal(overview.stats.totalStaff, 1);
  assert.equal(overview.stats.activeStaff, 1);
  assert.equal(overview.stats.checkedInNow, 0);
  assert.equal(overview.stats.checkedInTodayCount, 1);
  assert.equal(overview.stats.completedTodayCount, 1);
  assert.equal(overview.stats.totalWorkedMinutesToday, 300);
  assert.equal(overview.monthlySummary[0].daysWorked, 1);
  assert.equal(overview.monthlySummary[0].completedShiftsCount, 1);
  assert.equal(overview.monthlySummary[0].totalMinutes, 300);

  // Deactivating staff blocks scans
  store.updateStaff(staff.id, { active: false });
  const blocked = store.scanStaffAttendance({ barcode: staff.badgeCode });
  assert.equal(blocked.status, 'staff_inactive');
  store.updateStaff(staff.id, { active: true });

  // Rotating badge invalidates old barcode and activates new 203... barcode
  const oldCode = staff.badgeCode;
  const rotatedCode = store.rotateStaffBadge(staff.id);
  assert.equal(rotatedCode.startsWith('203'), true);
  assert.equal(isValidEan13(rotatedCode), true);
  assert.notEqual(rotatedCode, oldCode);
  assert.equal(store.scanStaffAttendance({ barcode: oldCode }).status, 'unknown_staff_card');

  const secondCheckIn = store.scanStaffAttendance({
    barcode: rotatedCode,
    nowIso: '2026-12-15T09:00:00.000Z',
  });
  assert.equal(secondCheckIn.status, 'staff_checkin');

  // Backup export & import preserves staff and staff_attendances
  const backup = store.exportBackupJson();
  assert.equal(backup.tables.staff.length, 1);
  assert.equal(backup.tables.staff_attendances.length, 2);
  store.importBackupJson(backup);

  const afterRestore = store.getStaffAttendanceOverview({ date: '2026-12-14', month: '2026-12' });
  assert.equal(afterRestore.staff.length, 1);
  assert.equal(afterRestore.staff[0].badgeCode, rotatedCode);
  assert.equal(afterRestore.monthlySummary[0].daysWorked, 2);
  assert.equal(afterRestore.monthlySummary[0].openShiftsCount, 1);
});

