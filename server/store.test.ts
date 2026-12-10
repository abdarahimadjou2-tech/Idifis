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
  assert.ok(obs.badgeCode && obs.badgeCode.startsWith('EDF-'));

  const authed = store.authenticateByBadgeCode(obs.badgeCode.toLowerCase());
  assert.ok(authed);
  assert.equal(authed.id, obs.id);
  assert.equal(authed.role, 'observer');

  const rotated = store.rotateObserverBadge(obs.id);
  assert.notEqual(rotated, obs.badgeCode);
  assert.equal(store.authenticateByBadgeCode(obs.badgeCode), null);
  assert.equal(store.authenticateByBadgeCode(rotated)?.id, obs.id);
});


