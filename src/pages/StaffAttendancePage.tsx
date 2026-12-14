import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BadgeCheck,
  CheckCircle2,
  Clock,
  Download,
  LogIn,
  LogOut,
  Pencil,
  Plus,
  Printer,
  QrCode,
  RefreshCw,
  Search,
  Trash2,
  Undo2,
  UserCheck,
  UserMinus,
  X,
  XCircle,
} from 'lucide-react';
import {
  apiRequest,
  enqueueOfflineMutation,
  isNetworkError,
  LOGO_PATH,
  triggerPrintPage,
} from '../lib/api';
import { loadTransparentLogoDataUrl } from '../lib/transparentLogo';
import {
  formatDurationArabic,
  STAFF_ROLE_SUGGESTIONS,
} from '../shared/rules';
import {
  StaffAttendanceRecord,
  StaffMember,
  StaffMonthlySummaryRow,
  StaffScanOutcome,
  UserPublic,
} from '../shared/types';
import {
  buildStaffBadgesPrintableHtml,
  StaffBadgePrintableCard,
} from '../components/StaffBadgeCard';

interface StaffOverviewResponse {
  date: string;
  month: string;
  staff: StaffMember[];
  records: StaffAttendanceRecord[];
  stats: {
    totalStaff: number;
    activeStaff: number;
    checkedInNow: number;
    checkedInTodayCount: number;
    completedTodayCount: number;
    totalWorkedMinutesToday: number;
  };
  monthlySummary: StaffMonthlySummaryRow[];
}

interface StaffAttendancePageProps {
  user: UserPublic;
  refreshTick: number;
  isOffline: boolean;
  onOfflineQueueChange: () => void;
  onOpenPrintStaffCards: () => void;
  notify: (type: 'success' | 'error', msg: string) => void;
}

type SubTab = 'daily' | 'monthly' | 'roster';

function formatClockHHMM(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return '—';
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function StaffAttendancePage({
  user,
  refreshTick,
  isOffline,
  onOfflineQueueChange,
  onOpenPrintStaffCards,
  notify,
}: StaffAttendancePageProps) {
  const isDirector = user.role === 'director';
  const [subTab, setSubTab] = useState<SubTab>('daily');
  const [selectedDate, setSelectedDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [selectedMonth, setSelectedMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [data, setData] = useState<StaffOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);

  // Barcode scan state
  const [barcodeInput, setBarcodeInput] = useState('');
  const [scanning, setScanning] = useState(false);
  const [scanOutcome, setScanOutcome] = useState<StaffScanOutcome | null>(null);
  const [undoBusy, setUndoBusy] = useState(false);

  // Table search
  const [logQuery, setLogQuery] = useState('');
  const [rosterQuery, setRosterQuery] = useState('');

  // Create / Edit Staff modal or inline form (Director)
  const [newName, setNewName] = useState('');
  const [newRole, setNewRole] = useState('أستاذ');
  const [newPhone, setNewPhone] = useState('');
  const [creating, setCreating] = useState(false);

  const [editingStaff, setEditingStaff] = useState<StaffMember | null>(null);
  const [editName, setEditName] = useState('');
  const [editRole, setEditRole] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [confirmUndoId, setConfirmUndoId] = useState<number | null>(null);

  // Single Staff Card Preview modal
  const [badgePreviewStaff, setBadgePreviewStaff] = useState<StaffMember | null>(null);
  const [transparentLogoUrl, setTransparentLogoUrl] = useState<string>(LOGO_PATH);
  const previewCardWrapRef = useRef<HTMLDivElement | null>(null);

  const scanInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    loadTransparentLogoDataUrl(LOGO_PATH)
      .then((url) => setTransparentLogoUrl(url))
      .catch(() => {});
  }, []);

  const loadOverview = useCallback(async () => {
    try {
      const res = await apiRequest<StaffOverviewResponse>(
        `/api/staff/attendance?date=${encodeURIComponent(selectedDate)}&month=${encodeURIComponent(selectedMonth)}`
      );
      setData(res);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر تحميل بيانات حضور الموظفين');
    } finally {
      setLoading(false);
    }
  }, [selectedDate, selectedMonth, notify]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview, refreshTick]);

  useEffect(() => {
    if (subTab === 'daily' && !editingStaff && !badgePreviewStaff) {
      scanInputRef.current?.focus();
    }
  }, [subTab, editingStaff, badgePreviewStaff]);

  const executeStaffScan = async (payload: { barcode?: string; staffId?: number; label?: string }) => {
    const mutationId = crypto.randomUUID();
    const body = {
      barcode: payload.barcode?.trim() || undefined,
      staffId: payload.staffId,
      clientMutationId: mutationId,
    };

    if (isOffline || !navigator.onLine) {
      enqueueOfflineMutation({
        id: mutationId,
        path: '/api/staff/scan',
        method: 'POST',
        body,
        label: payload.label || 'حضور/انصراف موظف',
        queuedAt: new Date().toISOString(),
      });
      onOfflineQueueChange();
      setBarcodeInput('');
      notify('success', 'بدون اتصال — حُفظت حركة الموظف محلياً وستُرسل تلقائياً');
      scanInputRef.current?.focus();
      return;
    }

    setScanning(true);
    try {
      const res = await apiRequest<StaffScanOutcome>('/api/staff/scan', {
        method: 'POST',
        body: JSON.stringify(body),
      });
      setScanOutcome(res);
      setBarcodeInput('');
      if (res.status === 'staff_checkin') {
        notify('success', `تم تسجيل دخول ${res.staff.fullName}`);
        await loadOverview();
      } else if (res.status === 'staff_checkout') {
        notify('success', `تم تسجيل انصراف ${res.staff.fullName}`);
        await loadOverview();
      } else if (res.status === 'staff_inactive') {
        notify('error', `بطاقة الموظف ${res.staff.fullName} موقوفة حالياً`);
      } else {
        notify('error', 'بطاقة موظف غير مسجلة في النظام');
      }
    } catch (err) {
      if (isNetworkError(err)) {
        enqueueOfflineMutation({
          id: mutationId,
          path: '/api/staff/scan',
          method: 'POST',
          body,
          label: payload.label || 'حضور/انصراف موظف',
          queuedAt: new Date().toISOString(),
        });
        onOfflineQueueChange();
        setBarcodeInput('');
        notify('success', 'انقطع الاتصال — حُفظت الحركة محلياً');
      } else {
        notify('error', err instanceof Error ? err.message : 'تعذر تسجيل حركة الموظف');
      }
    } finally {
      setScanning(false);
      scanInputRef.current?.focus();
    }
  };

  const handleScanSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const code = barcodeInput.trim();
    if (!code) return;
    executeStaffScan({ barcode: code, label: `بطاقة موظف (${code})` });
  };

  const handleUndoRecord = async (attendanceId: number, mode: 'auto' | 'delete' = 'auto') => {
    setUndoBusy(true);
    try {
      const res = await apiRequest<{ deleted: boolean; reopenedCheckIn: boolean }>(
        `/api/staff/attendance/${attendanceId}/undo`,
        {
          method: 'POST',
          body: JSON.stringify({ mode }),
        }
      );
      setConfirmUndoId(null);
      if (scanOutcome && 'attendance' in scanOutcome && scanOutcome.attendance.id === attendanceId) {
        setScanOutcome(null);
      }
      notify(
        'success',
        res.reopenedCheckIn
          ? 'تم التراجع عن تسجيل الانصراف وإبقاء الموظف متواجداً'
          : 'تم حذف حركة الحضور بنجاح'
      );
      await loadOverview();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر التراجع عن الحركة');
    } finally {
      setUndoBusy(false);
    }
  };

  const handleCreateStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim() || !newRole.trim()) {
      notify('error', 'أدخل اسم الموظف والوظيفة');
      return;
    }
    setCreating(true);
    try {
      const created = await apiRequest<StaffMember>('/api/staff', {
        method: 'POST',
        body: JSON.stringify({
          fullName: newName.trim(),
          roleTitle: newRole.trim(),
          phone: newPhone.trim(),
        }),
      });
      setNewName('');
      setNewPhone('');
      notify('success', `تمت إضافة الموظف «${created.fullName}» وإنشاء بطاقته بنجاح`);
      await loadOverview();
      setBadgePreviewStaff(created);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر إضافة الموظف');
    } finally {
      setCreating(false);
    }
  };

  const openEditModal = (st: StaffMember) => {
    setEditingStaff(st);
    setEditName(st.fullName);
    setEditRole(st.roleTitle);
    setEditPhone(st.phone);
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingStaff) return;
    setSavingEdit(true);
    try {
      await apiRequest(`/api/staff/${editingStaff.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          fullName: editName.trim(),
          roleTitle: editRole.trim(),
          phone: editPhone.trim(),
        }),
      });
      setEditingStaff(null);
      notify('success', 'تم تحديث بيانات الموظف بنجاح');
      await loadOverview();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر تعديل بيانات الموظف');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleToggleActive = async (st: StaffMember) => {
    try {
      await apiRequest(`/api/staff/${st.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ active: !st.active }),
      });
      notify('success', st.active ? `تم إيقاف بطاقة ${st.fullName}` : `تم تفعيل بطاقة ${st.fullName}`);
      await loadOverview();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر تحديث الحالة');
    }
  };

  const handleRotateBadge = async (st: StaffMember) => {
    try {
      const res = await apiRequest<{ badgeCode: string }>(`/api/staff/${st.id}/rotate-badge`, {
        method: 'POST',
      });
      notify('success', `تم تجديد باركود ${st.fullName} وإبطال البطاقة القديمة`);
      await loadOverview();
      setBadgePreviewStaff({ ...st, badgeCode: res.badgeCode });
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر تجديد البطاقة');
    }
  };

  const handleDeleteStaff = async (id: number) => {
    try {
      await apiRequest(`/api/staff/${id}`, { method: 'DELETE' });
      setConfirmDeleteId(null);
      notify('success', 'تم حذف الموظف وسجلاته');
      await loadOverview();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر حذف الموظف');
    }
  };

  const handleDownloadSingleBadgeHtml = (st: StaffMember) => {
    const svgMap = new Map<number, string>();
    const svgEl = previewCardWrapRef.current?.querySelector('svg');
    if (svgEl) {
      svgMap.set(st.id, svgEl.outerHTML);
    }
    const htmlDoc = buildStaffBadgesPrintableHtml({
      staffList: [st],
      svgByStaffId: svgMap,
      logoSrc: transparentLogoUrl || LOGO_PATH,
    });
    const blob = new Blob([htmlDoc], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `edifice-staff-badge-${st.id}.html`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    notify('success', 'تم تنزيل بطاقة الموظف جاهزة للطباعة');
  };

  const activeStaff = useMemo(
    () => (data?.staff ?? []).filter((s) => s.active),
    [data]
  );

  const filteredRecords = useMemo(() => {
    const list = data?.records ?? [];
    const q = logQuery.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (r) =>
        r.staffName.toLowerCase().includes(q) ||
        r.roleTitle.toLowerCase().includes(q) ||
        r.badgeCode.includes(q)
    );
  }, [data, logQuery]);

  const filteredRoster = useMemo(() => {
    const list = data?.staff ?? [];
    const q = rosterQuery.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (s) =>
        s.fullName.toLowerCase().includes(q) ||
        s.roleTitle.toLowerCase().includes(q) ||
        s.badgeCode.includes(q) ||
        s.phone.includes(q)
    );
  }, [data, rosterQuery]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4 no-print">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 flex items-center gap-2.5">
            <BadgeCheck className="w-7 h-7 text-teal-700" />
            <span>حضور وانصراف الموظفين</span>
          </h1>
          <p className="text-sm text-slate-500 mt-0.5">
            مسح بطاقة الموظف لتسجيل الدخول والخروج تلقائياً وحساب ساعات العمل اليومية والشهرية
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={onOpenPrintStaffCards}
            className="px-4 py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold flex items-center gap-2 transition-colors whitespace-nowrap"
          >
            <Printer className="w-4 h-4" />
            <span>طباعة بطاقات الموظفين</span>
          </button>
        </div>
      </div>

      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 no-print">
        <div className="bg-white rounded-2xl border border-blue-100 p-5 shadow-[0_2px_12px_-4px_rgba(29,78,216,0.08)]">
          <div className="text-xs font-semibold text-slate-500">متواجدون الآن في العمل</div>
          <div className="text-2xl font-bold text-emerald-700 mt-1.5 tabular-nums">
            {data ? data.stats.checkedInNow : '—'}
          </div>
          <div className="text-[11px] text-slate-500 mt-1 tabular-nums">
            من أصل {data ? data.stats.activeStaff : '—'} موظف نشط
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-blue-100 p-5 shadow-[0_2px_12px_-4px_rgba(29,78,216,0.08)]">
          <div className="text-xs font-semibold text-slate-500">موظفون سجلوا حضورهم</div>
          <div className="text-2xl font-bold text-blue-700 mt-1.5 tabular-nums">
            {data ? data.stats.checkedInTodayCount : '—'}
          </div>
          <div className="text-[11px] text-slate-500 mt-1 tabular-nums">
            التاريخ: {selectedDate}
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-blue-100 p-5 shadow-[0_2px_12px_-4px_rgba(29,78,216,0.08)]">
          <div className="text-xs font-semibold text-slate-500">مناوبات مكتملة بالانصراف</div>
          <div className="text-2xl font-bold text-slate-900 mt-1.5 tabular-nums">
            {data ? data.stats.completedTodayCount : '—'}
          </div>
          <div className="text-[11px] text-slate-500 mt-1 tabular-nums">
            إجمالي الحركات: {data ? data.records.length : '—'}
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-blue-100 p-5 shadow-[0_2px_12px_-4px_rgba(29,78,216,0.08)]">
          <div className="text-xs font-semibold text-slate-500">مجموع ساعات عمل اليوم</div>
          <div className="text-2xl font-bold text-teal-700 mt-1.5 tabular-nums">
            {data ? formatDurationArabic(data.stats.totalWorkedMinutesToday) : '—'}
          </div>
        </div>
      </div>

      {/* Sub-Tabs */}
      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex flex-wrap bg-white p-1.5 rounded-2xl border border-blue-100 shadow-sm gap-1">
          <button
            type="button"
            onClick={() => setSubTab('daily')}
            className={`px-4 py-2 rounded-xl text-sm font-bold flex items-center gap-2 transition-colors ${
              subTab === 'daily'
                ? 'bg-[#1d4ed8] text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-900 hover:bg-blue-50'
            }`}
          >
            <QrCode className="w-4 h-4" />
            <span>المسح والسجل اليومي</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('monthly')}
            className={`px-4 py-2 rounded-xl text-sm font-bold flex items-center gap-2 transition-colors ${
              subTab === 'monthly'
                ? 'bg-[#1d4ed8] text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-900 hover:bg-blue-50'
            }`}
          >
            <Clock className="w-4 h-4" />
            <span>تقرير ساعات الشهر</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('roster')}
            className={`px-4 py-2 rounded-xl text-sm font-bold flex items-center gap-2 transition-colors ${
              subTab === 'roster'
                ? 'bg-[#1d4ed8] text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-900 hover:bg-blue-50'
            }`}
          >
            <UserCheck className="w-4 h-4" />
            <span>الموظفون والبطاقات ({data?.staff.length ?? 0})</span>
          </button>
        </div>

        {subTab === 'daily' && (
          <div className="flex items-center gap-2">
            <label htmlFor="staff-att-date" className="text-xs font-semibold text-slate-600">
              التاريخ:
            </label>
            <input
              id="staff-att-date"
              type="date"
              value={selectedDate}
              onChange={(e) => setSelectedDate(e.target.value)}
              className="px-3.5 py-2 rounded-xl bg-white border border-blue-200 text-sm tabular-nums"
            />
          </div>
        )}

        {subTab === 'monthly' && (
          <div className="flex items-center gap-2">
            <label htmlFor="staff-att-month" className="text-xs font-semibold text-slate-600">
              الشهر:
            </label>
            <input
              id="staff-att-month"
              type="month"
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(e.target.value)}
              className="px-3.5 py-2 rounded-xl bg-white border border-blue-200 text-sm tabular-nums"
            />
          </div>
        )}
      </div>

      {subTab === 'daily' && (
        <div className="space-y-6 no-print">
          {/* Barcode Scanner Card */}
          <section className="bg-white rounded-2xl border border-blue-100 p-6 shadow-[0_2px_12px_-4px_rgba(29,78,216,0.08)] space-y-5">
            <form onSubmit={handleScanSubmit} className="space-y-3">
              <div className="flex items-center justify-between">
                <label htmlFor="staff-scanner-input" className="text-sm font-bold text-slate-800">
                  قارئ بطاقة الموظف (دخول / انصراف)
                </label>
                <span className={`text-xs font-bold ${scanning ? 'text-amber-600' : 'text-teal-700'}`}>
                  {scanning ? 'جارٍ التسجيل…' : 'امسح البطاقة — يتحول تلقائياً بين الدخول والانصراف'}
                </span>
              </div>

              <div className="flex gap-3">
                <div className="relative flex-1">
                  <QrCode className="w-6 h-6 text-teal-700 absolute right-4 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    ref={scanInputRef}
                    id="staff-scanner-input"
                    type="text"
                    value={barcodeInput}
                    onChange={(e) => setBarcodeInput(e.target.value)}
                    placeholder="امسح بطاقة الموظف (203...) هنا ثم اضغط Enter"
                    className="w-full pr-12 pl-4 py-3.5 rounded-xl border-2 border-teal-400 bg-teal-50/35 focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-600 text-lg font-bold text-center tabular-nums"
                  />
                </div>
                <button
                  type="submit"
                  disabled={scanning || !barcodeInput.trim()}
                  className="px-6 py-3.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white font-bold text-sm transition-colors disabled:opacity-50 shrink-0"
                >
                  تسجيل
                </button>
              </div>
            </form>

            {/* Instant Result Feedback */}
            {scanOutcome && (
              <div>
                {scanOutcome.status === 'staff_checkin' && (
                  <div className="rounded-2xl border-2 border-emerald-400 bg-emerald-50 p-5 flex flex-wrap items-center justify-between gap-4">
                    <div className="flex items-center gap-3">
                      <CheckCircle2 className="w-9 h-9 text-emerald-600 shrink-0" />
                      <div>
                        <div className="font-display text-xl font-bold text-emerald-950">
                          تم تسجيل دخول الموظف — {scanOutcome.staff.fullName}
                        </div>
                        <div className="text-sm text-emerald-800 tabular-nums">
                          الوظيفة: {scanOutcome.staff.roleTitle} · وقت الدخول:{' '}
                          <span dir="ltr" className="font-bold">
                            {formatClockHHMM(scanOutcome.attendance.checkInAt)}
                          </span>
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={undoBusy}
                      onClick={() => handleUndoRecord(scanOutcome.attendance.id, 'delete')}
                      className="px-4 py-2 rounded-xl bg-white border border-red-200 hover:bg-red-50 text-red-700 text-xs font-bold flex items-center gap-1.5"
                    >
                      <Undo2 className="w-4 h-4" />
                      <span>تراجع</span>
                    </button>
                  </div>
                )}

                {scanOutcome.status === 'staff_checkout' && (
                  <div className="rounded-2xl border-2 border-blue-400 bg-blue-50 p-5 flex flex-wrap items-center justify-between gap-4">
                    <div className="flex items-center gap-3">
                      <LogOut className="w-9 h-9 text-blue-700 shrink-0" />
                      <div>
                        <div className="font-display text-xl font-bold text-slate-900">
                          تم تسجيل انصراف الموظف — {scanOutcome.staff.fullName}
                        </div>
                        <div className="text-sm text-blue-900 tabular-nums">
                          الدخول:{' '}
                          <span dir="ltr" className="font-bold">
                            {formatClockHHMM(scanOutcome.attendance.checkInAt)}
                          </span>{' '}
                          · الخروج:{' '}
                          <span dir="ltr" className="font-bold">
                            {formatClockHHMM(scanOutcome.attendance.checkOutAt)}
                          </span>{' '}
                          · المدة:{' '}
                          <span className="font-bold text-teal-800">
                            {formatDurationArabic(scanOutcome.attendance.durationMinutes)}
                          </span>
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={undoBusy}
                      onClick={() => handleUndoRecord(scanOutcome.attendance.id, 'auto')}
                      className="px-4 py-2 rounded-xl bg-white border border-red-200 hover:bg-red-50 text-red-700 text-xs font-bold flex items-center gap-1.5"
                    >
                      <Undo2 className="w-4 h-4" />
                      <span>تراجع عن الانصراف</span>
                    </button>
                  </div>
                )}

                {scanOutcome.status === 'staff_inactive' && (
                  <div className="rounded-2xl border-2 border-amber-300 bg-amber-50 p-5 flex items-center gap-3 text-amber-950">
                    <AlertTriangle className="w-8 h-8 text-amber-600 shrink-0" />
                    <div>
                      <div className="font-display text-lg font-bold">
                        بطاقة الموظف موقوفة — {scanOutcome.staff.fullName}
                      </div>
                      <div className="text-xs text-amber-800">
                        فعّل حساب الموظف من تبويب «الموظفون والبطاقات» للسماح بتسجيل الحضور.
                      </div>
                    </div>
                  </div>
                )}

                {scanOutcome.status === 'unknown_staff_card' && (
                  <div className="rounded-2xl border-2 border-red-300 bg-red-50 p-5 flex items-center gap-3 text-red-900">
                    <XCircle className="w-8 h-8 text-red-600 shrink-0" />
                    <div>
                      <div className="font-display text-lg font-bold">بطاقة موظف غير معروفة</div>
                      <div className="text-xs text-red-800">
                        تأكد من مسح بطاقة موظف صالحة (203...) أو تأكد من عدم استبدال البطاقة بأخرى جديدة.
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Quick Manual Check-In / Check-Out Without Card */}
            {activeStaff.length > 0 && (
              <div className="pt-2 border-t border-slate-100 space-y-3">
                <div className="text-xs font-bold text-slate-600">
                  تسجيل سريع بالاسم (عند نسيان البطاقة)
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {activeStaff.map((st) => {
                    const checkedIn = Boolean(st.currentlyCheckedIn);
                    return (
                      <div
                        key={st.id}
                        className={`rounded-xl border px-3.5 py-2.5 flex items-center justify-between gap-3 ${
                          checkedIn
                            ? 'border-emerald-200 bg-emerald-50/50'
                            : 'border-slate-200 bg-slate-50/50'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="font-bold text-sm text-slate-900 truncate">
                            {st.fullName}
                          </div>
                          <div className="text-xs text-slate-500 truncate tabular-nums">
                            {st.roleTitle}
                            {checkedIn && st.openCheckInAt
                              ? ` · دخل ${formatClockHHMM(st.openCheckInAt)}`
                              : st.todayWorkedMinutes
                              ? ` · عمل اليوم ${formatDurationArabic(st.todayWorkedMinutes)}`
                              : ''}
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={scanning}
                          onClick={() =>
                            executeStaffScan({
                              staffId: st.id,
                              label: `${checkedIn ? 'انصراف' : 'حضور'} ${st.fullName}`,
                            })
                          }
                          className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 shrink-0 transition-colors ${
                            checkedIn
                              ? 'bg-blue-700 hover:bg-blue-800 text-white'
                              : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                          }`}
                        >
                          {checkedIn ? (
                            <>
                              <LogOut className="w-3.5 h-3.5" />
                              <span>انصراف</span>
                            </>
                          ) : (
                            <>
                              <LogIn className="w-3.5 h-3.5" />
                              <span>حضور</span>
                            </>
                          )}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </section>

          {/* Daily Attendance Log Table */}
          <section className="bg-white rounded-2xl border border-blue-100 p-5 shadow-[0_2px_12px_-4px_rgba(29,78,216,0.08)] space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="font-display text-lg font-bold text-slate-900">
                سجل حضور وانصراف الموظفين ({filteredRecords.length})
              </h2>
              <div className="relative w-full sm:w-72">
                <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={logQuery}
                  onChange={(e) => setLogQuery(e.target.value)}
                  placeholder="بحث باسم الموظف أو الوظيفة…"
                  className="w-full pr-9 pl-3 py-2 rounded-xl border border-blue-200 text-xs focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
            </div>

            {loading ? (
              <div className="text-sm text-slate-500 py-8 text-center">جارٍ التحميل…</div>
            ) : filteredRecords.length === 0 ? (
              <div className="text-sm text-slate-500 py-8 text-center">
                {data?.staff.length === 0
                  ? 'لا يوجد موظفون مسجلون بعد — أضف الموظفين من تبويب «الموظفون والبطاقات».'
                  : 'لا توجد حركات حضور أو انصراف مسجلة في هذا اليوم.'}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-right border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs text-slate-500 font-semibold">
                      <th className="py-2.5 px-3">الموظف</th>
                      <th className="py-2.5 px-3">الوظيفة</th>
                      <th className="py-2.5 px-3">الدخول</th>
                      <th className="py-2.5 px-3">الانصراف</th>
                      <th className="py-2.5 px-3">المدة</th>
                      <th className="py-2.5 px-3">الحالة</th>
                      <th className="py-2.5 px-3">بواسطة</th>
                      <th className="py-2.5 px-3 text-left">إجراءات</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredRecords.map((rec) => {
                      const isIn = rec.checkOutAt === null;
                      return (
                        <tr key={rec.id} className="hover:bg-blue-50/30">
                          <td className="py-3 px-3 font-bold text-slate-900">{rec.staffName}</td>
                          <td className="py-3 px-3 text-slate-600">{rec.roleTitle}</td>
                          <td className="py-3 px-3 font-semibold text-emerald-700 tabular-nums" dir="ltr">
                            {formatClockHHMM(rec.checkInAt)}
                          </td>
                          <td className="py-3 px-3 font-semibold text-blue-700 tabular-nums" dir="ltr">
                            {rec.checkOutAt ? formatClockHHMM(rec.checkOutAt) : '—'}
                          </td>
                          <td className="py-3 px-3 font-semibold text-slate-800 tabular-nums">
                            {isIn ? 'جارية' : formatDurationArabic(rec.durationMinutes)}
                          </td>
                          <td className="py-3 px-3">
                            <span
                              className={`text-xs font-bold ${
                                isIn ? 'text-emerald-700' : 'text-slate-600'
                              }`}
                            >
                              {isIn ? 'متواجد في العمل' : 'منصرف'}
                            </span>
                          </td>
                          <td className="py-3 px-3 text-xs text-slate-500">
                            {rec.recordedBy || '—'}
                          </td>
                          <td className="py-3 px-3 text-left">
                            {confirmUndoId === rec.id ? (
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  disabled={undoBusy}
                                  onClick={() => handleUndoRecord(rec.id, 'auto')}
                                  className="px-2.5 py-1 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-bold"
                                >
                                  {isIn ? 'حذف الدخول' : 'إلغاء الخروج'}
                                </button>
                                {isDirector && !isIn && (
                                  <button
                                    type="button"
                                    disabled={undoBusy}
                                    onClick={() => handleUndoRecord(rec.id, 'delete')}
                                    className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-900 text-white text-xs font-bold"
                                  >
                                    حذف السطر
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => setConfirmUndoId(null)}
                                  className="px-2 py-1 rounded-lg border border-slate-200 text-slate-600 text-xs font-semibold"
                                >
                                  إلغاء
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmUndoId(rec.id)}
                                className="px-2.5 py-1 rounded-lg border border-red-200 text-red-700 hover:bg-red-50 text-xs font-semibold inline-flex items-center gap-1"
                              >
                                <Undo2 className="w-3.5 h-3.5" />
                                <span>تراجع</span>
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {subTab === 'monthly' && (
        <section className="bg-white rounded-2xl border border-blue-100 p-5 shadow-[0_2px_12px_-4px_rgba(29,78,216,0.08)] space-y-4 no-print">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-lg font-bold text-slate-900">
                ملخص حضور وساعات الموظفين للشهر ({selectedMonth})
              </h2>
              <p className="text-xs text-slate-500">
                يُحتسب مجموع الساعات بناءً على الحركات المكتملة بدخول وخروج
              </p>
            </div>
          </div>

          {!data || data.monthlySummary.length === 0 ? (
            <div className="text-sm text-slate-500 py-8 text-center">لا يوجد موظفون مسجلون.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-right border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-xs text-slate-500 font-semibold">
                    <th className="py-2.5 px-3">الموظف</th>
                    <th className="py-2.5 px-3">الوظيفة</th>
                    <th className="py-2.5 px-3">أيام الحضور</th>
                    <th className="py-2.5 px-3">المناوبات المكتملة</th>
                    <th className="py-2.5 px-3">مناوبات مفتوحة</th>
                    <th className="py-2.5 px-3">إجمالي ساعات العمل</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.monthlySummary.map((row) => (
                    <tr key={row.staffId} className="hover:bg-blue-50/30">
                      <td className="py-3 px-3 font-bold text-slate-900">
                        {row.fullName}
                        {!row.active && (
                          <span className="mr-2 text-xs font-semibold text-amber-700">(موقوف)</span>
                        )}
                      </td>
                      <td className="py-3 px-3 text-slate-600">{row.roleTitle}</td>
                      <td className="py-3 px-3 font-bold text-blue-700 tabular-nums">
                        {row.daysWorked}
                      </td>
                      <td className="py-3 px-3 text-slate-800 tabular-nums">
                        {row.completedShiftsCount}
                      </td>
                      <td className="py-3 px-3 text-slate-600 tabular-nums">
                        {row.openShiftsCount}
                      </td>
                      <td className="py-3 px-3 font-bold text-teal-700 tabular-nums">
                        {formatDurationArabic(row.totalMinutes)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {subTab === 'roster' && (
        <div className="space-y-6 no-print">
          {isDirector && (
            <section className="bg-white rounded-2xl border border-blue-100 p-5 shadow-[0_2px_12px_-4px_rgba(29,78,216,0.08)] space-y-4">
              <h2 className="font-display text-lg font-bold text-slate-900 flex items-center gap-2">
                <Plus className="w-5 h-5 text-teal-700" />
                <span>إضافة موظف جديد وإصدار بطاقة باركود خاصة</span>
              </h2>

              <form onSubmit={handleCreateStaff} className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
                <div>
                  <label htmlFor="staff-new-name" className="block text-xs font-semibold text-slate-700 mb-1">
                    الاسم واللقب *
                  </label>
                  <input
                    id="staff-new-name"
                    type="text"
                    required
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder="مثال: كريم بوزيد"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-blue-200 text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
                  />
                </div>

                <div>
                  <label htmlFor="staff-new-role" className="block text-xs font-semibold text-slate-700 mb-1">
                    الوظيفة / المنصب *
                  </label>
                  <input
                    id="staff-new-role"
                    type="text"
                    required
                    value={newRole}
                    onChange={(e) => setNewRole(e.target.value)}
                    placeholder="أستاذ / مراقب / إداري…"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-blue-200 text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
                  />
                </div>

                <div>
                  <label htmlFor="staff-new-phone" className="block text-xs font-semibold text-slate-700 mb-1">
                    رقم الهاتف (اختياري)
                  </label>
                  <input
                    id="staff-new-phone"
                    type="tel"
                    dir="ltr"
                    value={newPhone}
                    onChange={(e) => setNewPhone(e.target.value)}
                    placeholder="0661234567"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-blue-200 text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600"
                  />
                </div>

                <button
                  type="submit"
                  disabled={creating}
                  className="py-2.5 px-5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white font-bold text-sm flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  <Plus className="w-4 h-4" />
                  <span>{creating ? 'جارٍ الإنشاء…' : 'إضافة وإنشاء البطاقة'}</span>
                </button>
              </form>

              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <span className="text-slate-500 font-semibold">وظائف جاهزة:</span>
                {STAFF_ROLE_SUGGESTIONS.map((role) => (
                  <button
                    key={role}
                    type="button"
                    onClick={() => setNewRole(role)}
                    className={`px-2.5 py-1 rounded-lg border text-xs font-semibold transition-colors ${
                      newRole === role
                        ? 'bg-teal-700 text-white border-teal-700'
                        : 'bg-slate-50 hover:bg-teal-50 text-slate-700 border-slate-200'
                    }`}
                  >
                    {role}
                  </button>
                ))}
              </div>
            </section>
          )}

          {/* Staff Roster List */}
          <section className="bg-white rounded-2xl border border-blue-100 p-5 shadow-[0_2px_12px_-4px_rgba(29,78,216,0.08)] space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="font-display text-lg font-bold text-slate-900">
                قائمة الموظفين ({filteredRoster.length})
              </h2>
              <div className="relative w-full sm:w-72">
                <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={rosterQuery}
                  onChange={(e) => setRosterQuery(e.target.value)}
                  placeholder="بحث بالاسم أو الوظيفة أو الباركود…"
                  className="w-full pr-9 pl-3 py-2 rounded-xl border border-blue-200 text-xs focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
            </div>

            {filteredRoster.length === 0 ? (
              <div className="text-sm text-slate-500 py-8 text-center">لا يوجد موظفون مطابقون.</div>
            ) : (
              <div className="divide-y divide-slate-100">
                {filteredRoster.map((st) => (
                  <div
                    key={st.id}
                    className="py-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2 text-sm font-bold text-slate-900">
                        <span>{st.fullName}</span>
                        <span className="text-slate-400" aria-hidden="true">
                          ·
                        </span>
                        <span className="text-teal-800">{st.roleTitle}</span>
                        <span className="text-slate-400" aria-hidden="true">
                          ·
                        </span>
                        <span
                          className={`text-xs font-bold ${
                            st.active ? 'text-emerald-700' : 'text-amber-700'
                          }`}
                        >
                          {st.active ? 'بطاقة مفعلة' : 'بطاقة موقوفة'}
                        </span>
                      </div>
                      <div className="text-xs text-slate-500 flex flex-wrap items-center gap-3 tabular-nums">
                        <span>
                          الباركود:{' '}
                          <code dir="ltr" className="font-mono font-bold text-slate-800">
                            {st.badgeCode}
                          </code>
                        </span>
                        {st.phone && (
                          <span>
                            الهاتف: <span dir="ltr">{st.phone}</span>
                          </span>
                        )}
                        <span>ساعات اليوم: {formatDurationArabic(st.todayWorkedMinutes ?? 0)}</span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => setBadgePreviewStaff(st)}
                        className="px-3 py-1.5 rounded-xl bg-teal-50 hover:bg-teal-100 text-teal-800 border border-teal-200 text-xs font-bold flex items-center gap-1.5"
                      >
                        <Printer className="w-3.5 h-3.5" />
                        <span>معاينة / طباعة البطاقة</span>
                      </button>

                      {isDirector && (
                        <>
                          <button
                            type="button"
                            onClick={() => openEditModal(st)}
                            className="px-3 py-1.5 rounded-xl border border-blue-200 hover:bg-blue-50 text-blue-800 text-xs font-semibold flex items-center gap-1"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                            <span>تعديل</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => handleRotateBadge(st)}
                            className="px-3 py-1.5 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold flex items-center gap-1"
                          >
                            <RefreshCw className="w-3.5 h-3.5" />
                            <span>تجديد الباركود</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => handleToggleActive(st)}
                            className={`px-3 py-1.5 rounded-xl border text-xs font-semibold flex items-center gap-1 ${
                              st.active
                                ? 'border-amber-200 text-amber-800 hover:bg-amber-50'
                                : 'border-emerald-200 text-emerald-800 hover:bg-emerald-50'
                            }`}
                          >
                            {st.active ? (
                              <>
                                <UserMinus className="w-3.5 h-3.5" />
                                <span>إيقاف</span>
                              </>
                            ) : (
                              <>
                                <UserCheck className="w-3.5 h-3.5" />
                                <span>تفعيل</span>
                              </>
                            )}
                          </button>

                          {confirmDeleteId === st.id ? (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => handleDeleteStaff(st.id)}
                                className="px-2.5 py-1.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold"
                              >
                                تأكيد الحذف
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="px-2.5 py-1.5 rounded-xl border border-slate-200 text-slate-600 text-xs font-semibold"
                              >
                                إلغاء
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(st.id)}
                              className="px-2.5 py-1.5 rounded-xl border border-red-200 text-red-700 hover:bg-red-50 text-xs font-semibold flex items-center gap-1"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>حذف</span>
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* Edit Staff Modal */}
      {editingStaff && (
        <div className="no-print fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveEdit}
            className="bg-white rounded-2xl border border-blue-200 max-w-md w-full p-6 space-y-4 shadow-2xl"
          >
            <h2 className="font-display text-xl font-bold text-slate-900">تعديل بيانات الموظف</h2>
            <div>
              <label htmlFor="edit-staff-name" className="block text-xs font-semibold text-slate-700 mb-1">
                الاسم واللقب
              </label>
              <input
                id="edit-staff-name"
                type="text"
                required
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-blue-200 text-sm"
              />
            </div>
            <div>
              <label htmlFor="edit-staff-role" className="block text-xs font-semibold text-slate-700 mb-1">
                الوظيفة / المنصب
              </label>
              <input
                id="edit-staff-role"
                type="text"
                required
                value={editRole}
                onChange={(e) => setEditRole(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-blue-200 text-sm"
              />
            </div>
            <div>
              <label htmlFor="edit-staff-phone" className="block text-xs font-semibold text-slate-700 mb-1">
                رقم الهاتف (اختياري)
              </label>
              <input
                id="edit-staff-phone"
                type="tel"
                dir="ltr"
                value={editPhone}
                onChange={(e) => setEditPhone(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-blue-200 text-sm tabular-nums"
              />
            </div>
            <div className="flex gap-2 pt-2">
              <button
                type="submit"
                disabled={savingEdit}
                className="flex-1 py-2.5 rounded-xl bg-[#1d4ed8] hover:bg-blue-800 text-white font-bold text-sm disabled:opacity-50"
              >
                {savingEdit ? 'جارٍ الحفظ…' : 'حفظ التغييرات'}
              </button>
              <button
                type="button"
                onClick={() => setEditingStaff(null)}
                className="py-2.5 px-4 rounded-xl border border-slate-200 text-slate-700 font-semibold text-sm"
              >
                إلغاء
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Single Staff Card Preview & Print Modal */}
      {badgePreviewStaff && (
        <>
          <div className="hidden print:block p-2">
            <div className="max-w-[380px] mx-auto">
              <StaffBadgePrintableCard
                staff={badgePreviewStaff}
                logoSrc={transparentLogoUrl}
              />
            </div>
          </div>

          <div className="no-print fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
            <div className="bg-white rounded-2xl border border-teal-200 max-w-lg w-full p-6 space-y-5 shadow-2xl">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="font-display text-lg font-bold text-slate-900">
                    بطاقة الموظف — {badgePreviewStaff.fullName}
                  </h2>
                  <p className="text-xs text-slate-500">
                    جاهزة للطباعة أو التنزيل والقراءة مباشرة بقارئ الباركود
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setBadgePreviewStaff(null)}
                  aria-label="إغلاق"
                  className="p-2 rounded-xl border border-slate-200 hover:bg-slate-100 text-slate-600"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div ref={previewCardWrapRef} className="max-w-[380px] mx-auto">
                <StaffBadgePrintableCard
                  staff={badgePreviewStaff}
                  logoSrc={transparentLogoUrl}
                  withDataAttr
                />
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => handleDownloadSingleBadgeHtml(badgePreviewStaff)}
                  className="px-4 py-2.5 rounded-xl border border-teal-200 bg-teal-50 hover:bg-teal-100 text-teal-900 text-xs font-bold flex items-center gap-1.5"
                >
                  <Download className="w-4 h-4" />
                  <span>تنزيل للطباعة (HTML)</span>
                </button>
                <button
                  type="button"
                  onClick={() => triggerPrintPage()}
                  className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5"
                >
                  <Printer className="w-4 h-4" />
                  <span>طباعة البطاقة</span>
                </button>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
