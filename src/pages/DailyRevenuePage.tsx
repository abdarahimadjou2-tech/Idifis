import { useCallback, useEffect, useState } from 'react';
import { Banknote, Clock } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { formatArabicDateTime } from '../shared/rules';
import { PaymentRecord, TwoHourPaymentsSummary, UserPublic } from '../shared/types';

interface DailyRevenueResponse {
  date: string;
  cashReceived: number;
  positiveCash: number;
  refundsTotal: number;
  dropInCash: number;
  sessionsCount: number;
  dropInSessionsCount: number;
  sessionsValue: number;
  teacherShares: number | null;
  schoolShare: number | null;
  payments: PaymentRecord[];
  last7Days: Array<{ date: string; cashReceived: number; sessionsCount: number }>;
  twoHourSummary: TwoHourPaymentsSummary;
}

function getPaymentTypeLabel(p: PaymentRecord): string {
  if (p.type === 'refund' || p.amount < 0) return 'إلغاء اشتراك (استرجاع بالسالب)';
  if (p.type === 'session_dropin') return 'دفع بالحصة';
  if (p.type === 'credit_settlement') return 'تسوية كريدي';
  if (p.type === 'renewal') return 'تجديد اشتراك';
  return 'دفع عند التسجيل';
}

export function DailyRevenuePage({
  user,
  refreshTick,
  notify,
}: {
  user: UserPublic;
  refreshTick: number;
  notify: (type: 'success' | 'error', msg: string) => void;
}) {
  const isDirector = user.role === 'director';
  const [selectedDate, setSelectedDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [selectedSlotStartIso, setSelectedSlotStartIso] = useState<string | null>(null);
  const [data, setData] = useState<DailyRevenueResponse | null>(null);

  const load = useCallback(async () => {
    try {
      const slotParam = selectedSlotStartIso
        ? `&slotStartIso=${encodeURIComponent(selectedSlotStartIso)}`
        : '';
      const res = await apiRequest<DailyRevenueResponse>(
        `/api/finance/daily?date=${selectedDate}${slotParam}`
      );
      setData(res);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر تحميل مداخيل اليوم');
    }
  }, [selectedDate, selectedSlotStartIso, notify]);

  useEffect(() => {
    load();
  }, [load, refreshTick]);

  const twoHour = data?.twoHourSummary;
  const twoHourNegative = (twoHour?.totalAmount ?? 0) < 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">مداخيل وأرباح اليوم</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            مقبوضات الصندوق وأرباح المدرسة وحصص الدفع الفردي والاسترجاعات مرتبطة بكل ساعتين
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
            onChange={(e) => {
              setSelectedDate(e.target.value);
              setSelectedSlotStartIso(null);
            }}
            className="px-3.5 py-2 rounded-xl bg-white border border-blue-200 text-sm tabular-nums"
          />
        </div>
      </div>

      {/* KPIs */}
      <div
        className={`grid grid-cols-1 sm:grid-cols-2 ${
          isDirector ? 'lg:grid-cols-4' : 'lg:grid-cols-3'
        } gap-4`}
      >
        <div className="bg-white rounded-2xl border border-blue-100 p-5">
          <div className="text-xs font-semibold text-slate-500">صافي المبالغ المقبوضة</div>
          <div
            className={`text-2xl font-bold mt-1 tabular-nums ${
              (data?.cashReceived ?? 0) < 0 ? 'text-red-600' : 'text-emerald-700'
            }`}
          >
            {data ? `${data.cashReceived.toLocaleString('fr-DZ')} دج` : '—'}
          </div>
          {data && (data.refundsTotal < 0 || data.positiveCash > 0) && (
            <div className="text-[11px] text-slate-500 mt-1 tabular-nums flex flex-wrap gap-2">
              <span>مدفوع: {data.positiveCash.toLocaleString('fr-DZ')}</span>
              {data.refundsTotal < 0 && (
                <span className="text-red-600 font-bold">
                  استرجاع: {data.refundsTotal.toLocaleString('fr-DZ')}
                </span>
              )}
            </div>
          )}
        </div>

        {isDirector && (
          <div className="bg-white rounded-2xl border border-blue-100 p-5">
            <div className="text-xs font-semibold text-slate-500">أرباح المدرسة من الحصص</div>
            <div className="text-2xl font-bold text-emerald-700 mt-1 tabular-nums">
              {data && data.schoolShare !== null
                ? `${data.schoolShare.toLocaleString('fr-DZ')} دج`
                : '—'}
            </div>
            {data && data.teacherShares !== null && (
              <div className="text-[11px] text-slate-500 mt-1 tabular-nums">
                حصة الأساتذة: {data.teacherShares.toLocaleString('fr-DZ')} دج
              </div>
            )}
          </div>
        )}

        <div className="bg-white rounded-2xl border border-blue-100 p-5">
          <div className="text-xs font-semibold text-slate-500">الحصص المنجزة وقيمتها</div>
          <div className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">
            {data ? `${data.sessionsValue.toLocaleString('fr-DZ')} دج` : '—'}
          </div>
          {data && (
            <div className="text-[11px] text-blue-700 font-semibold mt-1 tabular-nums">
              {data.sessionsCount} حصة منجزة
            </div>
          )}
        </div>

        <div className="bg-white rounded-2xl border border-blue-100 p-5">
          <div className="text-xs font-semibold text-slate-500">مداخيل الدفع بالحصة</div>
          <div className="text-2xl font-bold text-blue-700 mt-1 tabular-nums">
            {data ? `${data.dropInCash.toLocaleString('fr-DZ')} دج` : '—'}
          </div>
          {data && (
            <div className="text-[11px] text-slate-500 mt-1 tabular-nums">
              {data.dropInSessionsCount} حصة عبر باركود الباقة
            </div>
          )}
        </div>
      </div>

      {/* 2-Hour Windows Section */}
      {twoHour && (
        <section
          className={`bg-white rounded-2xl border p-5 space-y-4 ${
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
                  حسابات فترة الساعتين
                </h2>
                <div className="text-xs text-slate-500 flex items-center gap-1.5 tabular-nums">
                  <Clock className="w-3.5 h-3.5 text-blue-700" />
                  <span>الفترة المختارة:</span>
                  <span dir="ltr" className="font-bold text-blue-800">
                    {twoHour.periodLabel}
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
                {twoHour.totalAmount.toLocaleString('fr-DZ')} دج
              </div>
              <div className="text-xs font-semibold text-slate-500 tabular-nums">
                {twoHour.paymentsCount} عملية في هذه الفترة
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-xs">
            <div className="rounded-xl bg-emerald-50/70 border border-emerald-100 px-3 py-2.5">
              <div className="text-slate-600 font-semibold">تسجيل جديد</div>
              <div className="font-bold text-emerald-800 mt-1 tabular-nums">
                {twoHour.byType.registration.toLocaleString('fr-DZ')} دج
              </div>
            </div>
            <div className="rounded-xl bg-amber-50/70 border border-amber-100 px-3 py-2.5">
              <div className="text-slate-600 font-semibold">تسوية كريدي</div>
              <div className="font-bold text-amber-800 mt-1 tabular-nums">
                {twoHour.byType.credit_settlement.toLocaleString('fr-DZ')} دج
              </div>
            </div>
            <div className="rounded-xl bg-blue-50/70 border border-blue-100 px-3 py-2.5">
              <div className="text-slate-600 font-semibold">تجديد اشتراك</div>
              <div className="font-bold text-blue-800 mt-1 tabular-nums">
                {twoHour.byType.renewal.toLocaleString('fr-DZ')} دج
              </div>
            </div>
            <div className="rounded-xl bg-teal-50/70 border border-teal-200 px-3 py-2.5">
              <div className="text-slate-600 font-semibold">دفع بالحصة</div>
              <div className="font-bold text-teal-800 mt-1 tabular-nums">
                {twoHour.byType.session_dropin.toLocaleString('fr-DZ')} دج
              </div>
            </div>
            <div className="rounded-xl bg-red-50/70 border border-red-200 px-3 py-2.5">
              <div className="text-red-700 font-semibold">استرجاع إلغاء (سالب)</div>
              <div className="font-bold text-red-700 mt-1 tabular-nums">
                {twoHour.byType.refund.toLocaleString('fr-DZ')} دج
              </div>
            </div>
          </div>

          {twoHour.todaySlots.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {twoHour.todaySlots.map((slot) => {
                const active = slot.periodLabel === twoHour.periodLabel;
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

          {twoHour.payments.length > 0 && (
            <div className="divide-y divide-slate-100 border-t border-slate-100 pt-2">
              {twoHour.payments.map((p) => {
                const isRefund = p.amount < 0 || p.type === 'refund';
                return (
                  <div key={p.id} className="py-2 flex items-center justify-between gap-3 text-xs">
                    <div>
                      <span className="font-bold text-slate-900">{p.studentName}</span>
                      <span className="mx-1.5 text-slate-400">·</span>
                      <span className="text-slate-600">{p.subjectName}</span>
                      {p.packageName && (
                        <span className="text-slate-400 mr-1">({p.packageName})</span>
                      )}
                      <span
                        className={`mr-1.5 font-bold ${
                          isRefund
                            ? 'text-red-600'
                            : p.type === 'session_dropin'
                            ? 'text-teal-700'
                            : p.type === 'credit_settlement'
                            ? 'text-amber-700'
                            : 'text-blue-700'
                        }`}
                      >
                        ({getPaymentTypeLabel(p)})
                      </span>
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

      {/* Last 7 Days */}
      <section className="bg-white rounded-2xl border border-blue-100 p-5">
        <h2 className="font-display text-lg font-bold text-slate-900 mb-3">آخر 7 أيام</h2>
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
                <div
                  className={`font-bold text-sm mt-1 tabular-nums ${
                    !active && d.cashReceived < 0 ? 'text-red-600' : ''
                  }`}
                >
                  {d.cashReceived} دج
                </div>
                <div className={`text-xs mt-0.5 tabular-nums ${active ? 'text-blue-100' : 'text-slate-500'}`}>
                  {d.sessionsCount} حصة
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* All Daily Payments */}
      <section className="bg-white rounded-2xl border border-blue-100 p-5">
        <h2 className="font-display text-lg font-bold text-slate-900 mb-3">
          جميع مقبوضات واسترجاعات اليوم
        </h2>
        {!data || data.payments.length === 0 ? (
          <div className="text-sm text-slate-500 py-8 text-center">
            لا توجد عمليات مالية في هذا اليوم.
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {data.payments.map((p) => {
              const isRefund = p.amount < 0 || p.type === 'refund';
              return (
                <div key={p.id} className="py-3 flex items-center justify-between gap-3 text-sm">
                  <div>
                    <div className="font-semibold text-slate-900">
                      {p.studentName} — {p.subjectName}{' '}
                      <span
                        className={`text-xs font-bold ${
                          isRefund
                            ? 'text-red-600'
                            : p.type === 'session_dropin'
                            ? 'text-teal-700'
                            : p.type === 'credit_settlement'
                            ? 'text-amber-700'
                            : 'text-blue-700'
                        }`}
                      >
                        ({getPaymentTypeLabel(p)})
                      </span>
                    </div>
                    <div className="text-xs text-slate-500 tabular-nums">
                      {formatArabicDateTime(p.paidAt)}
                    </div>
                  </div>
                  <div
                    className={`font-bold tabular-nums ${
                      isRefund ? 'text-red-600' : 'text-emerald-700'
                    }`}
                  >
                    {p.amount.toLocaleString('fr-DZ')} دج
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
