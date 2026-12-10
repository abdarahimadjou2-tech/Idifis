import React from 'react';
import {
  ArrowRight,
  BarChart3,
  CalendarCheck2,
  ClipboardList,
  CreditCard,
  GraduationCap,
  LayoutDashboard,
  LogOut,
  MessageSquare,
  Printer,
  QrCode,
  ShieldCheck,
  UserPlus,
  Users,
  WifiOff,
} from 'lucide-react';
import { UserPublic } from '../shared/types';
import { PWAInstallButton } from './PWAInstallButton';
import { SchoolLogo } from './SchoolLogo';

export type PageKey =
  | 'dashboard'
  | 'register'
  | 'students'
  | 'student_profile'
  | 'scanner'
  | 'today_attendance'
  | 'notes'
  | 'credits'
  | 'teachers'
  | 'teacher_profile'
  | 'daily_revenue'
  | 'print_cards'
  | 'admin_finance';

interface AppLayoutProps {
  user: UserPublic;
  activePage: PageKey;
  onNavigate: (page: PageKey) => void;
  canGoBack?: boolean;
  onGoBack?: () => void;
  onLogout: () => void;
  pendingMessagesCount: number;
  offlineQueueCount: number;
  isOffline: boolean;
  children: React.ReactNode;
}

export function TopCreditStrip() {
  return (
    <div className="w-full bg-[#1d4ed8] text-white text-xs font-medium py-1.5 px-4 text-center no-print">
      من تطوير فريق عجو عبد الرحيم
    </div>
  );
}

export function AppLayout({
  user,
  activePage,
  onNavigate,
  canGoBack,
  onGoBack,
  onLogout,
  pendingMessagesCount,
  offlineQueueCount,
  isOffline,
  children,
}: AppLayoutProps) {
  const isDirector = user.role === 'director';

  const navItems: Array<{
    key: PageKey;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    directorOnly?: boolean;
  }> = [
    { key: 'dashboard', label: 'لوحة التحكم', icon: LayoutDashboard },
    { key: 'register', label: 'تسجيل تلميذ', icon: UserPlus },
    { key: 'students', label: 'التلاميذ', icon: Users },
    { key: 'scanner', label: 'ماسح الحضور', icon: QrCode },
    { key: 'today_attendance', label: 'حضور اليوم', icon: CalendarCheck2 },
    { key: 'notes', label: 'ملاحظات المراقبين', icon: ClipboardList },
    { key: 'credits', label: 'الكريدي', icon: CreditCard },
    { key: 'teachers', label: 'الأساتذة', icon: GraduationCap },
    { key: 'daily_revenue', label: 'مداخيل وأرباح اليوم', icon: BarChart3 },
    { key: 'print_cards', label: 'طباعة البطاقات', icon: Printer },
    { key: 'admin_finance', label: 'الإدارة والمالية', icon: ShieldCheck, directorOnly: true },
  ];

  const isNavActive = (key: PageKey) => {
    if (key === 'students' && activePage === 'student_profile') return true;
    if (key === 'teachers' && activePage === 'teacher_profile') return true;
    return activePage === key;
  };

  return (
    <div className="print-layout-root min-h-screen flex flex-col bg-[#f4f7fc] text-[#0f172a]">
      <TopCreditStrip />

      {(isOffline || offlineQueueCount > 0) && (
        <div className="bg-amber-400 text-amber-950 px-4 py-2 text-sm font-semibold flex items-center justify-center gap-2 no-print">
          <WifiOff className="w-4 h-4 shrink-0" />
          <span>
            بدون اتصال — العمليات محفوظة وستُرسل تلقائيا
            {offlineQueueCount > 0 ? ` (${offlineQueueCount})` : ''}
          </span>
        </div>
      )}

      <header className="bg-white border-b border-blue-100 px-6 py-3 flex items-center justify-between gap-4 no-print">
        <div className="flex items-center gap-3 shrink-0">
          {canGoBack && onGoBack && (
            <button
              type="button"
              onClick={onGoBack}
              title="رجوع للخلف"
              className="px-3 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 text-xs font-bold inline-flex items-center gap-1.5 shrink-0"
            >
              <ArrowRight className="w-4 h-4" />
              <span>رجوع</span>
            </button>
          )}
          <SchoolLogo size="md" />
          <div>
            <div className="font-display text-lg font-bold text-slate-900 leading-tight whitespace-nowrap">
              مدرسة إيديفيس الأخضرية
            </div>
            <div className="text-[11px] font-semibold tracking-wider text-blue-700 whitespace-nowrap">
              ECOLE EDIFICE LAKHDARIA
            </div>
          </div>
        </div>

        <div className="flex items-center gap-4 shrink-0">
          <PWAInstallButton />
          {pendingMessagesCount > 0 && (
            <button
              type="button"
              onClick={() => onNavigate('dashboard')}
              className="flex items-center gap-1.5 text-sm font-semibold text-orange-600 hover:text-orange-700 transition-colors whitespace-nowrap shrink-0 tabular-nums"
            >
              <MessageSquare className="w-4 h-4" />
              <span>رسائل جاهزة: {pendingMessagesCount}</span>
            </button>
          )}

          <div className="text-sm font-semibold text-slate-700 whitespace-nowrap shrink-0">
            <span>{user.name}</span>
            <span className="mx-1.5 text-slate-400" aria-hidden="true">
              ·
            </span>
            <span className="text-blue-700">{isDirector ? 'مدير' : 'مراقب'}</span>
          </div>

          <button
            type="button"
            onClick={onLogout}
            aria-label="خروج"
            title="خروج"
            className="p-2 rounded-lg text-slate-600 hover:text-red-700 hover:bg-red-50 transition-colors shrink-0"
          >
            <LogOut className="w-5 h-5" />
          </button>
        </div>
      </header>

      <div className="print-layout-body flex-1 flex min-h-0">
        <aside className="w-64 shrink-0 bg-[#edf3fd] border-l border-blue-100 p-3 flex flex-col gap-1 no-print">
          <nav className="flex flex-col gap-1" aria-label="القائمة الرئيسية">
            {navItems
              .filter((item) => !item.directorOnly || isDirector)
              .map((item) => {
                const Icon = item.icon;
                const active = isNavActive(item.key);
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => onNavigate(item.key)}
                    className={`w-full flex items-center gap-3 px-4 py-2.5 rounded-xl text-sm font-semibold transition-colors whitespace-nowrap text-right ${
                      active
                        ? 'bg-[#1d4ed8] text-white shadow-sm'
                        : 'text-slate-700 hover:bg-blue-100/70 hover:text-blue-900'
                    }`}
                  >
                    <Icon className={`w-5 h-5 shrink-0 ${active ? 'text-white' : 'text-blue-700'}`} />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
          </nav>
        </aside>

        <main className="print-layout-main flex-1 min-w-0 p-6 md:p-8 overflow-y-auto">
          <div className="max-w-7xl mx-auto">{children}</div>
        </main>
      </div>
    </div>
  );
}
