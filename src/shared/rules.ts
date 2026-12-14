import {
  ARABIC_DAYS,
  GroupItem,
  LEVELS,
  Level,
  Subscription,
} from './types';

export function isValidLevel(value: string): value is Level {
  return (LEVELS as readonly string[]).includes(value);
}

export function isValidAlgerianPhone(phone: string): boolean {
  return /^0[567]\d{8}$/.test(phone.trim());
}

export function formatAlgerianWhatsAppPhone(phone: string): string {
  let cleaned = phone.trim().replace(/[\s\-()]+/g, '');
  if (cleaned.startsWith('+')) {
    cleaned = cleaned.slice(1);
  } else if (cleaned.startsWith('00')) {
    cleaned = cleaned.slice(2);
  }
  if (/^0[567]\d{8}$/.test(cleaned)) {
    return `213${cleaned.slice(1)}`;
  }
  if (/^213[567]\d{8}$/.test(cleaned)) {
    return cleaned;
  }
  return cleaned;
}

export function buildWhatsAppDesktopUrl(phone: string, text: string): string {
  const intlPhone = formatAlgerianWhatsAppPhone(phone);
  return `whatsapp://send?phone=${encodeURIComponent(intlPhone)}&text=${encodeURIComponent(text)}`;
}

export function formatWhatsAppJid(phone: string): string {
  const intlPhone = formatAlgerianWhatsAppPhone(phone).replace(/\D/g, '');
  if (!intlPhone) {
    throw new Error('رقم الهاتف غير صالح للإرسال عبر واتساب');
  }
  return `${intlPhone}@s.whatsapp.net`;
}

export function clampAutoSendIntervalSec(seconds: number): number {
  if (!Number.isFinite(seconds)) return 12;
  return Math.min(120, Math.max(8, Math.round(seconds)));
}

export function computeEan13CheckDigit(first12: string): string {
  if (!/^\d{12}$/.test(first12)) {
    throw new Error('EAN-13 base must be exactly 12 digits');
  }
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    const digit = Number(first12[i]);
    sum += i % 2 === 0 ? digit : digit * 3;
  }
  const mod = sum % 10;
  return String(mod === 0 ? 0 : 10 - mod);
}

export function generateEan13(sequenceNumber: number): string {
  if (!Number.isInteger(sequenceNumber) || sequenceNumber < 1 || sequenceNumber > 999999999) {
    throw new Error('Invalid barcode sequence number');
  }
  const base12 = `200${String(sequenceNumber).padStart(9, '0')}`;
  return `${base12}${computeEan13CheckDigit(base12)}`;
}

export function generatePackageEan13(packageId: number): string {
  if (!Number.isInteger(packageId) || packageId < 1 || packageId > 999999999) {
    throw new Error('Invalid package barcode sequence number');
  }
  const base12 = `201${String(packageId).padStart(9, '0')}`;
  return `${base12}${computeEan13CheckDigit(base12)}`;
}

export function generateObserverEan13(sequenceOrSeed: number): string {
  if (!Number.isInteger(sequenceOrSeed) || sequenceOrSeed < 1 || sequenceOrSeed > 999999999) {
    throw new Error('Invalid observer barcode sequence number');
  }
  const base12 = `202${String(sequenceOrSeed).padStart(9, '0')}`;
  return `${base12}${computeEan13CheckDigit(base12)}`;
}

export function generateStaffEan13(sequenceOrSeed: number): string {
  if (!Number.isInteger(sequenceOrSeed) || sequenceOrSeed < 1 || sequenceOrSeed > 999999999) {
    throw new Error('Invalid staff barcode sequence number');
  }
  const base12 = `203${String(sequenceOrSeed).padStart(9, '0')}`;
  return `${base12}${computeEan13CheckDigit(base12)}`;
}

export function isValidEan13(barcode: string): boolean {
  if (!/^\d{13}$/.test(barcode)) return false;
  const expected = computeEan13CheckDigit(barcode.slice(0, 12));
  return barcode[12] === expected;
}

export function isValidObserverBadgeCode(code: string): boolean {
  const clean = code.trim().toUpperCase();
  if (/^202\d{10}$/.test(clean) && isValidEan13(clean)) {
    return true;
  }
  return /^EDF-[A-Z0-9]{8,16}$/.test(clean);
}

export function isValidStaffBadgeCode(code: string): boolean {
  const clean = code.trim();
  return /^203\d{10}$/.test(clean) && isValidEan13(clean);
}

export function extractCounterFrom200Barcode(barcode: string): number {
  if (!isValidEan13(barcode) || !barcode.startsWith('200')) return 0;
  return Number(barcode.slice(3, 12));
}

export function calculateCredit(price: number, paidAmount: number): number {
  return Math.max(0, Math.round((price - paidAmount) * 100) / 100);
}

export const DEFAULT_DROPIN_SESSION_PRICE = 400;
export const SCHOOL_PHONE = '+213 770 23 42 16';
export const STAFF_ROLE_SUGGESTIONS = [
  'أستاذ',
  'مراقب',
  'إداري',
  'استقبال',
  'عون أمن',
  'عامل نظافة',
] as const;

export function calculateShiftDurationMinutes(checkInIso: string, checkOutIso: string): number {
  const inMs = new Date(checkInIso).getTime();
  const outMs = new Date(checkOutIso).getTime();
  if (!Number.isFinite(inMs) || !Number.isFinite(outMs) || outMs <= inMs) {
    return 0;
  }
  return Math.round((outMs - inMs) / 60000);
}

export function formatDurationArabic(minutes: number | null | undefined): string {
  if (minutes === null || minutes === undefined || !Number.isFinite(minutes) || minutes < 0) {
    return '—';
  }
  const total = Math.round(minutes);
  const hours = Math.floor(total / 60);
  const mins = total % 60;
  if (hours === 0) {
    return `${mins} د`;
  }
  if (mins === 0) {
    return `${hours} س`;
  }
  return `${hours} س و ${mins} د`;
}

export function calculateSessionValue(price: number, totalSessions: number): number {
  if (totalSessions <= 0) return 0;
  return Math.round((price / totalSessions) * 100) / 100;
}

export function calculateTeacherShare(sessionValue: number, percentage: number): number {
  return Math.round(sessionValue * (percentage / 100) * 100) / 100;
}

export function calculateSubscriptionCancelRefund(params: {
  price: number;
  paidAmount: number;
  totalSessions: number;
  remainingSessions: number;
}): {
  usedSessions: number;
  sessionValue: number;
  deductedAmount: number;
  refundAmount: number;
  netPaidAfterRefund: number;
} {
  const usedSessions = Math.max(0, params.totalSessions - params.remainingSessions);
  const sessionValue = calculateSessionValue(params.price, params.totalSessions);
  const deductedAmount = Math.round(usedSessions * sessionValue * 100) / 100;
  const refundAmount = Math.max(0, Math.round((params.paidAmount - deductedAmount) * 100) / 100);
  const netPaidAfterRefund = Math.max(0, Math.round((params.paidAmount - refundAmount) * 100) / 100);
  return {
    usedSessions,
    sessionValue,
    deductedAmount,
    refundAmount,
    netPaidAfterRefund,
  };
}

export function canRenewSubscription(
  existingForSubject: Pick<Subscription, 'remainingSessions' | 'status'>[]
): boolean {
  return existingForSubject.every((s) => s.status === 'cancelled' || s.remainingSessions <= 0);
}

export function validateCardAssignment(
  existingCardOwnerId: number | null,
  targetStudentId: number | null,
  existingActiveSubscriptionsForCard: Pick<
    Subscription,
    'subjectId' | 'remainingSessions' | 'status'
  >[],
  newSubjectId: number
): { ok: true } | { ok: false; error: string } {
  if (existingCardOwnerId !== null && targetStudentId !== existingCardOwnerId) {
    return { ok: false, error: 'هذه البطاقة مرتبطة مسبقا بتلميذ آخر' };
  }
  const hasActiveSameSubject = existingActiveSubscriptionsForCard.some(
    (s) => s.subjectId === newSubjectId && s.remainingSessions > 0 && s.status !== 'cancelled'
  );
  if (hasActiveSameSubject) {
    return { ok: false, error: 'يوجد اشتراك نشط بالفعل لهذه المادة على نفس البطاقة' };
  }
  return { ok: true };
}

export function parseTimeToMinutes(hhmm: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) return null;
  return h * 60 + min;
}

/**
 * Selects the matching active subscription for a card at `now`.
 * - If 1 active subscription -> returns { kind: 'auto', subscription }.
 * - If >1 active subscriptions -> looks for any active subscription whose group
 *   is scheduled today within +/- 90 minutes, picking the closest one.
 * - Otherwise returns { kind: 'choose', options }.
 */
export function resolveSubscriptionForScan(
  subscriptionsOnCard: Subscription[],
  groupsById: Map<number, GroupItem>,
  now: Date = new Date()
):
  | { kind: 'auto'; subscription: Subscription }
  | { kind: 'choose'; options: Subscription[] }
  | { kind: 'depleted'; subscriptions: Subscription[] }
  | { kind: 'none' } {
  const nonCancelled = subscriptionsOnCard.filter((s) => s.status !== 'cancelled');
  if (nonCancelled.length === 0) {
    return { kind: 'none' };
  }

  const active = nonCancelled.filter((s) => s.remainingSessions > 0);
  if (active.length === 0) {
    return { kind: 'depleted', subscriptions: nonCancelled };
  }
  if (active.length === 1) {
    return { kind: 'auto', subscription: active[0] };
  }

  const todayDow = now.getDay();
  const nowMinutes = now.getHours() * 60 + now.getMinutes();

  let best: { sub: Subscription; diff: number } | null = null;
  for (const sub of active) {
    if (!sub.groupId) continue;
    const grp = groupsById.get(sub.groupId);
    if (!grp || grp.dayOfWeek !== todayDow) continue;
    const grpMinutes = parseTimeToMinutes(grp.timeHHMM);
    if (grpMinutes === null) continue;
    const diff = Math.abs(nowMinutes - grpMinutes);
    if (diff <= 90) {
      if (!best || diff < best.diff) {
        best = { sub, diff };
      }
    }
  }

  if (best) {
    return { kind: 'auto', subscription: best.sub };
  }
  return { kind: 'choose', options: active };
}

export function formatArabicDateTime(dateInput: Date | string): string {
  const d = typeof dateInput === 'string' ? new Date(dateInput) : dateInput;
  const dayName = ARABIC_DAYS[d.getDay()] ?? '';
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${dayName} ${yyyy}-${mm}-${dd} ${hh}:${min}`;
}

export function buildAttendanceMessageText(params: {
  studentName: string;
  subjectName: string;
  attendedAt: Date | string;
  remainingSessions: number;
  totalSessions: number;
  creditRemaining: number;
}): string {
  const lines = [
    '🏫 EDIFICE ELITE',
    '',
    `✅ تم تسجيل حضور التلميذ «${params.studentName}»`,
    `📚 المادة: ${params.subjectName}`,
    `🕐 ${formatArabicDateTime(params.attendedAt)}`,
    '',
    `🔢 الحصص المتبقية: ${params.remainingSessions} من ${params.totalSessions}`,
  ];
  if (params.creditRemaining > 0) {
    lines.push(`⚠️ المبلغ المتبقي: ${params.creditRemaining} دج`);
  }
  return lines.join('\n');
}

export function buildTeacherAbsenceMessageText(params: {
  subjectName: string;
  teacherName: string;
  studentName: string;
  dateStr: string;
  note: string;
}): string {
  const noteLine = params.note.trim() ? `📝 ${params.note.trim()}` : '📝 لا توجد ملاحظات إضافية';
  return [
    '🏫 EDIFICE ELITE',
    '',
    '📢 إعلام بغياب الأستاذ',
    `نُعلمكم أن حصة «${params.subjectName}» مع الأستاذ ${params.teacherName}`,
    `الخاصة بالتلميذ «${params.studentName}»`,
    `لن تُقام يوم ${params.dateStr}.`,
    '',
    noteLine,
    '',
    'لن تُخصم هذه الحصة من رصيد التلميذ. نعتذر عن الإزعاج 🌹',
  ].join('\n');
}

export function filterUnpaidAttendancesForMonth<
  T extends { teacherId: number; attendedAt: string; teacherPayoutId: number | null }
>(attendances: T[], teacherId: number, monthYYYYMM: string): T[] {
  return attendances.filter(
    (a) =>
      a.teacherId === teacherId &&
      a.teacherPayoutId === null &&
      a.attendedAt.slice(0, 7) === monthYYYYMM
  );
}

export function isSafeHttpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function buildObserverPairQrPayload(serverUrl: string, pairingCode: string): string {
  const cleanUrl = serverUrl.trim().replace(/\/+$/, '');
  return `EDIFICE|P|${cleanUrl}|${pairingCode.trim()}`;
}

export function buildObserverLoginQrPayload(
  serverUrl: string,
  pairingCode: string,
  badgeCode: string
): string {
  const cleanUrl = serverUrl.trim().replace(/\/+$/, '');
  return `EDIFICE|L|${cleanUrl}|${pairingCode.trim()}|${badgeCode.trim().toUpperCase()}`;
}

export type ObserverScanAction =
  | { kind: 'pair'; serverUrl: string; pairingCode: string }
  | { kind: 'pair_and_login'; serverUrl: string; pairingCode: string; badgeCode: string }
  | { kind: 'login'; badgeCode: string };

function normalizeDigits(input: string): string {
  return input.replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
}

export function parseObserverScanPayload(raw: string): ObserverScanAction | null {
  const trimmed = normalizeDigits(raw.trim());
  if (!trimmed) return null;

  if (isValidObserverBadgeCode(trimmed)) {
    return { kind: 'login', badgeCode: trimmed.toUpperCase() };
  }

  const parts = trimmed.split('|');
  if (parts[0] === 'EDIFICE' && parts[1] === 'P' && parts.length === 4) {
    const serverUrl = parts[2].trim().replace(/\/+$/, '');
    const pairingCode = parts[3].trim();
    if (!isSafeHttpUrl(serverUrl) || !/^\d{6}$/.test(pairingCode)) return null;
    return { kind: 'pair', serverUrl, pairingCode };
  }

  if (parts[0] === 'EDIFICE' && parts[1] === 'L' && parts.length === 5) {
    const serverUrl = parts[2].trim().replace(/\/+$/, '');
    const pairingCode = parts[3].trim();
    const badgeCode = parts[4].trim().toUpperCase();
    if (
      !isSafeHttpUrl(serverUrl) ||
      !/^\d{6}$/.test(pairingCode) ||
      !isValidObserverBadgeCode(badgeCode)
    ) {
      return null;
    }
    return { kind: 'pair_and_login', serverUrl, pairingCode, badgeCode };
  }

  return null;
}

export function pickPreferredLanUrl(lanAddresses: string[], fallbackOrigin: string): string {
  const clean = lanAddresses.filter((u) => isSafeHttpUrl(u));
  const preferred =
    clean.find((u) => /^https?:\/\/(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(u)) ||
    clean.find((u) => !u.includes('169.254.')) ||
    clean[0];
  return preferred || fallbackOrigin;
}

export const OBSERVER_NOTE_INTERVAL_MS = 2 * 60 * 60 * 1000;

export function formatTwoHourPeriodLabel(dateInput: Date | string = new Date()): string {
  const d = typeof dateInput === 'string' ? new Date(dateInput) : dateInput;
  const startHour = Math.floor(d.getHours() / 2) * 2;
  const endHour = (startHour + 2) % 24;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(startHour)}:00 - ${pad(endHour)}:00`;
}

export function getTwoHourWindowBounds(dateInput: Date | string = new Date()): {
  periodLabel: string;
  dateYYYYMMDD: string;
  startIso: string;
  endIso: string;
} {
  const d = typeof dateInput === 'string' ? new Date(dateInput) : new Date(dateInput.getTime());
  const startHour = Math.floor(d.getHours() / 2) * 2;
  const start = new Date(d.getFullYear(), d.getMonth(), d.getDate(), startHour, 0, 0, 0);
  const end = new Date(start.getTime() + OBSERVER_NOTE_INTERVAL_MS);
  const pad = (n: number) => String(n).padStart(2, '0');
  const dateYYYYMMDD = `${start.getFullYear()}-${pad(start.getMonth() + 1)}-${pad(start.getDate())}`;
  return {
    periodLabel: formatTwoHourPeriodLabel(start),
    dateYYYYMMDD,
    startIso: start.toISOString(),
    endIso: end.toISOString(),
  };
}

export function checkObserverNoteCooldown(
  lastNoteCreatedAt: string | null,
  role: 'director' | 'observer',
  now: Date = new Date()
): { canCreate: boolean; remainingMs: number; nextAvailableAt: string | null } {
  if (role === 'director' || !lastNoteCreatedAt) {
    return { canCreate: true, remainingMs: 0, nextAvailableAt: null };
  }
  const lastMs = new Date(lastNoteCreatedAt).getTime();
  if (!Number.isFinite(lastMs)) {
    return { canCreate: true, remainingMs: 0, nextAvailableAt: null };
  }
  const elapsed = now.getTime() - lastMs;
  if (elapsed >= OBSERVER_NOTE_INTERVAL_MS) {
    return { canCreate: true, remainingMs: 0, nextAvailableAt: null };
  }
  const remainingMs = OBSERVER_NOTE_INTERVAL_MS - elapsed;
  return {
    canCreate: false,
    remainingMs,
    nextAvailableAt: new Date(lastMs + OBSERVER_NOTE_INTERVAL_MS).toISOString(),
  };
}
