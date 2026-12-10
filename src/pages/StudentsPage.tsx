import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowRight, Pencil, QrCode, Search, Undo2, User } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { calculateCredit, formatArabicDateTime } from '../shared/rules';
import {
  ARABIC_DAYS,
  AttendanceRecord,
  GroupItem,
  PaymentRecord,
  Student,
  Subscription,
} from '../shared/types';

interface StudentWithSubs extends Student {
  subscriptions: Subscription[];
}

interface StudentsPageProps {
  refreshTick: number;
  onOpenProfile: (studentId: number) => void;
}

export function StudentsPage({ refreshTick, onOpenProfile }: StudentsPageProps) {
  const [students, setStudents] = useState<StudentWithSubs[]>([]);
  const [query, setQuery] = useState('');

  const load = useCallback(async () => {
    try {
      const list = await apiRequest<StudentWithSubs[]>('/api/students');
      setStudents(list);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    load();
  }, [load, refreshTick]);

  const barcodeMatchStudent = useMemo(() => {
    const q = query.trim();
    if (!q) return null;
    return students.find((s) => s.cards.includes(q)) ?? null;
  }, [students, query]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return students;
    return students.filter(
      (s) =>
        s.fullName.toLowerCase().includes(q) ||
        s.parentPhone.includes(q) ||
        s.cards.some((c) => c.includes(q))
    );
  }, [students, query]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-slate-900">التلاميذ</h1>
        <p className="text-sm text-slate-500 mt-0.5">
          قائمة التلاميذ المسجلين واشتراكاتهم الحالية ({students.length})
        </p>
      </div>

      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-5 h-5 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="بحث بالاسم أو الهاتف أو مسح البطاقة"
            className="w-full pr-11 pl-4 py-2.5 rounded-xl bg-white border border-blue-200 focus:outline-none focus:ring-2 focus:ring-blue-600 text-sm"
          />
        </div>
        {barcodeMatchStudent && (
          <button
            type="button"
            onClick={() => onOpenProfile(barcodeMatchStudent.id)}
            className="px-5 py-2.5 rounded-xl bg-[#1d4ed8] hover:bg-blue-800 text-white font-semibold text-sm flex items-center gap-2 shrink-0"
          >
            <QrCode className="w-4 h-4" />
            <span>فتح ملف البطاقة</span>
          </button>
        )}
      </div>

      {filtered.length === 0 ? (
        <div className="bg-white rounded-2xl border border-blue-100 p-10 text-center text-sm text-slate-500">
          لا توجد نتائج مطابقة.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filtered.map((st) => (
            <div
              key={st.id}
              className="bg-white rounded-2xl border border-blue-100 p-5 shadow-[0_2px_12px_-4px_rgba(29,78,216,0.08)] flex flex-col justify-between gap-4"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h2 className="font-bold text-base text-slate-900">{st.fullName}</h2>
                    <div className="text-xs text-slate-500 mt-0.5 flex items-center gap-1.5">
                      <span>{st.level}</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums" dir="ltr">
                        {st.parentPhone}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="mt-3 space-y-1.5">
                  {st.subscriptions.map((sub) => {
                    const credit = calculateCredit(sub.price, sub.paidAmount);
                    return (
                      <div
                        key={sub.id}
                        className="flex items-center justify-between gap-2 text-xs bg-blue-50/60 px-2.5 py-1.5 rounded-lg"
                      >
                        <span className="font-semibold text-slate-800 truncate">
                          {sub.subjectName} — المتبقي:{' '}
                          <span className="tabular-nums">
                            {sub.remainingSessions}/{sub.totalSessions}
                          </span>
                        </span>
                        {credit > 0 && (
                          <span className="px-2 py-0.5 rounded-md bg-red-100 text-red-700 font-bold shrink-0 tabular-nums">
                            كريدي {credit} دج
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              <button
                type="button"
                onClick={() => onOpenProfile(st.id)}
                className="w-full py-2 px-3 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-800 font-semibold text-xs transition-colors flex items-center justify-center gap-1.5"
              >
                <User className="w-3.5 h-3.5" />
                <span>ملف التلميذ</span>
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

interface StudentProfileData {
  student: Student;
  subscriptions: Subscription[];
  payments: PaymentRecord[];
  attendances: AttendanceRecord[];
  stats: {
    attendedCount: number;
    totalPaid: number;
    totalCredit: number;
  };
}

export function StudentProfilePage({
  studentId,
  refreshTick,
  onBack,
  notify,
}: {
  studentId: number;
  refreshTick: number;
  onBack: () => void;
  notify?: (type: 'success' | 'error', msg: string) => void;
}) {
  const [profile, setProfile] = useState<StudentProfileData | null>(null);
  const [groups, setGroups] = useState<GroupItem[]>([]);

  // Edit subscription modal
  const [editSub, setEditSub] = useState<Subscription | null>(null);
  const [editRemaining, setEditRemaining] = useState('');
  const [editTotal, setEditTotal] = useState('');
  const [editGroupId, setEditGroupId] = useState<string>('');
  const [subSaveBusy, setSubSaveBusy] = useState(false);

  // Edit attendance subject/subscription modal
  const [editAtt, setEditAtt] = useState<AttendanceRecord | null>(null);
  const [editAttSubId, setEditAttSubId] = useState<number>(0);
  const [attSaveBusy, setAttSaveBusy] = useState(false);

  // Undo attendance confirmation
  const [confirmUndoAttId, setConfirmUndoAttId] = useState<number | null>(null);
  const [undoBusyId, setUndoBusyId] = useState<number | null>(null);

  const loadProfile = useCallback(async () => {
    try {
      const [prof, cat] = await Promise.all([
        apiRequest<StudentProfileData>(`/api/students/${studentId}`),
        apiRequest<{ groups: GroupItem[] }>('/api/catalog'),
      ]);
      setProfile(prof);
      setGroups(cat.groups);
    } catch {
      setProfile(null);
    }
  }, [studentId]);

  useEffect(() => {
    loadProfile();
  }, [loadProfile, refreshTick]);

  const openEditSubModal = (sub: Subscription) => {
    setEditSub(sub);
    setEditRemaining(String(sub.remainingSessions));
    setEditTotal(String(sub.totalSessions));
    setEditGroupId(sub.groupId ? String(sub.groupId) : '');
  };

  const handleSaveSubscription = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editSub) return;
    setSubSaveBusy(true);
    try {
      await apiRequest(`/api/subscriptions/${editSub.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          remainingSessions: Number(editRemaining),
          totalSessions: Number(editTotal),
          groupId: editGroupId ? Number(editGroupId) : null,
        }),
      });
      setEditSub(null);
      notify?.('success', 'تم تعديل الحصة والاشتراك بنجاح');
      await loadProfile();
    } catch (err) {
      notify?.('error', err instanceof Error ? err.message : 'تعذر تعديل الاشتراك');
    } finally {
      setSubSaveBusy(false);
    }
  };

  const openEditAttModal = (att: AttendanceRecord) => {
    setEditAtt(att);
    setEditAttSubId(att.subscriptionId);
  };

  const handleSaveAttendanceSub = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editAtt || !editAttSubId) return;
    setAttSaveBusy(true);
    try {
      await apiRequest(`/api/attendances/${editAtt.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ subscriptionId: editAttSubId }),
      });
      setEditAtt(null);
      notify?.('success', 'تم تعديل الحصة المسجلة بنجاح');
      await loadProfile();
    } catch (err) {
      notify?.('error', err instanceof Error ? err.message : 'تعذر تعديل الحصة');
    } finally {
      setAttSaveBusy(false);
    }
  };

  const handleUndoAttendance = async (attendanceId: number) => {
    setUndoBusyId(attendanceId);
    try {
      await apiRequest(`/api/attendances/${attendanceId}/undo`, { method: 'POST' });
      setConfirmUndoAttId(null);
      notify?.('success', 'تم التراجع عن تسجيل الدخول وإرجاع الحصة للرصيد');
      await loadProfile();
    } catch (err) {
      notify?.('error', err instanceof Error ? err.message : 'تعذر التراجع عن الحضور');
    } finally {
      setUndoBusyId(null);
    }
  };

  if (!profile) {
    return (
      <div className="space-y-4">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-blue-700 hover:underline"
        >
          <ArrowRight className="w-4 h-4" />
          <span>العودة للتلاميذ</span>
        </button>
        <div className="bg-white rounded-2xl border border-blue-100 p-8 text-center text-sm text-slate-500">
          جارٍ تحميل ملف التلميذ…
        </div>
      </div>
    );
  }

  const subjectGroupsForModal = editSub
    ? groups.filter((g) => g.subjectId === editSub.subjectId)
    : [];

  const availableSubsForAttEdit = editAtt
    ? profile.subscriptions.filter(
        (s) => s.id === editAtt.subscriptionId || s.remainingSessions > 0
      )
    : [];

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4">
        <div>
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-700 hover:underline mb-2"
          >
            <ArrowRight className="w-3.5 h-3.5" />
            <span>العودة لقائمة التلاميذ</span>
          </button>
          <h1 className="font-display text-2xl font-bold text-slate-900">
            {profile.student.fullName}
          </h1>
          <p className="text-sm text-slate-500 mt-0.5 flex flex-wrap items-center gap-2">
            <span>المستوى: {profile.student.level}</span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums" dir="ltr">
              {profile.student.parentPhone}
            </span>
            <span aria-hidden="true">·</span>
            <span>البطاقات: {profile.student.cards.join('، ') || 'لا يوجد'}</span>
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white rounded-2xl border border-blue-100 p-5">
          <div className="text-xs font-semibold text-slate-500">الحصص المحضورة</div>
          <div className="text-2xl font-bold text-blue-700 mt-1 tabular-nums">
            {profile.stats.attendedCount}
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-blue-100 p-5">
          <div className="text-xs font-semibold text-slate-500">مجموع المدفوع</div>
          <div className="text-2xl font-bold text-emerald-700 mt-1 tabular-nums">
            {profile.stats.totalPaid.toLocaleString('fr-DZ')} دج
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-blue-100 p-5">
          <div className="text-xs font-semibold text-slate-500">مجموع الكريدي</div>
          <div className="text-2xl font-bold text-red-600 mt-1 tabular-nums">
            {profile.stats.totalCredit.toLocaleString('fr-DZ')} دج
          </div>
        </div>
      </div>

      {/* Subscriptions */}
      <section className="bg-white rounded-2xl border border-blue-100 p-5">
        <h2 className="font-display text-lg font-bold text-slate-900 mb-3">الاشتراكات</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-right">
            <thead className="text-xs text-slate-500 border-b border-slate-100">
              <tr>
                <th className="py-2 px-3">المادة</th>
                <th className="py-2 px-3">الباقة</th>
                <th className="py-2 px-3">القسم</th>
                <th className="py-2 px-3">المتبقي / الكلي</th>
                <th className="py-2 px-3">الكريدي</th>
                <th className="py-2 px-3">تعديل</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {profile.subscriptions.map((sub) => {
                const credit = calculateCredit(sub.price, sub.paidAmount);
                return (
                  <tr key={sub.id}>
                    <td className="py-2.5 px-3 font-semibold">{sub.subjectName}</td>
                    <td className="py-2.5 px-3">{sub.packageName}</td>
                    <td className="py-2.5 px-3">{sub.groupName ?? 'بدون قسم'}</td>
                    <td className="py-2.5 px-3 tabular-nums">
                      {sub.remainingSessions} / {sub.totalSessions}
                    </td>
                    <td className="py-2.5 px-3 tabular-nums font-semibold text-red-600">
                      {credit > 0 ? `${credit} دج` : '0 دج'}
                    </td>
                    <td className="py-2.5 px-3">
                      <button
                        type="button"
                        onClick={() => openEditSubModal(sub)}
                        className="px-2.5 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-800 text-xs font-semibold inline-flex items-center gap-1"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                        <span>تعديل الحصة</span>
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="bg-white rounded-2xl border border-blue-100 p-5">
          <h2 className="font-display text-lg font-bold text-slate-900 mb-3">سجل المدفوعات</h2>
          {profile.payments.length === 0 ? (
            <div className="text-sm text-slate-500 py-6 text-center">لا توجد مدفوعات</div>
          ) : (
            <div className="divide-y divide-slate-100">
              {profile.payments.map((p) => (
                <div key={p.id} className="py-2.5 flex items-center justify-between text-sm">
                  <div>
                    <div className="font-semibold text-slate-900">{p.subjectName}</div>
                    <div className="text-xs text-slate-500">
                      {p.type === 'credit_settlement'
                        ? 'تسوية كريدي'
                        : p.type === 'renewal'
                        ? 'تجديد اشتراك'
                        : 'دفع عند التسجيل'}
                    </div>
                  </div>
                  <div className="text-left">
                    <div className="font-bold text-emerald-700 tabular-nums">{p.amount} دج</div>
                    <div className="text-xs text-slate-400 tabular-nums">
                      {formatArabicDateTime(p.paidAt)}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="bg-white rounded-2xl border border-blue-100 p-5">
          <h2 className="font-display text-lg font-bold text-slate-900 mb-3">سجل الحضور</h2>
          {profile.attendances.length === 0 ? (
            <div className="text-sm text-slate-500 py-6 text-center">لا توجد عمليات حضور</div>
          ) : (
            <div className="divide-y divide-slate-100">
              {profile.attendances.map((a) => (
                <div key={a.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-sm">
                  <div>
                    <div className="font-semibold text-slate-900">{a.subjectName}</div>
                    <div className="text-xs text-slate-500">{a.teacherName}</div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="text-xs text-slate-500 tabular-nums">
                      {formatArabicDateTime(a.attendedAt)}
                    </div>
                    {a.teacherPayoutId === null ? (
                      <>
                        {profile.subscriptions.some(
                          (s) => s.id !== a.subscriptionId && s.remainingSessions > 0
                        ) && (
                          <button
                            type="button"
                            onClick={() => openEditAttModal(a)}
                            className="px-2 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-800 text-[11px] font-semibold inline-flex items-center gap-1"
                          >
                            <Pencil className="w-3 h-3" />
                            <span>تعديل</span>
                          </button>
                        )}
                        {confirmUndoAttId === a.id ? (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              disabled={undoBusyId === a.id}
                              onClick={() => handleUndoAttendance(a.id)}
                              className="px-2 py-1 rounded-lg bg-red-600 hover:bg-red-700 text-white text-[11px] font-bold"
                            >
                              تأكيد
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmUndoAttId(null)}
                              className="px-2 py-1 rounded-lg border border-slate-200 text-slate-600 text-[11px] font-semibold"
                            >
                              إلغاء
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmUndoAttId(a.id)}
                            className="px-2 py-1 rounded-lg border border-red-200 text-red-700 hover:bg-red-50 text-[11px] font-semibold inline-flex items-center gap-1"
                          >
                            <Undo2 className="w-3 h-3" />
                            <span>تراجع</span>
                          </button>
                        )}
                      </>
                    ) : (
                      <span className="text-[11px] text-slate-400 font-medium">مسوّاة</span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Edit Subscription Modal */}
      {editSub && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveSubscription}
            className="bg-white rounded-2xl border border-blue-100 max-w-md w-full p-6 space-y-4 shadow-xl"
          >
            <h2 className="font-display text-xl font-bold text-slate-900">تعديل الحصة والاشتراك</h2>
            <p className="text-sm text-slate-600">
              المادة: <strong>{editSub.subjectName}</strong>
            </p>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="edit-sub-rem" className="block text-xs font-semibold text-slate-700 mb-1">
                  الحصص المتبقية
                </label>
                <input
                  id="edit-sub-rem"
                  type="number"
                  min={0}
                  max={Number(editTotal) || editSub.totalSessions}
                  value={editRemaining}
                  onChange={(e) => setEditRemaining(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-blue-200 text-sm tabular-nums"
                  required
                />
              </div>
              <div>
                <label htmlFor="edit-sub-tot" className="block text-xs font-semibold text-slate-700 mb-1">
                  إجمالي الحصص
                </label>
                <input
                  id="edit-sub-tot"
                  type="number"
                  min={1}
                  value={editTotal}
                  onChange={(e) => setEditTotal(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-blue-200 text-sm tabular-nums"
                  required
                />
              </div>
            </div>

            <div>
              <label htmlFor="edit-sub-group" className="block text-xs font-semibold text-slate-700 mb-1">
                القسم / الفوج
              </label>
              <select
                id="edit-sub-group"
                value={editGroupId}
                onChange={(e) => setEditGroupId(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-blue-200 bg-white text-sm"
              >
                <option value="">بدون قسم محدد</option>
                {subjectGroupsForModal.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name} ({ARABIC_DAYS[g.dayOfWeek]} {g.timeHHMM})
                  </option>
                ))}
              </select>
            </div>

            <div className="flex gap-2 pt-2">
              <button
                type="submit"
                disabled={subSaveBusy}
                className="flex-1 py-2.5 rounded-xl bg-[#1d4ed8] hover:bg-blue-800 text-white font-semibold text-sm disabled:opacity-50"
              >
                {subSaveBusy ? 'جارٍ الحفظ…' : 'حفظ التعديلات'}
              </button>
              <button
                type="button"
                onClick={() => setEditSub(null)}
                className="py-2.5 px-4 rounded-xl border border-slate-200 text-slate-700 font-semibold text-sm"
              >
                إلغاء
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Edit Attendance Subject Modal */}
      {editAtt && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveAttendanceSub}
            className="bg-white rounded-2xl border border-blue-100 max-w-md w-full p-6 space-y-4 shadow-xl"
          >
            <h2 className="font-display text-xl font-bold text-slate-900">تعديل مادة الحصة</h2>
            <p className="text-sm text-slate-600">
              اختر الاشتراك الصحيح لهذا الحضور (سيتم إرجاع الحصة للاشتراك السابق وخصمها من الاشتراك الجديد):
            </p>

            <div>
              <label htmlFor="edit-att-sub" className="block text-xs font-semibold text-slate-700 mb-1">
                الاشتراك / المادة
              </label>
              <select
                id="edit-att-sub"
                value={editAttSubId}
                onChange={(e) => setEditAttSubId(Number(e.target.value))}
                className="w-full px-3 py-2.5 rounded-xl border border-blue-200 bg-white text-sm"
              >
                {availableSubsForAttEdit.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.subjectName} — المتبقي: {s.remainingSessions}/{s.totalSessions}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex gap-2 pt-2">
              <button
                type="submit"
                disabled={attSaveBusy}
                className="flex-1 py-2.5 rounded-xl bg-[#1d4ed8] hover:bg-blue-800 text-white font-semibold text-sm disabled:opacity-50"
              >
                {attSaveBusy ? 'جارٍ التعديل…' : 'تأكيد التعديل'}
              </button>
              <button
                type="button"
                onClick={() => setEditAtt(null)}
                className="py-2.5 px-4 rounded-xl border border-slate-200 text-slate-700 font-semibold text-sm"
              >
                إلغاء
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
