import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Banknote,
  CalendarCheck2,
  Clock,
  Pencil,
  Search,
  Undo2,
  User,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { formatArabicDateTime } from '../shared/rules';
import { Level, Subscription, TwoHourPaymentsSummary, UserPublic } from '../shared/types';

interface DailyAttendanceRow {
  id: number;
  studentId: number | null;
  subscriptionId: number | null;
  subjectId: number;
  teacherId: number;
  attendedAt: string;
  sessionValue: number;
  teacherPayoutId: number | null;
  studentName: string;
  studentLevel: Level | null;
  subjectName: string;
  teacherName: string;
  groupName: string | null;
  packageName?: string | null;
  remainingSessions: number | null;
  totalSessions: number | null;
  isDropIn?: boolean;
}

interface DailyAttendanceResponse {
  date: string;
  totalAttendances: number;
  dropInCount: number;
  uniqueStudentsCount: number;
  subjectsCount: number;
  notesCount: number;
  totalSessionsValue: number;
  totalSchoolShare: number | null;
  bySubject: Array<{
    subjectId: number;
    subjectName: string;
    teacherName: string;
    count: number;
    dropInCount: number;
  }>;
  last7Days: Array<{ date: string; attendancesCount: number }>;
  attendances: DailyAttendanceRow[];
}

interface TodayAttendancePageProps {
  user: UserPublic;
  refreshTick: number;
  onOpenStudentProfile: (studentId: number) => void;
  onBack?: () => void;
  notify: (type: 'success' | 'error', msg: string) => void;
}

export function TodayAttendancePage({
  user,
  refreshTick,
  onOpenStudentProfile,
  onBack,
  notify,
}: TodayAttendancePageProps) {
  const isDirector = user.role === 'director';
  const [selectedDate, setSelectedDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [selectedSlotStartIso, setSelectedSlotStartIso] = useState<string | null>(null);
  const [data, setData] = useState<DailyAttendanceResponse | null>(null);
  const [twoHourData, setTwoHourData] = useState<TwoHourPaymentsSummary | null>(null);
  const [query, setQuery] = useState('');

  const [confirmUndoId, setConfirmUndoId] = useState<number | null>(null);
  const [undoBusyId, setUndoBusyId] = useState<number | null>(null);

  // Edit attendance subject modal
  const [editTarget, setEditTarget] = useState<DailyAttendanceRow | null>(null);
  const [editOptions, setEditOptions] = useState<Subscription[]>([]);
  const [editSubId, setEditSubId] = useState<number>(0);
  const [editLoading, setEditLoading] = useState(false);
  const [editSaving, setEditSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const slotParam = selectedSlotStartIso
        ? `&slotStartIso=${encodeURIComponent(selectedSlotStartIso)}`
        : '';
      const [res, twoHourRes] = await Promise.all([
        apiRequest<DailyAttendanceResponse>(`/api/attendance/daily?date=${selectedDate}`),
        apiRequest<TwoHourPaymentsSummary>(
          `/api/payments/two-hours?date=${selectedDate}${slotParam}`
        ),
      ]);
      setData(res);
      setTwoHourData(twoHourRes);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر تحميل حضور اليوم');
    }
  }, [selectedDate, selectedSlotStartIso, notify]);

  useEffect(() => {
    load();
  }, [load, refreshTick]);

  const filteredAttendances = useMemo(() => {
    if (!data) return [];
    const q = query.trim().toLowerCase();
    if (!q) return data.attendances;
    return data.attendances.filter(
      (a) =>
        a.studentName.toLowerCase().includes(q) ||
        a.subjectName.toLowerCase().includes(q) ||
        a.teacherName.toLowerCase().includes(q) ||
        (a.groupName && a.groupName.toLowerCase().includes(q)) ||
        (a.packageName && a.packageName.toLowerCase().includes(q))
    );
  }, [data, query]);

  const handleUndoAttendance = async (attendanceId: number) => {
    setUndoBusyId(attendanceId);
    try {
      await apiRequest(`/api/attendances/${attendanceId}/undo`, { method: 'POST' });
      setConfirmUndoId(null);
      notify('success', 'تم التراجع عن تسجيل الدخول وإرجاع الحصة للرصيد');
      await load();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر التراجع عن الحضور');
    } finally {
      setUndoBusyId(null);
    }
  };

  const openEditModal = async (att: DailyAttendanceRow) => {
    if (!att.studentId || !att.subscriptionId) return;
    setEditTarget(att);
    setEditSubId(att.subscriptionId);
    setEditLoading(true);
    try {
      const prof = await apiRequest<{ subscriptions: Subscription[] }>(
        `/api/students/${att.studentId}`
      );
      const valid = prof.subscriptions.filter(
        (s) => s.status !== 'cancelled' && (s.id === att.subscriptionId || s.remainingSessions > 0)
      );
      setEditOptions(valid);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر جلب اشتراكات التلميذ');
      setEditTarget(null);
    } finally {
      setEditLoading(false);
    }
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTarget || !editSubId) return;
    setEditSaving(true);
    try {
      await apiRequest(`/api/attendances/${editTarget.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ subscriptionId: editSubId }),
      });
      setEditTarget(null);
      notify('success', 'تم تعديل الحصة المسجلة بنجاح');
      await load();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر تعديل الحصة');
    } finally {
      setEditSaving(false);
    }
  };

  const twoHourNegative = (twoHourData?.totalAmount ?? 0) < 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-700 hover:underline mb-2"
            >
              <ArrowRight className="w-3.5 h-3.5" />
              <span>رجوع</span>
            </button>
          )}
          <h1 className="font-display text-2xl font-bold text-slate-900 flex items-center gap-2.5">
            <CalendarCheck2 className="w-7 h-7 text-[#1d4ed8]" />
            <span>حضور اليوم والإحصائيات</span>
          </h1>
          <p className="text-sm text-slate-500 mt-0.5">
            متابعة الحضور اليومي وأرباح الحصص ومدفوعات الساعتين والتعديل أو التراجع عند الخطأ
          </p>
        </div>

        <div>
          <label htmlFor="att-date" className="block text-xs font-semibold text-slate-600 mb-1">
            اختر التاريخ
          </label>
          <input
            id="att-date"
            type="date"
            value={selectedDate}
            onChange={(e) => {
              setSelectedDate(e.target.value);
              setSelectedSlotStartIso(null);
            }}
            className="px-3.5 py-2 rounded-xl bg-white border border-blue-200 text-sm tabular-nums"
          />
        </div>
      </div>

      {/* Daily Stats & Profits KPIs */}
      <div
        className={`grid grid-cols-1 sm:grid-cols-2 ${
          isDirector ? 'lg:grid-cols-5' : 'lg:grid-cols-4'
        } gap-4`}
      >
        <div className="bg-white rounded-2xl border border-blue-100 p-5 shadow-[0_2px_12px_-4px_rgba(29,78,216,0.08)]">
          <div className="text-xs font-semibold text-slate-500">عمليات الحضور</div>
          <div className="text-2xl font-bold text-blue-700 mt-1.5 tabular-nums">
            {data?.totalAttendances ?? '—'}
          </div>
          {data && data.dropInCount > 0 && (
            <div className="text-[11px] font-semibold text-teal-700 mt-1 tabular-nums">
              منها {data.dropInCount} بالحصة
            </div>
          )}
        </div>
        <div className="bg-white rounded-2xl border border-blue-100 p-5 shadow-[0_2px_12px_-4px_rgba(29,78,216,0.08)]">
          <div className="text-xs font-semibold text-slate-500">التلاميذ الحاضرون</div>
          <div className="text-2xl font-bold text-emerald-700 mt-1.5 tabular-nums">
            {data?.uniqueStudentsCount ?? '—'}
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-blue-100 p-5 shadow-[0_2px_12px_-4px_rgba(29,78,216,0.08)]">
          <div className="text-xs font-semibold text-slate-500">قيمة الحصص اليوم</div>
          <div className="text-2xl font-bold text-slate-900 mt-1.5 tabular-nums">
            {data ? `${data.totalSessionsValue.toLocaleString('fr-DZ')} دج` : '—'}
          </div>
        </div>
        {isDirector && (
          <div className="bg-white rounded-2xl border border-blue-100 p-5 shadow-[0_2px_12px_-4px_rgba(29,78,216,0.08)]">
            <div className="text-xs font-semibold text-slate-500">أرباح المدرسة اليوم</div>
            <div className="text-2xl font-bold text-emerald-700 mt-1.5 tabular-nums">
              {data && data.totalSchoolShare !== null
                ? `${data.totalSchoolShare.toLocaleString('fr-DZ')} دج`
                : '—'}
            </div>
          </div>
        )}
        <div className="bg-white rounded-2xl border border-blue-100 p-5 shadow-[0_2px_12px_-4px_rgba(29,78,216,0.08)]">
          <div className="text-xs font-semibold text-slate-500">ملاحظات اليوم</div>
          <div className="text-2xl font-bold text-amber-600 mt-1.5 tabular-nums">
            {data?.notesCount ?? '—'}
          </div>
        </div>
      </div>

      {/* 2-Hour Payments Summary Section */}
      {twoHourData && (
        <section
          className={`bg-white rounded-2xl border p-5 shadow-[0_2px_12px_-4px_rgba(16,185,129,0.1)] space-y-4 ${
            twoHourNegative ? 'border-red-300' : 'border-emerald-200'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div
                className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                  twoHourNegative ? 'bg-red-100 text-red-700' : 'bg-emerald-100 text-emerald-700'
                }`}
              >
                <Banknote className="w-5 h-5" />
              </div>
              <div>
                <h2 className="font-display text-lg font-bold text-slate-900">
                  إجمالي مدفوعات الساعتين
                </h2>
                <div className="text-xs text-slate-500 flex items-center gap-1.5 tabular-nums">
                  <Clock className="w-3.5 h-3.5 text-blue-700" />
                  <span>الفترة:</span>
                  <span dir="ltr" className="font-bold text-blue-800">
                    {twoHourData.periodLabel}
                  </span>
                </div>
              </div>
            </div>

            <div className="text-left">
              <div
                className={`text-2xl font-bold tabular-nums ${
                  twoHourNegative ? 'text-red-600' : 'text-emerald-700'
                }`}
              >
                {twoHourData.totalAmount.toLocaleString('fr-DZ')} دج
              </div>
              <div className="text-xs font-semibold text-slate-500 tabular-nums">
                {twoHourData.paymentsCount} عملية في الفترة
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-xs">
            <div className="rounded-xl bg-emerald-50/70 border border-emerald-100 px-3 py-2.5 flex items-center justify-between">
              <span className="font-semibold text-slate-600">تسجيل جديد</span>
              <span className="font-bold text-emerald-800 tabular-nums">
                {twoHourData.byType.registration.toLocaleString('fr-DZ')} دج
              </span>
            </div>
            <div className="rounded-xl bg-amber-50/70 border border-amber-100 px-3 py-2.5 flex items-center justify-between">
              <span className="font-semibold text-slate-600">تسوية كريدي</span>
              <span className="font-bold text-amber-800 tabular-nums">
                {twoHourData.byType.credit_settlement.toLocaleString('fr-DZ')} دج
              </span>
            </div>
            <div className="rounded-xl bg-blue-50/70 border border-blue-100 px-3 py-2.5 flex items-center justify-between">
              <span className="font-semibold text-slate-600">تجديد اشتراك</span>
              <span className="font-bold text-blue-800 tabular-nums">
                {twoHourData.byType.renewal.toLocaleString('fr-DZ')} دج
              </span>
            </div>
            <div className="rounded-xl bg-teal-50/70 border border-teal-200 px-3 py-2.5 flex items-center justify-between">
              <span className="font-semibold text-slate-600">دفع بالحصة</span>
              <span className="font-bold text-teal-800 tabular-nums">
                {twoHourData.byType.session_dropin.toLocaleString('fr-DZ')} دج
              </span>
            </div>
            <div className="rounded-xl bg-red-50/70 border border-red-200 px-3 py-2.5 flex items-center justify-between">
              <span className="font-semibold text-red-700">استرجاع إلغاء</span>
              <span className="font-bold text-red-700 tabular-nums">
                {twoHourData.byType.refund.toLocaleString('fr-DZ')} دج
              </span>
            </div>
          </div>

          {twoHourData.todaySlots.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {twoHourData.todaySlots.map((slot) => {
                const active = slot.periodLabel === twoHourData.periodLabel;
                const negSlot = slot.totalAmount < 0;
                return (
                  <button
                    key={slot.startIso}
                    type="button"
                    onClick={() => setSelectedSlotStartIso(slot.startIso)}
                    className={`px-3 py-1.5 rounded-xl border text-xs font-bold transition-colors tabular-nums ${
                      active
                        ? 'bg-[#1d4ed8] text-white border-[#1d4ed8]'
                        : negSlot
                        ? 'bg-red-50 hover:bg-red-100 text-red-700 border-red-200'
                        : 'bg-blue-50/60 hover:bg-blue-100 text-slate-800 border-blue-200'
                    }`}
                  >
                    <span dir="ltr">{slot.periodLabel}</span>
                    <span className="mx-1.5">·</span>
                    <span>{slot.totalAmount.toLocaleString('fr-DZ')} دج</span>
                    {slot.isCurrent && <span className="mr-1 text-[10px] opacity-85">(الآن)</span>}
                  </button>
                );
              })}
            </div>
          )}

          {twoHourData.payments.length > 0 && (
            <div className="divide-y divide-slate-100 border-t border-slate-100 pt-2">
              {twoHourData.payments.map((p) => {
                const isRefund = p.amount < 0 || p.type === 'refund';
                return (
                  <div key={p.id} className="py-2 flex items-center justify-between gap-3 text-xs">
                    <div>
                      <span className="font-bold text-slate-900">{p.studentName}</span>
                      <span className="mx-1.5 text-slate-400">·</span>
                      <span className="text-slate-600">{p.subjectName}</span>
                      {isRefund ? (
                        <span className="mr-1.5 font-bold text-red-600">(إلغاء اشتراك بالسالب)</span>
                      ) : p.type === 'session_dropin' ? (
                        <span className="mr-1.5 font-bold text-teal-700">(دفع بالحصة)</span>
                      ) : p.type === 'credit_settlement' ? (
                        <span className="mr-1.5 font-bold text-amber-700">(تسوية كريدي)</span>
                      ) : p.type === 'renewal' ? (
                        <span className="mr-1.5 font-bold text-blue-700">(تجديد)</span>
                      ) : null}
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      <span className="text-slate-500 tabular-nums">
                        {formatArabicDateTime(p.paidAt)}
                      </span>
                      <span
                        className={`font-bold tabular-nums ${
                          isRefund ? 'text-red-600' : 'text-emerald-700'
                        }`}
                      >
                        {p.amount.toLocaleString('fr-DZ')} دج
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* 7-Day Attendance Strip */}
      <section className="bg-white rounded-2xl border border-blue-100 p-5 shadow-[0_2px_12px_-4px_rgba(29,78,216,0.08)]">
        <h2 className="font-display text-lg font-bold text-slate-900 mb-3">إحصائيات آخر 7 أيام</h2>
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5">
          {data?.last7Days.map((d) => {
            const active = d.date === selectedDate;
            return (
              <button
                key={d.date}
                type="button"
                onClick={() => {
                  setSelectedDate(d.date);
                  setSelectedSlotStartIso(null);
                }}
                className={`p-3 rounded-xl border text-right transition-colors ${
                  active
                    ? 'bg-[#1d4ed8] text-white border-[#1d4ed8]'
                    : 'bg-blue-50/50 hover:bg-blue-100/70 text-slate-900 border-blue-100'
                }`}
              >
                <div className={`text-xs tabular-nums ${active ? 'text-blue-100' : 'text-slate-500'}`}>
                  {d.date}
                </div>
                <div className="font-bold text-sm mt-1 tabular-nums">
                  {d.attendancesCount} حضور
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Breakdown by Subject */}
      {data && data.bySubject.length > 0 && (
        <section className="bg-white rounded-2xl border border-blue-100 p-5 shadow-[0_2px_12px_-4px_rgba(29,78,216,0.08)]">
          <h2 className="font-display text-lg font-bold text-slate-900 mb-3">
            إحصائيات الحضور حسب المادة
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {data.bySubject.map((item) => (
              <div
                key={item.subjectId}
                className="flex items-center justify-between gap-3 rounded-xl border border-blue-100 bg-blue-50/40 px-4 py-3"
              >
                <div className="min-w-0">
                  <div className="font-bold text-sm text-slate-900 truncate">{item.subjectName}</div>
                  <div className="text-xs text-slate-500 truncate">
                    {item.teacherName}
                    {item.dropInCount > 0 ? ` · بالحصة: ${item.dropInCount}` : ''}
                  </div>
                </div>
                <div className="px-3 py-1 rounded-lg bg-white border border-blue-200 text-blue-800 font-bold text-sm tabular-nums shrink-0">
                  {item.count}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Full Attendance List with Edit & Undo */}
      <section className="bg-white rounded-2xl border border-blue-100 p-5 shadow-[0_2px_12px_-4px_rgba(29,78,216,0.08)] space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-lg font-bold text-slate-900">
            سجل الحضور ({filteredAttendances.length})
          </h2>

          <div className="relative w-full sm:w-72">
            <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="بحث بالتلميذ أو المادة أو الأستاذ…"
              className="w-full pr-9 pl-3 py-2 rounded-xl border border-blue-200 text-xs focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>
        </div>

        {filteredAttendances.length === 0 ? (
          <div className="text-sm text-slate-500 py-8 text-center">
            لا توجد عمليات حضور مسجلة في هذا اليوم.
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {filteredAttendances.map((a) => (
              <div
                key={a.id}
                className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-sm"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    {a.studentId ? (
                      <button
                        type="button"
                        onClick={() => onOpenStudentProfile(a.studentId!)}
                        className="font-bold text-slate-900 hover:text-[#1d4ed8] inline-flex items-center gap-1"
                      >
                        <User className="w-3.5 h-3.5 text-blue-700 shrink-0" />
                        <span>{a.studentName}</span>
                      </button>
                    ) : (
                      <span className="font-bold text-slate-900 inline-flex items-center gap-1">
                        <User className="w-3.5 h-3.5 text-teal-700 shrink-0" />
                        <span>{a.studentName}</span>
                      </span>
                    )}

                    {a.studentLevel && (
                      <span className="text-xs px-2 py-0.5 rounded-md bg-blue-50 text-blue-800 font-semibold">
                        {a.studentLevel}
                      </span>
                    )}

                    {a.isDropIn ? (
                      <span className="text-xs px-2 py-0.5 rounded-md bg-teal-50 text-teal-800 border border-teal-200 font-bold tabular-nums">
                        دفع بالحصة · {a.sessionValue} دج
                      </span>
                    ) : (
                      <span className="text-xs text-slate-500 tabular-nums">
                        المتبقي: {a.remainingSessions}/{a.totalSessions}
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-slate-500">
                    {a.subjectName} — {a.teacherName}
                    {a.groupName ? ` (${a.groupName})` : a.packageName ? ` (${a.packageName})` : ''}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <span className="text-xs text-slate-500 tabular-nums">
                    {formatArabicDateTime(a.attendedAt)}
                  </span>
                  {a.teacherPayoutId === null ? (
                    <>
                      {!a.isDropIn && a.subscriptionId !== null && (
                        <button
                          type="button"
                          onClick={() => openEditModal(a)}
                          className="px-2.5 py-1.5 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-800 text-xs font-semibold inline-flex items-center gap-1"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                          <span>تعديل</span>
                        </button>
                      )}
                      {confirmUndoId === a.id ? (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            disabled={undoBusyId === a.id}
                            onClick={() => handleUndoAttendance(a.id)}
                            className="px-2.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-bold"
                          >
                            تأكيد
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmUndoId(null)}
                            className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-slate-600 text-xs font-semibold"
                          >
                            إلغاء
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmUndoId(a.id)}
                          className="px-2.5 py-1.5 rounded-lg border border-red-200 text-red-700 hover:bg-red-50 text-xs font-semibold inline-flex items-center gap-1"
                        >
                          <Undo2 className="w-3.5 h-3.5" />
                          <span>تراجع عن الدخول</span>
                        </button>
                      )}
                    </>
                  ) : (
                    <span className="text-xs text-slate-400 font-medium">مسوّاة</span>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Edit Attendance Subject Modal */}
      {editTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveEdit}
            className="bg-white rounded-2xl border border-blue-100 max-w-md w-full p-6 space-y-4 shadow-xl"
          >
            <h2 className="font-display text-xl font-bold text-slate-900">تعديل مادة الحضور</h2>
            <p className="text-sm text-slate-600">
              التلميذ: <strong>{editTarget.studentName}</strong>
            </p>

            {editLoading ? (
              <div className="text-sm text-slate-500 py-4 text-center">جارٍ تحميل الاشتراكات…</div>
            ) : editOptions.length <= 1 ? (
              <div className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-xl p-3">
                لا يملك هذا التلميذ اشتراكاً نشطاً آخر لنقل الحصة إليه. يمكنك التراجع عن الدخول أو تعديل رصيد الحصص من ملف التلميذ.
              </div>
            ) : (
              <div>
                <label htmlFor="daily-edit-sub" className="block text-xs font-semibold text-slate-700 mb-1">
                  الاشتراك الصحيح
                </label>
                <select
                  id="daily-edit-sub"
                  value={editSubId}
                  onChange={(e) => setEditSubId(Number(e.target.value))}
                  className="w-full px-3 py-2.5 rounded-xl border border-blue-200 bg-white text-sm"
                >
                  {editOptions.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.subjectName} — المتبقي: {s.remainingSessions}/{s.totalSessions}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="flex gap-2 pt-2">
              {editOptions.length > 1 && (
                <button
                  type="submit"
                  disabled={editSaving || editLoading}
                  className="flex-1 py-2.5 rounded-xl bg-[#1d4ed8] hover:bg-blue-800 text-white font-semibold text-sm disabled:opacity-50"
                >
                  {editSaving ? 'جارٍ الحفظ…' : 'تأكيد التعديل'}
                </button>
              )}
              <button
                type="button"
                onClick={() => setEditTarget(null)}
                className="py-2.5 px-4 rounded-xl border border-slate-200 text-slate-700 font-semibold text-sm flex-1"
              >
                إغلاق
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
