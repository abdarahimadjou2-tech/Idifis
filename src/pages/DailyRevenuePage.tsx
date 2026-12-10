import { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../lib/api';
import { formatArabicDateTime } from '../shared/rules';
import { PaymentRecord } from '../shared/types';

interface DailyRevenueResponse {
  date: string;
  cashReceived: number;
  sessionsCount: number;
  sessionsValue: number;
  schoolShare: number;
  payments: PaymentRecord[];
  last7Days: Array<{ date: string; cashReceived: number; sessionsCount: number }>;
}

export function DailyRevenuePage({
  refreshTick,
  notify,
}: {
  refreshTick: number;
  notify: (type: 'success' | 'error', msg: string) => void;
}) {
  const [selectedDate, setSelectedDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [data, setData] = useState<DailyRevenueResponse | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await apiRequest<DailyRevenueResponse>(`/api/finance/daily?date=${selectedDate}`);
      setData(res);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر تحميل مداخيل اليوم');
    }
  }, [selectedDate, notify]);

  useEffect(() => {
    load();
  }, [load, refreshTick]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">مداخيل اليوم</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            كل ما دخل صندوق المدرسة في اليوم المختار
          </p>
        </div>
        <div>
          <label htmlFor="rev-date" className="block text-xs font-semibold text-slate-600 mb-1">
            اختر التاريخ
          </label>
          <input
            id="rev-date"
            type="date"
            value={selectedDate}
            onChange={(e) => setSelectedDate(e.target.value)}
            className="px-3.5 py-2 rounded-xl bg-white border border-blue-200 text-sm tabular-nums"
          />
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl border border-blue-100 p-5">
          <div className="text-xs font-semibold text-slate-500">المبالغ المقبوضة</div>
          <div className="text-2xl font-bold text-emerald-700 mt-1 tabular-nums">
            {data ? `${data.cashReceived.toLocaleString('fr-DZ')} دج` : '—'}
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-blue-100 p-5">
          <div className="text-xs font-semibold text-slate-500">الحصص المنجزة</div>
          <div className="text-2xl font-bold text-blue-700 mt-1 tabular-nums">
            {data?.sessionsCount ?? '—'}
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-blue-100 p-5">
          <div className="text-xs font-semibold text-slate-500">قيمة الحصص</div>
          <div className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">
            {data ? `${data.sessionsValue.toLocaleString('fr-DZ')} دج` : '—'}
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-blue-100 p-5">
          <div className="text-xs font-semibold text-slate-500">حصة المدرسة من الحصص</div>
          <div className="text-2xl font-bold text-emerald-700 mt-1 tabular-nums">
            {data ? `${data.schoolShare.toLocaleString('fr-DZ')} دج` : '—'}
          </div>
        </div>
      </div>

      <section className="bg-white rounded-2xl border border-blue-100 p-5">
        <h2 className="font-display text-lg font-bold text-slate-900 mb-3">آخر 7 أيام</h2>
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5">
          {data?.last7Days.map((d) => {
            const active = d.date === selectedDate;
            return (
              <button
                key={d.date}
                type="button"
                onClick={() => setSelectedDate(d.date)}
                className={`p-3 rounded-xl border text-right transition-colors ${
                  active
                    ? 'bg-[#1d4ed8] text-white border-[#1d4ed8]'
                    : 'bg-blue-50/50 hover:bg-blue-100/70 text-slate-900 border-blue-100'
                }`}
              >
                <div className={`text-xs tabular-nums ${active ? 'text-blue-100' : 'text-slate-500'}`}>
                  {d.date}
                </div>
                <div className="font-bold text-sm mt-1 tabular-nums">{d.cashReceived} دج</div>
                <div className={`text-xs mt-0.5 tabular-nums ${active ? 'text-blue-100' : 'text-slate-500'}`}>
                  {d.sessionsCount} حصة
                </div>
              </button>
            );
          })}
        </div>
      </section>

      <section className="bg-white rounded-2xl border border-blue-100 p-5">
        <h2 className="font-display text-lg font-bold text-slate-900 mb-3">مقبوضات اليوم</h2>
        {!data || data.payments.length === 0 ? (
          <div className="text-sm text-slate-500 py-8 text-center">
            لا توجد مقبوضات في هذا اليوم.
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {data.payments.map((p) => (
              <div key={p.id} className="py-3 flex items-center justify-between gap-3 text-sm">
                <div>
                  <div className="font-semibold text-slate-900">
                    {p.studentName} — {p.subjectName}{' '}
                    {p.type === 'credit_settlement' && (
                      <span className="text-xs font-bold text-amber-700">(تسوية كريدي)</span>
                    )}
                  </div>
                  <div className="text-xs text-slate-500 tabular-nums">
                    {formatArabicDateTime(p.paidAt)}
                  </div>
                </div>
                <div className="font-bold text-emerald-700 tabular-nums">{p.amount} دج</div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
