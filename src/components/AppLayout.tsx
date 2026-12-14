import React, { useState } from 'react';
import {
  ArrowRight,
  BadgeCheck,
  BarChart3,
  CalendarCheck2,
  ClipboardList,
  CreditCard,
  GraduationCap,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquare,
  Printer,
  QrCode,
  ShieldCheck,
  UserPlus,
  Users,
  WifiOff,
  X,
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
  | 'staff_attendance'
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
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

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
    { key: 'staff_attendance', label: 'حضور الموظفين', icon: BadgeCheck },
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

  const handleSelectNav = (key: PageKey) => {
    setMobileNavOpen(false);
    onNavigate(key);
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

      <header className="bg-white border-b border-blue-100 px-3 sm:px-6 py-3 flex items-center justify-between gap-2 sm:gap-4 no-print">
        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          <button
            type="button"
            onClick={() => setMobileNavOpen((prev) => !prev)}
            aria-label={mobileNavOpen ? 'إغلاق القائمة' : 'فتح القائمة'}
            aria-expanded={mobileNavOpen}
            className="lg:hidden p-2 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 shrink-0"
          >
            {mobileNavOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
          {canGoBack && onGoBack && (
            <button
              type="button"
              onClick={onGoBack}
              title="رجوع للخلف"
              className="px-2.5 sm:px-3 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 text-xs font-bold inline-flex items-center gap-1.5 shrink-0"
            >
              <ArrowRight className="w-4 h-4" />
              <span className="hidden sm:inline">رجوع</span>
            </button>
          )}
          <SchoolLogo size="md" />
          <div className="min-w-0">
            <div className="font-display text-sm sm:text-lg font-bold text-slate-900 leading-tight truncate">
              EDIFICE ELITE
            </div>
            <div className="text-[10px] sm:text-[11px] font-semibold tracking-wider text-blue-700 truncate">
              مدرسة إيديفيس إيليت
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 sm:gap-4 shrink-0">
          <PWAInstallButton />
          {pendingMessagesCount > 0 && (
            <button
              type="button"
              onClick={() => onNavigate('dashboard')}
              className="hidden sm:flex items-center gap-1.5 text-sm font-semibold text-orange-600 hover:text-orange-700 transition-colors whitespace-nowrap shrink-0 tabular-nums"
            >
              <MessageSquare className="w-4 h-4" />
              <span>رسائل جاهزة: {pendingMessagesCount}</span>
            </button>
          )}

          <div className="hidden sm:block text-sm font-semibold text-slate-700 whitespace-nowrap shrink-0">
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

      <div className="print-layout-body flex-1 flex min-h-0 relative">
        {mobileNavOpen && (
          <div
            className="fixed inset-0 bg-slate-900/40 z-30 lg:hidden no-print"
            onClick={() => setMobileNavOpen(false)}
            aria-hidden="true"
          />
        )}

        <aside
          className={`${
            mobileNavOpen ? 'translate-x-0' : 'translate-x-full lg:translate-x-0'
          } fixed lg:static top-0 right-0 bottom-0 z-40 w-64 shrink-0 bg-[#edf3fd] border-l border-blue-100 p-3 flex flex-col gap-1 transition-transform duration-200 ease-out overflow-y-auto no-print`}
        >
          <div className="flex items-center justify-between px-2 pb-2 mb-1 border-b border-blue-200/70 lg:hidden">
            <div className="text-xs font-bold text-slate-700 truncate">
              {user.name} · <span className="text-blue-700">{isDirector ? 'مدير' : 'مراقب'}</span>
            </div>
            <button
              type="button"
              onClick={() => setMobileNavOpen(false)}
              aria-label="إغلاق القائمة الجانبية"
              className="p-1.5 rounded-lg text-slate-600 hover:bg-blue-100"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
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
                    onClick={() => handleSelectNav(item.key)}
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

        <main className="print-layout-main flex-1 min-w-0 p-4 sm:p-6 md:p-8 overflow-y-auto">
          <div className="max-w-7xl mx-auto">{children}</div>
        </main>
      </div>
    </div>
  );
}
