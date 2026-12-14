import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAttendanceMessageText,
  buildObserverLoginQrPayload,
  buildObserverPairQrPayload,
  buildTeacherAbsenceMessageText,
  buildWhatsAppDesktopUrl,
  calculateCredit,
  calculateSessionValue,
  calculateShiftDurationMinutes,
  calculateSubscriptionCancelRefund,
  calculateTeacherShare,
  canRenewSubscription,
  checkObserverNoteCooldown,
  clampAutoSendIntervalSec,
  DEFAULT_DROPIN_SESSION_PRICE,
  filterUnpaidAttendancesForMonth,
  formatAlgerianWhatsAppPhone,
  formatDurationArabic,
  formatTwoHourPeriodLabel,
  formatWhatsAppJid,
  generateEan13,
  generateObserverEan13,
  generatePackageEan13,
  generateStaffEan13,
  isValidAlgerianPhone,
  isValidEan13,
  isValidStaffBadgeCode,
  parseObserverScanPayload,
  pickPreferredLanUrl,
  SCHOOL_PHONE,
  resolveSubscriptionForScan,
  validateCardAssignment,
} from './rules';
import { extractTransparentLogoPixels } from '../lib/transparentLogo';
import { GroupItem, Subscription } from './types';

test('EAN-13 generation starts with 200 and passes check digit validation', () => {
  const b1 = generateEan13(1);
  const b2 = generateEan13(42);
  const b3 = generateEan13(123456);
  assert.equal(b1.startsWith('200'), true);
  assert.equal(b1.length, 13);
  assert.equal(isValidEan13(b1), true);
  assert.equal(isValidEan13(b2), true);
  assert.equal(isValidEan13(b3), true);
  assert.notEqual(b1, b2);

  // Tamper check digit
  const tampered = b1.slice(0, 12) + ((Number(b1[12]) + 1) % 10);
  assert.equal(isValidEan13(tampered), false);
});

test('Algerian phone validation and WhatsApp formatting', () => {
  assert.equal(isValidAlgerianPhone('0661234567'), true);
  assert.equal(isValidAlgerianPhone('0551234567'), true);
  assert.equal(isValidAlgerianPhone('0771234567'), true);
  assert.equal(isValidAlgerianPhone('0441234567'), false);
  assert.equal(isValidAlgerianPhone('066123'), false);

  assert.equal(formatAlgerianWhatsAppPhone('0661234567'), '213661234567');
  assert.equal(formatAlgerianWhatsAppPhone('+213 661-23-45-67'), '213661234567');
  assert.equal(formatAlgerianWhatsAppPhone('00213661234567'), '213661234567');
  assert.equal(formatWhatsAppJid('0661234567'), '213661234567@s.whatsapp.net');
  assert.equal(formatWhatsAppJid('+213 661 23 45 67'), '213661234567@s.whatsapp.net');
  assert.equal(clampAutoSendIntervalSec(2), 8);
  assert.equal(clampAutoSendIntervalSec(15), 15);
  assert.equal(clampAutoSendIntervalSec(500), 120);
  const url = buildWhatsAppDesktopUrl('0661234567', 'مرحبا');
  assert.equal(url.startsWith('whatsapp://send?phone=213661234567&text='), true);
});

test('Prevent assigning a used card to another student or duplicate active subject', () => {
  const r1 = validateCardAssignment(10, 20, [], 1);
  assert.equal(r1.ok, false);
  if (!r1.ok) assert.equal(r1.error, 'هذه البطاقة مرتبطة مسبقا بتلميذ آخر');

  const r2 = validateCardAssignment(10, 10, [{ subjectId: 2, remainingSessions: 3 }], 2);
  assert.equal(r2.ok, false);

  // Same student, different subject on same card -> allowed
  const r3 = validateCardAssignment(10, 10, [{ subjectId: 2, remainingSessions: 3 }], 5);
  assert.equal(r3.ok, true);
});

test('Renewal is allowed only when all existing subscriptions for that subject have 0 remaining sessions', () => {
  assert.equal(canRenewSubscription([{ remainingSessions: 1 }]), false);
  assert.equal(canRenewSubscription([{ remainingSessions: 0 }]), true);
  assert.equal(
    canRenewSubscription([{ remainingSessions: 0 }, { remainingSessions: 0 }]),
    true
  );
});

test('Credit, session value, and teacher share calculations', () => {
  assert.equal(calculateCredit(3200, 2000), 1200);
  assert.equal(calculateCredit(3200, 3200), 0);
  const val = calculateSessionValue(3200, 8);
  assert.equal(val, 400);
  assert.equal(calculateTeacherShare(val, 60), 240);
});

test('Scan auto-matching picks scheduled group within 90 minutes or asks user to choose', () => {
  const now = new Date('2026-12-07T14:15:00'); // Monday (getDay() === 1)
  const groups = new Map<number, GroupItem>([
    [
      1,
      {
        id: 1,
        subjectId: 10,
        name: 'القسم الأول',
        dayOfWeek: 1,
        timeHHMM: '14:30',
        createdAt: '',
      },
    ],
    [
      2,
      {
        id: 2,
        subjectId: 11,
        name: 'القسم الثاني',
        dayOfWeek: 3,
        timeHHMM: '10:00',
        createdAt: '',
      },
    ],
  ]);

  const subs: Subscription[] = [
    {
      id: 100,
      studentId: 1,
      subjectId: 10,
      packageId: 1,
      groupId: 1,
      barcode: '2000000000018',
      totalSessions: 8,
      remainingSessions: 5,
      price: 3200,
      paidAmount: 3200,
      createdAt: '',
      subjectName: 'رياضيات',
    },
    {
      id: 101,
      studentId: 1,
      subjectId: 11,
      packageId: 2,
      groupId: 2,
      barcode: '2000000000018',
      totalSessions: 8,
      remainingSessions: 4,
      price: 3200,
      paidAmount: 2000,
      createdAt: '',
      subjectName: 'فيزياء',
    },
  ];

  const matched = resolveSubscriptionForScan(subs, groups, now);
  assert.equal(matched.kind, 'auto');
  if (matched.kind === 'auto') {
    assert.equal(matched.subscription.id, 100);
  }

  // Far away time -> asks to choose
  const farTime = new Date('2026-12-07T20:00:00');
  const choose = resolveSubscriptionForScan(subs, groups, farTime);
  assert.equal(choose.kind, 'choose');

  // Depleted card -> returns depleted
  const depleted = resolveSubscriptionForScan(
    subs.map((s) => ({ ...s, remainingSessions: 0 })),
    groups,
    now
  );
  assert.equal(depleted.kind, 'depleted');
});

test('Monthly teacher payout filters only unpaid sessions in target month', () => {
  const attendances = [
    { id: 1, teacherId: 5, attendedAt: '2026-11-10T10:00:00', teacherPayoutId: null },
    { id: 2, teacherId: 5, attendedAt: '2026-11-17T10:00:00', teacherPayoutId: 99 },
    { id: 3, teacherId: 5, attendedAt: '2026-12-02T10:00:00', teacherPayoutId: null },
    { id: 4, teacherId: 6, attendedAt: '2026-11-12T10:00:00', teacherPayoutId: null },
  ];
  const nov = filterUnpaidAttendancesForMonth(attendances, 5, '2026-11');
  assert.equal(nov.length, 1);
  assert.equal(nov[0].id, 1);
});

test('Attendance and absence WhatsApp message formatting', () => {
  const attMsg = buildAttendanceMessageText({
    studentName: 'أمين بن علي',
    subjectName: 'رياضيات',
    attendedAt: new Date('2026-12-07T14:30:00'),
    remainingSessions: 3,
    totalSessions: 4,
    creditRemaining: 500,
  });
  assert.match(attMsg, /EDIFICE ELITE/);
  assert.match(attMsg, /تم تسجيل حضور التلميذ «أمين بن علي»/);
  assert.match(attMsg, /الحصص المتبقية: 3 من 4/);
  assert.match(attMsg, /المبلغ المتبقي: 500 دج/);

  const absMsg = buildTeacherAbsenceMessageText({
    subjectName: 'فيزياء',
    teacherName: 'كريم منصوري',
    studentName: 'سارة قاسمي',
    dateStr: '2026-12-08',
    note: 'ظرف عائلي طارئ',
  });
  assert.match(absMsg, /إعلام بغياب الأستاذ/);
  assert.match(absMsg, /لن تُخصم هذه الحصة من رصيد التلميذ/);
});

test('Observer pairing & quick-login barcode/QR payload parsing and URL safety', () => {
  const pairQr = buildObserverPairQrPayload('http://192.168.1.25:3000/', '483492');
  assert.deepEqual(parseObserverScanPayload(pairQr), {
    kind: 'pair',
    serverUrl: 'http://192.168.1.25:3000',
    pairingCode: '483492',
  });

  const obsEan13 = generateObserverEan13(123456789);
  assert.equal(obsEan13.startsWith('202'), true);
  assert.equal(isValidEan13(obsEan13), true);

  assert.deepEqual(parseObserverScanPayload(obsEan13), {
    kind: 'login',
    badgeCode: obsEan13,
  });

  const eanQr = buildObserverLoginQrPayload('http://192.168.1.25:3000', '483492', obsEan13);
  assert.deepEqual(parseObserverScanPayload(eanQr), {
    kind: 'pair_and_login',
    serverUrl: 'http://192.168.1.25:3000',
    pairingCode: '483492',
    badgeCode: obsEan13,
  });

  const fullQr = buildObserverLoginQrPayload(
    'http://192.168.1.25:3000',
    '483492',
    'edf-a1b2c3d4e5'
  );
  assert.deepEqual(parseObserverScanPayload(fullQr), {
    kind: 'pair_and_login',
    serverUrl: 'http://192.168.1.25:3000',
    pairingCode: '483492',
    badgeCode: 'EDF-A1B2C3D4E5',
  });

  assert.deepEqual(parseObserverScanPayload('edf-9988aabbcc'), {
    kind: 'login',
    badgeCode: 'EDF-9988AABBCC',
  });

  // Reject unsafe schemes, invalid EAN-13 check digits, or student 200... cards
  assert.equal(parseObserverScanPayload('EDIFICE|P|javascript:alert(1)|483492'), null);
  assert.equal(parseObserverScanPayload('EDIFICE|L|http://192.168.1.25:3000|12|EDF-AABBCCDD'), null);
  assert.equal(parseObserverScanPayload('2000000000015'), null);
  assert.equal(parseObserverScanPayload('2020000000019'), null);

  // Prefer real private LAN IP over APIPA link-local
  assert.equal(
    pickPreferredLanUrl(
      ['http://169.254.8.1:3000', 'http://192.168.1.50:3000'],
      'http://localhost:3000'
    ),
    'http://192.168.1.50:3000'
  );
});

test('Observer 2-hour period formatting and cooldown enforcement', () => {
  assert.equal(formatTwoHourPeriodLabel(new Date('2026-12-10T11:15:00')), '10:00 - 12:00');
  assert.equal(formatTwoHourPeriodLabel(new Date('2026-12-10T22:45:00')), '22:00 - 00:00');

  const t0 = new Date('2026-12-10T10:00:00.000Z');
  const t1 = new Date('2026-12-10T11:30:00.000Z');
  const t2 = new Date('2026-12-10T12:00:00.000Z');

  assert.equal(checkObserverNoteCooldown(null, 'observer', t0).canCreate, true);
  const blocked = checkObserverNoteCooldown(t0.toISOString(), 'observer', t1);
  assert.equal(blocked.canCreate, false);
  assert.equal(blocked.remainingMs, 30 * 60 * 1000);
  assert.equal(checkObserverNoteCooldown(t0.toISOString(), 'observer', t2).canCreate, true);
  assert.equal(checkObserverNoteCooldown(t0.toISOString(), 'director', t1).canCreate, true);
});

test('Package EAN-13 barcode generation and subscription cancellation refund calculation', () => {
  const pkgBarcode = generatePackageEan13(7);
  assert.equal(pkgBarcode.startsWith('201'), true);
  assert.equal(pkgBarcode.length, 13);
  assert.equal(isValidEan13(pkgBarcode), true);

  // Paid 2000 for 4 sessions, studied 1 session -> 500 deducted, 1500 refunded
  const refundCalc = calculateSubscriptionCancelRefund({
    price: 2000,
    paidAmount: 2000,
    totalSessions: 4,
    remainingSessions: 3,
  });
  assert.equal(refundCalc.usedSessions, 1);
  assert.equal(refundCalc.sessionValue, 500);
  assert.equal(refundCalc.deductedAmount, 500);
  assert.equal(refundCalc.refundAmount, 1500);
  assert.equal(refundCalc.netPaidAfterRefund, 500);

  // Cancelled subscriptions should be excluded by scan resolution and allow new renewal
  const cancelledSub: Subscription = {
    id: 50,
    studentId: 1,
    subjectId: 10,
    packageId: 1,
    groupId: null,
    barcode: '2000000000018',
    totalSessions: 4,
    remainingSessions: 3,
    price: 500,
    paidAmount: 500,
    status: 'cancelled',
    createdAt: '',
  };
  assert.equal(resolveSubscriptionForScan([cancelledSub], new Map()).kind, 'none');
  assert.equal(canRenewSubscription([cancelledSub]), true);
});

test('Default session price is 400 DA, school phone matches, and logo extractor clears outer slate while keeping center emblem', () => {
  assert.equal(DEFAULT_DROPIN_SESSION_PRICE, 400);
  assert.equal(SCHOOL_PHONE, '+213 770 23 42 16');

  // Create a synthetic 20x20 image:
  // - slate background RGB(48, 56, 62) everywhere
  // - cyan ring around (4..15, 2..11) RGB(0, 200, 255)
  // - black 'E' inside the ring (7..12, 4..9) RGB(10, 12, 14)
  // - gold text pixel at bottom (y=16, x=8) RGB(245, 165, 20) with a slate hole at (y=16, x=10)
  const w = 20;
  const h = 20;
  const data = new Uint8ClampedArray(w * h * 4);
  const setPx = (x: number, y: number, r: number, g: number, b: number) => {
    const i = (y * w + x) * 4;
    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
    data[i + 3] = 255;
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      setPx(x, y, 48, 56, 62);
    }
  }
  for (let y = 2; y <= 11; y++) {
    for (let x = 4; x <= 15; x++) {
      setPx(x, y, 0, 200, 255);
    }
  }
  for (let y = 4; y <= 9; y++) {
    for (let x = 7; x <= 12; x++) {
      setPx(x, y, 10, 12, 14);
    }
  }
  setPx(8, 16, 245, 165, 20);

  extractTransparentLogoPixels(data, w, h);

  // Outer corner cleared
  assert.equal(data[3], 0);
  // Cyan ring kept
  assert.equal(data[(3 * w + 5) * 4 + 3], 255);
  // Inner black E kept
  assert.equal(data[(6 * w + 9) * 4 + 3], 255);
  // Gold bottom wordmark kept
  assert.equal(data[(16 * w + 8) * 4 + 3], 255);
  // Bottom text-zone slate hole cleared
  assert.equal(data[(16 * w + 10) * 4 + 3], 0);
});

test('Staff EAN-13 barcode generation (203...), validation, and shift duration formatting', () => {
  const b1 = generateStaffEan13(1);
  const b2 = generateStaffEan13(98765);
  assert.equal(b1.startsWith('203'), true);
  assert.equal(b1.length, 13);
  assert.equal(isValidEan13(b1), true);
  assert.equal(isValidStaffBadgeCode(b1), true);
  assert.equal(isValidStaffBadgeCode(b2), true);
  assert.notEqual(b1, b2);

  // Reject non-203 barcodes and tampered check digits
  assert.equal(isValidStaffBadgeCode(generateEan13(1)), false);
  assert.equal(isValidStaffBadgeCode(generatePackageEan13(1)), false);
  assert.equal(isValidStaffBadgeCode(generateObserverEan13(1)), false);
  const badCheck = b1.slice(0, 12) + ((Number(b1[12]) + 1) % 10);
  assert.equal(isValidStaffBadgeCode(badCheck), false);

  // Shift duration calculations & Arabic formatting
  assert.equal(
    calculateShiftDurationMinutes('2026-12-14T08:00:00.000Z', '2026-12-14T12:30:00.000Z'),
    270
  );
  assert.equal(
    calculateShiftDurationMinutes('2026-12-14T12:00:00.000Z', '2026-12-14T11:00:00.000Z'),
    0
  );
  assert.equal(formatDurationArabic(null), '—');
  assert.equal(formatDurationArabic(45), '45 د');
  assert.equal(formatDurationArabic(120), '2 س');
  assert.equal(formatDurationArabic(270), '4 س و 30 د');
});

