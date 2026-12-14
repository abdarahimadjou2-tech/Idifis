export const LEVELS = ['1AM', '2AM', '3AM', '4AM', '1AS', '2AS', '3AS'] as const;
export type Level = (typeof LEVELS)[number];

export type UserRole = 'director' | 'observer';

export type MessageStatus = 'pending' | 'simulated' | 'opened' | 'sent' | 'failed';

export type PaymentType =
  | 'registration'
  | 'credit_settlement'
  | 'renewal'
  | 'session_dropin'
  | 'refund';

export type SubscriptionStatus = 'active' | 'cancelled';

export interface UserPublic {
  id: number;
  name: string;
  role: UserRole;
  createdAt: string;
}

export interface UserWithBadge extends UserPublic {
  badgeCode: string | null;
}

export interface Teacher {
  id: number;
  name: string;
  percentage: number;
  createdAt: string;
}

export interface Subject {
  id: number;
  name: string;
  level: Level;
  teacherId: number;
  teacherName?: string;
  teacherPercentage?: number;
  createdAt: string;
}

export interface PackageItem {
  id: number;
  subjectId: number;
  name: string;
  sessionsCount: number;
  price: number;
  barcode: string;
  createdAt: string;
}

export interface GroupItem {
  id: number;
  subjectId: number;
  name: string;
  dayOfWeek: number; // 0 = Sunday .. 6 = Saturday
  timeHHMM: string;  // "14:30"
  createdAt: string;
}

export interface Student {
  id: number;
  fullName: string;
  parentPhone: string;
  level: Level;
  cards: string[];
  createdAt: string;
}

export interface Subscription {
  id: number;
  studentId: number;
  subjectId: number;
  packageId: number;
  groupId: number | null;
  barcode: string;
  totalSessions: number;
  remainingSessions: number;
  price: number;
  paidAmount: number;
  status?: SubscriptionStatus;
  cancelledAt?: string | null;
  refundedAmount?: number;
  createdAt: string;
  subjectName?: string;
  subjectLevel?: Level;
  packageName?: string;
  groupName?: string | null;
  teacherId?: number;
  teacherName?: string;
}

export interface AttendanceRecord {
  id: number;
  studentId: number | null;
  subscriptionId: number | null;
  subjectId: number;
  teacherId: number;
  packageId?: number | null;
  walkInStudentName?: string | null;
  paymentId?: number | null;
  attendedAt: string;
  sessionValue: number;
  teacherPercentage: number;
  teacherPayoutId: number | null;
  studentName?: string;
  subjectName?: string;
  teacherName?: string;
  packageName?: string | null;
  isDropIn?: boolean;
}

export interface PaymentRecord {
  id: number;
  subscriptionId: number | null;
  studentId: number | null;
  packageId?: number | null;
  walkInStudentName?: string | null;
  amount: number;
  paidAt: string;
  type: PaymentType;
  studentName?: string;
  subjectName?: string;
  packageName?: string | null;
}

export interface TeacherPayout {
  id: number;
  teacherId: number;
  amount: number;
  sessionsCount: number;
  month: string; // YYYY-MM
  createdAt: string;
  teacherName?: string;
}

export interface MessageQueueItem {
  id: number;
  attendanceId: number | null;
  studentId: number;
  studentName: string;
  parentPhone: string;
  body: string;
  status: MessageStatus;
  createdAt: string;
}

export interface PairedDevice {
  id: string;
  name: string;
  ip: string;
  connectedAt: string;
  lastSeenAt: string;
  online: boolean;
}

export interface OfflineQueuedScan {
  clientMutationId: string;
  barcode?: string;
  studentId?: number;
  subscriptionId?: number;
  queuedAt: string;
}

export interface StaffMember {
  id: number;
  fullName: string;
  roleTitle: string;
  phone: string;
  badgeCode: string;
  active: boolean;
  createdAt: string;
  currentlyCheckedIn?: boolean;
  openCheckInAt?: string | null;
  lastEventAt?: string | null;
  todayWorkedMinutes?: number;
}

export interface StaffAttendanceRecord {
  id: number;
  staffId: number;
  staffName: string;
  roleTitle: string;
  badgeCode: string;
  workDate: string;
  checkInAt: string;
  checkOutAt: string | null;
  durationMinutes: number | null;
  recordedBy: string;
  note: string;
}

export interface StaffMonthlySummaryRow {
  staffId: number;
  fullName: string;
  roleTitle: string;
  active: boolean;
  daysWorked: number;
  shiftsCount: number;
  completedShiftsCount: number;
  openShiftsCount: number;
  totalMinutes: number;
}

export type StaffScanOutcome =
  | {
      status: 'staff_checkin';
      staff: StaffMember;
      attendance: StaffAttendanceRecord;
    }
  | {
      status: 'staff_checkout';
      staff: StaffMember;
      attendance: StaffAttendanceRecord;
    }
  | {
      status: 'staff_inactive';
      staff: StaffMember;
    }
  | {
      status: 'unknown_staff_card';
    };

export type ScanOutcome =
  | {
      status: 'success';
      student: Student;
      subscription: Subscription;
      attendance: AttendanceRecord;
      creditRemaining: number;
      message: MessageQueueItem;
    }
  | {
      status: 'package_session_prompt';
      pkg: PackageItem;
      subject: Subject;
      defaultSessionPrice: number;
    }
  | {
      status: 'package_session_success';
      pkg: PackageItem;
      subject: Subject;
      studentName: string;
      studentId: number | null;
      amount: number;
      attendance: AttendanceRecord;
      payment: PaymentRecord;
    }
  | {
      status: 'staff_checkin';
      staff: StaffMember;
      attendance: StaffAttendanceRecord;
    }
  | {
      status: 'staff_checkout';
      staff: StaffMember;
      attendance: StaffAttendanceRecord;
    }
  | {
      status: 'staff_inactive';
      staff: StaffMember;
    }
  | {
      status: 'choose_subject';
      student: Student;
      options: Subscription[];
    }
  | {
      status: 'depleted';
      student: Student;
      subscriptions: Subscription[];
    }
  | {
      status: 'not_enrolled';
      student?: Student;
    }
  | {
      status: 'unknown_card';
    };

export type ObserverNoteCategory = 'general' | 'student' | 'group';

export interface ObserverNote {
  id: number;
  authorId: number;
  authorName: string;
  authorRole: UserRole;
  category: ObserverNoteCategory;
  studentId: number | null;
  studentName?: string | null;
  groupId: number | null;
  groupName?: string | null;
  periodLabel: string;
  content: string;
  createdAt: string;
  updatedAt: string;
}

export interface ObserverNoteQuotaStatus {
  canCreateNow: boolean;
  cooldownMinutesRemaining: number;
  nextAvailableAt: string | null;
  currentPeriodLabel: string;
  latestOwnNote: ObserverNote | null;
}

export interface TwoHourPaymentSlot {
  periodLabel: string;
  startIso: string;
  endIso: string;
  totalAmount: number;
  positiveAmount: number;
  refundAmount: number;
  paymentsCount: number;
  isCurrent: boolean;
}

export interface TwoHourPaymentsSummary {
  date: string;
  periodLabel: string;
  windowStartIso: string;
  windowEndIso: string;
  totalAmount: number;
  paymentsCount: number;
  byType: {
    registration: number;
    credit_settlement: number;
    renewal: number;
    session_dropin: number;
    refund: number;
  };
  payments: PaymentRecord[];
  todaySlots: TwoHourPaymentSlot[];
}

export const ARABIC_DAYS = [
  'الأحد',
  'الإثنين',
  'الثلاثاء',
  'الأربعاء',
  'الخميس',
  'الجمعة',
  'السبت',
] as const;
