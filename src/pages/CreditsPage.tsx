import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { RotateCcw, Search } from 'lucide-react';
import { apiRequest, enqueueOfflineMutation, isNetworkError } from '../lib/api';
import { formatArabicDateTime } from '../shared/rules';
import { PaymentRecord } from '../shared/types';

interface DebtRow {
  subscriptionId: number;
  studentId: number;
  studentName: string;
  parentPhone: string;
  subjectName: string;
  price: number;
  paidAmount: number;
  credit: number;
}

interface CreditsResponse {
  debts: DebtRow[];
  totalCount: number;
  totalAmount: number;
  recentSettlements: PaymentRecord[];
}

export function CreditsPage({
  refreshTick,
  isOffline,
  onOfflineQueueChange,
  notify,
}: {
  refreshTick: number;
  isOffline: boolean;
  onOfflineQueueChange: () => void;
  notify: (type: 'success' | 'error', msg: string) => void;
}) {
  const [data, setData] = useState<CreditsResponse>({
    debts: [],
    totalCount: 0,
    totalAmount: 0,
    recentSettlements: [],
  });
  const [search, setSearch] = useState('');
  const [settleTarget, setSettleTarget] = useState<DebtRow | null>(null);
  const [settleAmount, setSettleAmount] = useState('');
  const [undoTarget, setUndoTarget] = useState<PaymentRecord | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await apiRequest<CreditsResponse>('/api/credits');
      setData(res);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر تحميل قائمة الكريدي');
    }
  }, [notify]);

  useEffect(() => {
    load();
  }, [load, refreshTick]);

  const filteredDebts = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return data.debts;
    return data.debts.filter((d) => d.studentName.toLowerCase().includes(q));
  }, [data.debts, search]);

  const handleSettle = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settleTarget) return;
    const payload = {
      subscriptionId: settleTarget.subscriptionId,
      amount: Number(settleAmount),
    };

    if (isOffline || !navigator.onLine) {
      enqueueOfflineMutation({
        id: crypto.randomUUID(),
        path: '/api/credits/settle',
        method: 'POST',
        body: payload,
        label: `تسوية كريدي (${settleTarget.studentName})`,
        queuedAt: new Date().toISOString(),
      });
      onOfflineQueueChange();
      setSettleTarget(null);
      notify('success', 'تم حفظ التسوية محلياً وسيتم إرسالها تلقائياً عند عودة الاتصال');
      return;
    }

    setBusy(true);
    try {
      await apiRequest('/api/credits/settle', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      notify('success', 'تم تسجيل التسوية بنجاح');
      setSettleTarget(null);
      await load();
    } catch (err) {
      if (isNetworkError(err)) {
        enqueueOfflineMutation({
          id: crypto.randomUUID(),
          path: '/api/credits/settle',
          method: 'POST',
          body: payload,
          label: `تسوية كريدي (${settleTarget.studentName})`,
          queuedAt: new Date().toISOString(),
        });
        onOfflineQueueChange();
        setSettleTarget(null);
        notify('success', 'انقطع الاتصال — حُفظت التسوية محلياً وستُرسل تلقائياً');
      } else {
        notify('error', err instanceof Error ? err.message : 'تعذر تسجيل التسوية');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmUndo = async () => {
    if (!undoTarget) return;
    setBusy(true);
    try {
      await apiRequest('/api/credits/undo', {
        method: 'POST',
        body: JSON.stringify({ paymentId: undoTarget.id }),
      });
      notify('success', 'تم التراجع عن التسوية وإرجاع الكريدي');
      setUndoTarget(null);
      await load();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر التراجع عن التسوية');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-slate-900">الكريدي</h1>
        <p className="text-sm text-slate-500 mt-0.5">
          التلاميذ الذين لديهم مبالغ غير مدفوعة · الكريدي يخص المدرسة فقط ومستحقات الأساتذة خالصة في كل الأحوال
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="bg-white rounded-2xl border border-blue-100 p-5">
          <div className="text-xs font-semibold text-slate-500">عدد الديون</div>
          <div className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">
            {data.totalCount}
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-blue-100 p-5">
          <div className="text-xs font-semibold text-slate-500">المجموع</div>
          <div className="text-2xl font-bold text-red-600 mt-1 tabular-nums">
            {data.totalAmount.toLocaleString('fr-DZ')} دج
          </div>
        </div>
      </div>

      <div className="relative max-w-md">
        <Search className="w-5 h-5 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="بحث باسم التلميذ"
          className="w-full pr-11 pl-4 py-2.5 rounded-xl bg-white border border-blue-200 focus:outline-none focus:ring-2 focus:ring-blue-600 text-sm"
        />
      </div>

      <section className="bg-white rounded-2xl border border-blue-100 p-5 shadow-[0_2px_12px_-4px_rgba(29,78,216,0.08)]">
        {filteredDebts.length === 0 ? (
          <div className="py-10 text-center text-base font-semibold text-emerald-700">
            لا توجد ديون 🎉
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-right">
              <thead className="text-xs text-slate-500 border-b border-slate-100">
                <tr>
                  <th className="py-2.5 px-3">التلميذ</th>
                  <th className="py-2.5 px-3">الهاتف</th>
                  <th className="py-2.5 px-3">المادة</th>
                  <th className="py-2.5 px-3">السعر</th>
                  <th className="py-2.5 px-3">المدفوع</th>
                  <th className="py-2.5 px-3">الكريدي</th>
                  <th className="py-2.5 px-3">إجراء</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredDebts.map((d) => (
                  <tr key={d.subscriptionId} className="hover:bg-blue-50/40">
                    <td className="py-2.5 px-3 font-semibold text-slate-900">{d.studentName}</td>
                    <td className="py-2.5 px-3 tabular-nums" dir="ltr">
                      {d.parentPhone}
                    </td>
                    <td className="py-2.5 px-3">{d.subjectName}</td>
                    <td className="py-2.5 px-3 tabular-nums">{d.price} دج</td>
                    <td className="py-2.5 px-3 tabular-nums text-emerald-700">{d.paidAmount} دج</td>
                    <td className="py-2.5 px-3 tabular-nums font-bold text-red-600">
                      {d.credit} دج
                    </td>
                    <td className="py-2.5 px-3">
                      <button
                        type="button"
                        onClick={() => {
                          setSettleTarget(d);
                          setSettleAmount(String(d.credit));
                        }}
                        className="px-3 py-1.5 rounded-lg bg-[#1d4ed8] hover:bg-blue-800 text-white text-xs font-semibold"
                      >
                        تسوية
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="bg-white rounded-2xl border border-blue-100 p-5 shadow-[0_2px_12px_-4px_rgba(29,78,216,0.08)]">
        <h2 className="font-display text-lg font-bold text-slate-900 mb-3">
          آخر التسويات (يمكن التراجع عن الخاطئة)
        </h2>
        {data.recentSettlements.length === 0 ? (
          <div className="text-sm text-slate-500 py-6 text-center">لا توجد تسويات حديثة</div>
        ) : (
          <div className="divide-y divide-slate-100">
            {data.recentSettlements.map((p) => (
              <div key={p.id} className="py-2.5 flex items-center justify-between gap-3 text-sm">
                <div>
                  <div className="font-semibold text-slate-900">
                    {p.studentName} — {p.subjectName}
                  </div>
                  <div className="text-xs text-slate-500 tabular-nums">
                    {formatArabicDateTime(p.paidAt)}
                  </div>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  <span className="font-bold text-emerald-700 tabular-nums">{p.amount} دج</span>
                  <button
                    type="button"
                    onClick={() => setUndoTarget(p)}
                    className="px-3 py-1.5 rounded-lg border border-red-200 text-red-700 hover:bg-red-50 text-xs font-semibold flex items-center gap-1"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>رجوع</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Settle Modal */}
      {settleTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSettle}
            className="bg-white rounded-2xl border border-blue-100 max-w-sm w-full p-6 space-y-4 shadow-xl"
          >
            <h2 className="font-display text-lg font-bold text-slate-900">تسوية الكريدي</h2>
            <p className="text-sm text-slate-600">
              {settleTarget.studentName} — {settleTarget.subjectName} (المتبقي:{' '}
              <strong className="tabular-nums">{settleTarget.credit} دج</strong>)
            </p>
            <div>
              <label htmlFor="settle-amt" className="block text-sm font-semibold text-slate-700 mb-1.5">
                المبلغ المدفوع (دج)
              </label>
              <input
                id="settle-amt"
                type="number"
                min={1}
                max={settleTarget.credit}
                value={settleAmount}
                onChange={(e) => setSettleAmount(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-blue-200 text-sm tabular-nums"
                required
              />
            </div>
            <div className="flex gap-2">
              <button
                type="submit"
                disabled={busy}
                className="flex-1 py-2.5 rounded-xl bg-[#1d4ed8] hover:bg-blue-800 text-white font-semibold text-sm"
              >
                تأكيد
              </button>
              <button
                type="button"
                onClick={() => setSettleTarget(null)}
                className="py-2.5 px-4 rounded-xl border border-slate-200 text-slate-700 font-semibold text-sm"
              >
                إلغاء
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Undo Confirm Modal */}
      {undoTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-blue-100 max-w-sm w-full p-6 space-y-4 shadow-xl">
            <h2 className="font-display text-lg font-bold text-slate-900">
              التراجع عن هذه التسوية وإرجاع الكريدي؟
            </h2>
            <p className="text-sm text-slate-600">
              {undoTarget.studentName} — {undoTarget.amount} دج
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={handleConfirmUndo}
                className="flex-1 py-2.5 rounded-xl bg-red-600 hover:bg-red-700 text-white font-semibold text-sm"
              >
                تأكيد التراجع
              </button>
              <button
                type="button"
                onClick={() => setUndoTarget(null)}
                className="py-2.5 px-4 rounded-xl border border-slate-200 text-slate-700 font-semibold text-sm"
              >
                إلغاء
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
