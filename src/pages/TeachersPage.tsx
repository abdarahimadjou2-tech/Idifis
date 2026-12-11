import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowRight, Calendar, Eye, GraduationCap, MessageCircle, Printer, Send } from 'lucide-react';
import {
  apiRequest,
  getDesktopBridge,
  openWhatsAppProtocol,
  previewPrintPdf,
  triggerPrintPage,
} from '../lib/api';
import {
  buildTeacherAbsenceMessageText,
  buildWhatsAppDesktopUrl,
  formatArabicDateTime,
} from '../shared/rules';
import { GroupItem, Level, Subject, Teacher, TeacherPayout, UserPublic } from '../shared/types';

interface TeachersOverviewResponse {
  todayGroups: Array<
    GroupItem & { subjectName: string; subjectLevel: Level; teacherName: string; teacherId: number }
  >;
  teachers: Array<{
    id: number;
    name: string;
    createdAt: string;
    percentage?: number;
    subjects: Subject[];
    unpaidSessions?: number;
    unpaidAmount?: number;
  }>;
}

export function TeachersPage({
  user,
  refreshTick,
  onOpenTeacher,
}: {
  user: UserPublic;
  refreshTick: number;
  onOpenTeacher: (teacherId: number) => void;
}) {
  const isDirector = user.role === 'director';
  const [data, setData] = useState<TeachersOverviewResponse>({ todayGroups: [], teachers: [] });

  useEffect(() => {
    apiRequest<TeachersOverviewResponse>('/api/teachers')
      .then(setData)
      .catch(() => {});
  }, [refreshTick]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-slate-900">الأساتذة</h1>
        <p className="text-sm text-slate-500 mt-0.5">
          {isDirector
            ? 'اضغط على الأستاذ لفتح ملفه وتلاميذه · مستحقات الأستاذ تُحتسب وتُدفع كاملة في كل الأحوال دون تأثر بالكريدي'
            : 'اضغط على الأستاذ لفتح أقسامه وتلاميذه وإعلام الأولياء عند الغياب'}
        </p>
      </div>

      <section className="bg-white rounded-2xl border border-blue-100 p-5 shadow-[0_2px_12px_-4px_rgba(29,78,216,0.08)]">
        <h2 className="font-display text-lg font-bold text-slate-900 mb-3 flex items-center gap-2">
          <Calendar className="w-5 h-5 text-blue-700" />
          <span>حصص اليوم</span>
        </h2>
        {data.todayGroups.length === 0 ? (
          <div className="text-sm text-slate-500 py-4">لا توجد أقسام مبرمجة اليوم.</div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {data.todayGroups.map((g) => (
              <div
                key={g.id}
                className="rounded-xl bg-blue-50/70 border border-blue-100 px-4 py-3 flex items-center justify-between gap-2"
              >
                <div>
                  <div className="font-bold text-sm text-slate-900">
                    {g.subjectName} ({g.subjectLevel}) — {g.name}
                  </div>
                  <div className="text-xs text-slate-600 mt-0.5">{g.teacherName}</div>
                </div>
                <span className="text-sm font-bold text-blue-700 tabular-nums" dir="ltr">
                  {g.timeHHMM}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {data.teachers.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => onOpenTeacher(t.id)}
            className="text-right bg-white rounded-2xl border border-blue-100 hover:border-blue-400 p-5 shadow-[0_2px_12px_-4px_rgba(29,78,216,0.08)] transition-colors space-y-2"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <GraduationCap className="w-5 h-5 text-blue-700 shrink-0" />
                <h3 className="font-bold text-base text-slate-900">{t.name}</h3>
              </div>
              {isDirector && t.percentage !== undefined && (
                <span className="text-xs font-bold text-blue-700 tabular-nums">{t.percentage}%</span>
              )}
            </div>
            <div className="text-xs text-slate-500">
              {t.subjects.map((s) => `${s.name} (${s.level})`).join(' · ') || 'لا توجد مواد'}
            </div>
            {isDirector && t.unpaidSessions !== undefined && t.unpaidAmount !== undefined && (
              <div className="text-xs font-semibold text-slate-700 pt-1 tabular-nums">
                حصص غير مدفوعة: {t.unpaidSessions} ({t.unpaidAmount} دج)
              </div>
            )}
          </button>
        ))}
      </div>
    </div>
  );
}

interface TeacherProfileData {
  teacher: {
    id: number;
    name: string;
    createdAt: string;
    percentage?: number;
  };
  subjects: Subject[];
  groups: Array<GroupItem & { subjectName: string; subjectLevel: Level }>;
  stats: {
    completedSessions: number;
    unpaidAmount: number;
    paidAmount: number;
  } | null;
  monthlyIncome: Array<{
    month: string;
    sessionsCount: number;
    totalShare: number;
    unpaidSessions: number;
    unpaidShare: number;
    isFullyPaid: boolean;
  }>;
  students: Array<{
    subscriptionId: number;
    studentId: number;
    studentName: string;
    parentPhone: string;
    level: Level;
    subjectId: number;
    subjectName: string;
    groupId: number | null;
    groupName: string | null;
    remainingSessions: number;
    totalSessions: number;
  }>;
  payouts: TeacherPayout[];
}

export function TeacherProfilePage({
  teacherId,
  user,
  refreshTick,
  onBack,
  notify,
}: {
  teacherId: number;
  user: UserPublic;
  refreshTick: number;
  onBack: () => void;
  notify: (type: 'success' | 'error', msg: string) => void;
}) {
  const [profile, setProfile] = useState<TeacherProfileData | null>(null);
  const [groupFilter, setGroupFilter] = useState<number>(0);
  const [absenceDate, setAbsenceDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [absenceNote, setAbsenceNote] = useState('');
  const [receiptPayout, setReceiptPayout] = useState<TeacherPayout | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await apiRequest<TeacherProfileData>(`/api/teachers/${teacherId}`);
      setProfile(res);
    } catch {
      setProfile(null);
    }
  }, [teacherId]);

  useEffect(() => {
    load();
  }, [load, refreshTick]);

  const filteredStudents = useMemo(() => {
    if (!profile) return [];
    if (!groupFilter) return profile.students;
    return profile.students.filter((s) => s.groupId === groupFilter);
  }, [profile, groupFilter]);

  const handlePay = async (month?: string) => {
    if (!profile) return;
    setBusy(true);
    try {
      const payout = await apiRequest<TeacherPayout>(`/api/teachers/${teacherId}/payout`, {
        method: 'POST',
        body: JSON.stringify(month ? { month } : {}),
      });
      notify('success', 'تم الدفع بنجاح');
      setReceiptPayout(payout);
      await load();
      setTimeout(() => {
        void triggerPrintPage();
      }, 250);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر إجراء الدفع');
    } finally {
      setBusy(false);
    }
  };

  const handleQueueAllAbsence = async () => {
    if (!profile || filteredStudents.length === 0) return;
    setBusy(true);
    try {
      const items = filteredStudents.map((st) => ({
        studentId: st.studentId,
        studentName: st.studentName,
        parentPhone: st.parentPhone,
        body: buildTeacherAbsenceMessageText({
          subjectName: st.subjectName,
          teacherName: profile.teacher.name,
          studentName: st.studentName,
          dateStr: absenceDate,
          note: absenceNote,
        }),
      }));
      const res = await apiRequest<{ queued: number }>('/api/messages/bulk-absence', {
        method: 'POST',
        body: JSON.stringify({ items }),
      });
      notify('success', `تمت إضافة ${res.queued} رسالة غياب إلى طابور الإرسال التلقائي`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر إضافة الرسائل للطابور');
    } finally {
      setBusy(false);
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
          <span>العودة للأساتذة</span>
        </button>
        <div className="bg-white rounded-2xl border border-blue-100 p-8 text-center text-sm text-slate-500">
          جارٍ تحميل ملف الأستاذ…
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="no-print space-y-6">
        <div>
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-700 hover:underline mb-2"
          >
            <ArrowRight className="w-3.5 h-3.5" />
            <span>العودة لقائمة الأساتذة</span>
          </button>
          <h1 className="font-display text-2xl font-bold text-slate-900">{profile.teacher.name}</h1>
          <p className="text-sm text-slate-500 mt-0.5 tabular-nums">
            {user.role === 'director' && profile.teacher.percentage !== undefined
              ? `النسبة: ${profile.teacher.percentage}% · `
              : ''}
            المواد: {profile.subjects.map((s) => `${s.name} (${s.level})`).join('، ')}
          </p>
        </div>

        {/* Director-only Teacher Earnings Stats */}
        {user.role === 'director' && profile.stats && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="bg-white rounded-2xl border border-blue-100 p-5">
              <div className="text-xs font-semibold text-slate-500">الحصص المنجزة</div>
              <div className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">
                {profile.stats.completedSessions}
              </div>
            </div>
            <div className="bg-white rounded-2xl border border-blue-100 p-5 flex items-center justify-between gap-3">
              <div>
                <div className="text-xs font-semibold text-slate-500">غير المدفوع</div>
                <div className="text-2xl font-bold text-blue-700 mt-1 tabular-nums">
                  {profile.stats.unpaidAmount} دج
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  كامل الحصص المنجزة (لا يتأثر بالكريدي)
                </div>
              </div>
              {profile.stats.unpaidAmount > 0 && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handlePay()}
                  className="px-4 py-2 rounded-xl bg-[#1d4ed8] hover:bg-blue-800 text-white font-semibold text-xs shrink-0"
                >
                  دفع
                </button>
              )}
            </div>
            <div className="bg-white rounded-2xl border border-blue-100 p-5">
              <div className="text-xs font-semibold text-slate-500">المدفوع سابقا</div>
              <div className="text-2xl font-bold text-emerald-700 mt-1 tabular-nums">
                {profile.stats.paidAmount} دج
              </div>
            </div>
          </div>
        )}

        {/* Director-only Monthly Income */}
        {user.role === 'director' && (
          <section className="bg-white rounded-2xl border border-blue-100 p-5">
            <h2 className="font-display text-lg font-bold text-slate-900 mb-3">المداخيل الشهرية</h2>
            {profile.monthlyIncome.length === 0 ? (
              <div className="text-sm text-slate-500 py-4 text-center">لا توجد حصص منجزة</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-right">
                  <thead className="text-xs text-slate-500 border-b border-slate-100">
                    <tr>
                      <th className="py-2 px-3">الشهر</th>
                      <th className="py-2 px-3">عدد الحصص</th>
                      <th className="py-2 px-3">المستحق</th>
                      <th className="py-2 px-3">حالة الدفع</th>
                      <th className="py-2 px-3">إجراء</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {profile.monthlyIncome.map((m) => (
                      <tr key={m.month}>
                        <td className="py-2.5 px-3 font-bold tabular-nums">{m.month}</td>
                        <td className="py-2.5 px-3 tabular-nums">{m.sessionsCount}</td>
                        <td className="py-2.5 px-3 font-bold tabular-nums">{m.totalShare} دج</td>
                        <td className="py-2.5 px-3">
                          <span
                            className={`text-xs font-semibold ${
                              m.isFullyPaid ? 'text-emerald-700' : 'text-amber-700'
                            }`}
                          >
                            {m.isFullyPaid ? 'مدفوع' : `غير مدفوع (${m.unpaidShare} دج)`}
                          </span>
                        </td>
                        <td className="py-2.5 px-3">
                          {!m.isFullyPaid && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handlePay(m.month)}
                              className="px-3 py-1.5 rounded-lg bg-[#1d4ed8] hover:bg-blue-800 text-white text-xs font-semibold"
                            >
                              تسوية الشهر
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        {/* Teacher Absence Notification & Students List */}
        <section className="bg-white rounded-2xl border border-blue-100 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-display text-lg font-bold text-slate-900">
              إعلام الأولياء بغياب الأستاذ وتلاميذه
            </h2>
            <div className="flex flex-wrap items-center gap-2">
              {filteredStudents.length > 0 && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleQueueAllAbsence}
                  className="px-3.5 py-2 rounded-xl bg-[#1d4ed8] hover:bg-blue-800 text-white text-xs font-semibold flex items-center gap-1.5"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>إرسال جماعي عبر الطابور التلقائي</span>
                </button>
              )}
              <select
                aria-label="فلترة حسب القسم"
                value={groupFilter}
                onChange={(e) => setGroupFilter(Number(e.target.value))}
                className="px-3 py-2 rounded-xl border border-blue-200 bg-white text-sm"
              >
                <option value={0}>كل الأقسام</option>
                {profile.groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.subjectName} — {g.name} ({g.timeHHMM})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 bg-blue-50/60 border border-blue-100 rounded-xl p-4">
            <div>
              <label htmlFor="abs-date" className="block text-xs font-semibold text-slate-700 mb-1">
                تاريخ الغياب
              </label>
              <input
                id="abs-date"
                type="date"
                value={absenceDate}
                onChange={(e) => setAbsenceDate(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-blue-200 bg-white text-sm"
              />
            </div>
            <div className="md:col-span-2">
              <label htmlFor="abs-note" className="block text-xs font-semibold text-slate-700 mb-1">
                ملاحظة للولي
              </label>
              <input
                id="abs-note"
                type="text"
                value={absenceNote}
                onChange={(e) => setAbsenceNote(e.target.value)}
                placeholder="مثال: سيتم تعويض الحصة يوم السبت..."
                className="w-full px-3 py-2 rounded-xl border border-blue-200 bg-white text-sm"
              />
            </div>
          </div>

          <div className="divide-y divide-slate-100">
            {filteredStudents.length === 0 ? (
              <div className="text-sm text-slate-500 py-6 text-center">لا يوجد تلاميذ</div>
            ) : (
              filteredStudents.map((st) => (
                <div
                  key={st.subscriptionId}
                  className="py-2.5 flex flex-wrap items-center justify-between gap-3 text-sm"
                >
                  <div>
                    <div className="font-semibold text-slate-900">
                      {st.studentName} ({st.level})
                    </div>
                    <div className="text-xs text-slate-500 tabular-nums">
                      {st.subjectName} {st.groupName ? `— ${st.groupName}` : ''} · المتبقي:{' '}
                      {st.remainingSessions}/{st.totalSessions}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const msg = buildTeacherAbsenceMessageText({
                        subjectName: st.subjectName,
                        teacherName: profile.teacher.name,
                        studentName: st.studentName,
                        dateStr: absenceDate,
                        note: absenceNote,
                      });
                      openWhatsAppProtocol(buildWhatsAppDesktopUrl(st.parentPhone, msg));
                    }}
                    className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center gap-1.5"
                  >
                    <MessageCircle className="w-3.5 h-3.5" />
                    <span>إرسال واتساب</span>
                    <Send className="w-3 h-3" />
                  </button>
                </div>
              ))
            )}
          </div>
        </section>

        {/* Director-only Payout History */}
        {user.role === 'director' && (
          <section className="bg-white rounded-2xl border border-blue-100 p-5">
            <h2 className="font-display text-lg font-bold text-slate-900 mb-3">سجل الدفعات</h2>
            {profile.payouts.length === 0 ? (
              <div className="text-sm text-slate-500 py-4 text-center">لا توجد دفعات مسجلة</div>
            ) : (
              <div className="divide-y divide-slate-100">
                {profile.payouts.map((pay) => (
                  <div key={pay.id} className="py-2.5 flex items-center justify-between gap-3 text-sm">
                    <div>
                      <div className="font-bold text-slate-900 tabular-nums">
                        الشهر: {pay.month} · {pay.sessionsCount} حصة
                      </div>
                      <div className="text-xs text-slate-500 tabular-nums">
                        {formatArabicDateTime(pay.createdAt)}
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="font-bold text-emerald-700 tabular-nums">{pay.amount} دج</span>
                      <button
                        type="button"
                        onClick={() => {
                          setReceiptPayout(pay);
                          setTimeout(() => {
                            void triggerPrintPage();
                          }, 200);
                        }}
                        className="px-3 py-1.5 rounded-lg border border-blue-200 text-blue-800 hover:bg-blue-50 text-xs font-semibold flex items-center gap-1"
                      >
                        <Printer className="w-3.5 h-3.5" />
                        <span>طباعة الوصل</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}
      </div>

      {/* Printable A4 Delivery Receipt Modal / Print View */}
      {receiptPayout && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 print:static print:bg-white print:p-0">
          <div className="bg-white rounded-2xl border border-blue-200 max-w-xl w-full p-8 space-y-6 shadow-xl print:shadow-none print:border-0">
            <div className="text-center border-b border-slate-200 pb-4">
              <h2 className="font-display text-2xl font-bold text-slate-900">
                EDIFICE ELITE
              </h2>
              <div className="text-xs text-slate-500">مدرسة إيديفيس إيليت</div>
              <div className="mt-3 text-lg font-bold text-blue-800">وصل تسليم مستحقات أستاذ</div>
            </div>

            <div className="space-y-3 text-sm">
              <div className="flex justify-between border-b border-slate-100 pb-2">
                <span className="text-slate-500">الأستاذ:</span>
                <span className="font-bold text-slate-900">{profile.teacher.name}</span>
              </div>
              <div className="flex justify-between border-b border-slate-100 pb-2">
                <span className="text-slate-500">الشهر:</span>
                <span className="font-bold tabular-nums">{receiptPayout.month}</span>
              </div>
              <div className="flex justify-between border-b border-slate-100 pb-2">
                <span className="text-slate-500">عدد الحصص:</span>
                <span className="font-bold tabular-nums">{receiptPayout.sessionsCount}</span>
              </div>
              <div className="flex justify-between border-b border-slate-100 pb-2">
                <span className="text-slate-500">المبلغ المدفوع:</span>
                <span className="font-bold text-lg text-emerald-700 tabular-nums">
                  {receiptPayout.amount} دج
                </span>
              </div>
              <div className="flex justify-between border-b border-slate-100 pb-2">
                <span className="text-slate-500">تاريخ التسليم:</span>
                <span className="font-bold tabular-nums">
                  {formatArabicDateTime(receiptPayout.createdAt)}
                </span>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-8 pt-8 text-center text-sm font-bold text-slate-700">
              <div>
                <div>توقيع المدير</div>
                <div className="h-16 border-b border-dashed border-slate-300 mt-4" />
              </div>
              <div>
                <div>توقيع الأستاذ</div>
                <div className="h-16 border-b border-dashed border-slate-300 mt-4" />
              </div>
            </div>

            <div className="flex flex-wrap gap-2 pt-4 no-print">
              {getDesktopBridge()?.previewPdf && (
                <button
                  type="button"
                  onClick={() => {
                    previewPrintPdf().catch(() => {
                      notify('error', 'تعذر فتح معاينة PDF');
                    });
                  }}
                  className="py-2.5 px-4 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 font-semibold text-sm flex items-center justify-center gap-2"
                >
                  <Eye className="w-4 h-4" />
                  <span>معاينة PDF</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  void triggerPrintPage();
                }}
                className="flex-1 py-2.5 rounded-xl bg-[#1d4ed8] text-white font-semibold text-sm flex items-center justify-center gap-2"
              >
                <Printer className="w-4 h-4" />
                <span>طباعة</span>
              </button>
              <button
                type="button"
                onClick={() => setReceiptPayout(null)}
                className="py-2.5 px-4 rounded-xl border border-slate-200 text-slate-700 font-semibold text-sm"
              >
                إغلاق
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
