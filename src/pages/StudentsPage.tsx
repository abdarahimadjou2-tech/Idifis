import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowRight, QrCode, Search, User } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { calculateCredit, formatArabicDateTime } from '../shared/rules';
import { AttendanceRecord, PaymentRecord, Student, Subscription } from '../shared/types';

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
}: {
  studentId: number;
  refreshTick: number;
  onBack: () => void;
}) {
  const [profile, setProfile] = useState<StudentProfileData | null>(null);

  useEffect(() => {
    apiRequest<StudentProfileData>(`/api/students/${studentId}`)
      .then(setProfile)
      .catch(() => setProfile(null));
  }, [studentId, refreshTick]);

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
                <div key={a.id} className="py-2.5 flex items-center justify-between text-sm">
                  <div>
                    <div className="font-semibold text-slate-900">{a.subjectName}</div>
                    <div className="text-xs text-slate-500">{a.teacherName}</div>
                  </div>
                  <div className="text-xs text-slate-500 tabular-nums">
                    {formatArabicDateTime(a.attendedAt)}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
