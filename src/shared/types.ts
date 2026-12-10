export const LEVELS = ['1AM', '2AM', '3AM', '4AM', '1AS', '2AS', '3AS'] as const;
export type Level = (typeof LEVELS)[number];

export type UserRole = 'director' | 'observer';

export type MessageStatus = 'pending' | 'simulated' | 'opened' | 'sent' | 'failed';

export type PaymentType = 'registration' | 'credit_settlement' | 'renewal';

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
  studentId: number;
  subscriptionId: number;
  subjectId: number;
  teacherId: number;
  attendedAt: string;
  sessionValue: number;
  teacherPercentage: number;
  teacherPayoutId: number | null;
  studentName?: string;
  subjectName?: string;
  teacherName?: string;
}

export interface PaymentRecord {
  id: number;
  subscriptionId: number;
  studentId: number;
  amount: number;
  paidAt: string;
  type: PaymentType;
  studentName?: string;
  subjectName?: string;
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

export const ARABIC_DAYS = [
  'الأحد',
  'الإثنين',
  'الثلاثاء',
  'الأربعاء',
  'الخميس',
  'الجمعة',
  'السبت',
] as const;
