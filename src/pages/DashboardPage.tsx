import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  BadgeCheck,
  Banknote,
  CalendarCheck2,
  CheckCircle,
  ClipboardList,
  CreditCard,
  ExternalLink,
  QrCode,
  RefreshCw,
  Send,
  TrendingUp,
  Undo2,
  UserPlus,
  Users,
} from 'lucide-react';
import { PageKey } from '../components/AppLayout';
import { apiRequest, openWhatsAppProtocol } from '../lib/api';
import { buildWhatsAppDesktopUrl, formatArabicDateTime } from '../shared/rules';
import {
  AttendanceRecord,
  MessageQueueItem,
  TwoHourPaymentsSummary,
  UserPublic,
} from '../shared/types';

interface DashboardData {
  studentCount: number;
  todayAttendanceCount: number;
  totalCredit: number;
  expiredSubscriptionsCount: number;
  recentAttendances: AttendanceRecord[];
  pendingMessagesCount: number;
  todayStats: {
    todayAttendanceCount: number;
    todayDropInCount: number;
    cashReceived: number;
    positiveCash: number;
    refundsTotal: number;
    dropInCash: number;
    sessionsValue: number;
    teacherShares: number | null;
    schoolProfit: number | null;
  };
  twoHourPayments: {
    periodLabel: string;
    totalAmount: number;
    paymentsCount: number;
    byType: TwoHourPaymentsSummary['byType'];
  };
  finance: {
    sessionsRevenue: number;
    cashCollected: number;
    teacherShares: number;
    unpaidTeacherShares: number;
    schoolProfit: number;
  } | null;
}

interface DashboardPageProps {
  user: UserPublic;
  refreshTick: number;
  onNavigate: (page: PageKey) => void;
  notify: (type: 'success' | 'error', msg: string) => void;
}

export function DashboardPage({ user, refreshTick, onNavigate, notify }: DashboardPageProps) {
  const [data, setData] = useState<DashboardData | null>(null);
  const [messages, setMessages] = useState<MessageQueueItem[]>([]);
  const [msgFilter, setMsgFilter] = useState<'pending' | 'all'>('pending');
  const [waStatus, setWaStatus] = useState<'disconnected' | 'connecting' | 'qr' | 'connected'>(
    'disconnected'
  );
  const [waAutoSend, setWaAutoSend] = useState(true);
  const [waIntervalSec, setWaIntervalSec] = useState(12);
  const [waLastError, setWaLastError] = useState<string | null>(null);
  const [sendingId, setSendingId] = useState<number | null>(null);
  const [batchWaBusy, setBatchWaBusy] = useState(false);
  const [confirmUndoId, setConfirmUndoId] = useState<number | null>(null);
  const [undoBusyId, setUndoBusyId] = useState<number | null>(null);

  const waConnected = waStatus === 'connected';
  const isDirector = user.role === 'director';

  const loadData = useCallback(async () => {
    try {
      const [dash, msgs, wa] = await Promise.all([
        apiRequest<DashboardData>('/api/dashboard'),
        apiRequest<MessageQueueItem[]>(
          msgFilter === 'pending' ? '/api/messages?status=pending' : '/api/messages'
        ),
        apiRequest<{
          status: 'disconnected' | 'connecting' | 'qr' | 'connected';
          autoSendEnabled: boolean;
          intervalSeconds?: number;
          lastError?: string | null;
        }>('/api/whatsapp/status'),
      ]);
      setData(dash);
      setMessages(msgs);
      setWaStatus(wa.status);
      setWaAutoSend(wa.autoSendEnabled);
      setWaIntervalSec(wa.intervalSeconds ?? 12);
      setWaLastError(wa.lastError ?? null);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر تحميل لوحة التحكم');
    }
  }, [msgFilter, notify]);

  useEffect(() => {
    loadData();
  }, [loadData, refreshTick]);

  const handleSendViaAutoWa = async (msgId: number) => {
    setSendingId(msgId);
    try {
      await apiRequest(`/api/whatsapp/send/${msgId}`, { method: 'POST' });
      await loadData();
      notify('success', 'تم إرسال الرسالة عبر واتساب التلقائي');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر إرسال الرسالة');
    } finally {
      setSendingId(null);
    }
  };

  const handleSendAllPending = async () => {
    setBatchWaBusy(true);
    try {
      const res = await apiRequest<{ pendingCount: number }>('/api/whatsapp/send-all', {
        method: 'POST',
      });
      if (res.pendingCount === 0) {
        notify('success', 'لا توجد رسائل معلقة حالياً');
      } else {
        notify('success', `جارٍ الإرسال التلقائي لـ ${res.pendingCount} رسالة في الخلفية`);
      }
      await loadData();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر إرسال الرسائل المعلقة');
    } finally {
      setBatchWaBusy(false);
    }
  };

  const handleRetryFailedMessages = async () => {
    setBatchWaBusy(true);
    try {
      const res = await apiRequest<{ requeued: number }>('/api/whatsapp/retry-failed', {
        method: 'POST',
      });
      if (res.requeued === 0) {
        notify('success', 'لا توجد رسائل فاشلة لإعادة إرسالها');
      } else {
        notify('success', `تمت إعادة ${res.requeued} رسالة إلى طابور الإرسال التلقائي`);
      }
      await loadData();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر إعادة المحاولة');
    } finally {
      setBatchWaBusy(false);
    }
  };

  const handleEnableAutoSend = async () => {
    setBatchWaBusy(true);
    try {
      await apiRequest('/api/whatsapp/config', {
        method: 'POST',
        body: JSON.stringify({ autoSendEnabled: true, intervalSeconds: waIntervalSec }),
      });
      notify('success', 'تم تفعيل الإرسال التلقائي للرسائل');
      await loadData();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر تفعيل الإرسال التلقائي');
    } finally {
      setBatchWaBusy(false);
    }
  };

  const handleUpdateMessage = async (msg: MessageQueueItem, status: 'simulated' | 'opened') => {
    if (status === 'opened') {
      const url = buildWhatsAppDesktopUrl(msg.parentPhone, msg.body);
      openWhatsAppProtocol(url);
    }
    try {
      await apiRequest(`/api/messages/${msg.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      await loadData();
      notify('success', status === 'simulated' ? 'تمت محاكاة الإرسال' : 'تم فتح المحادثة في واتساب');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر تحديث حالة الرسالة');
    }
  };

  const handleUndoAttendance = async (attendanceId: number) => {
    setUndoBusyId(attendanceId);
    try {
      await apiRequest(`/api/attendances/${attendanceId}/undo`, { method: 'POST' });
      setConfirmUndoId(null);
      notify('success', 'تم التراجع عن تسجيل الحضور وإرجاع الحصة للرصيد');
      await loadData();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر التراجع عن الحضور');
    } finally {
      setUndoBusyId(null);
    }
  };

  const twoHourNegative = (data?.twoHourPayments.totalAmount ?? 0) < 0;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-slate-900">لوحة التحكم</h1>
        <p className="text-sm text-slate-500 mt-0.5">نظرة عامة على نشاط المؤسسة وأرباح اليوم</p>
      </div>

      {/* Row 1 KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl border border-blue-100 p-5 shadow-[0_2px_12px_-4px_rgba(29,78,216,0.08)]">
          <div className="text-xs font-semibold text-slate-500">عدد التلاميذ</div>
          <div className="text-2xl font-bold text-slate-900 mt-1.5 tabular-nums">
            {data?.studentCount ?? '—'}
          </div>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('today_attendance')}
          className="text-right bg-white rounded-2xl border border-blue-100 hover:border-blue-400 hover:bg-blue-50/40 transition-colors p-5 shadow-[0_2px_12px_-4px_rgba(29,78,216,0.08)]"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-500">حضور اليوم</span>
            <span className="text-[11px] font-bold text-blue-700">الإحصائيات والكل ←</span>
          </div>
          <div className="text-2xl font-bold text-blue-700 mt-1.5 tabular-nums">
            {data?.todayAttendanceCount ?? '—'}
          </div>
        </button>
        <div className="bg-white rounded-2xl border border-blue-100 p-5 shadow-[0_2px_12px_-4px_rgba(29,78,216,0.08)]">
          <div className="text-xs font-semibold text-slate-500">مجموع الكريدي</div>
          <div className="text-2xl font-bold text-red-600 mt-1.5 tabular-nums">
            {data ? `${data.totalCredit.toLocaleString('fr-DZ')} دج` : '—'}
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-blue-100 p-5 shadow-[0_2px_12px_-4px_rgba(29,78,216,0.08)]">
          <div className="text-xs font-semibold text-slate-500">اشتراكات منتهية</div>
          <div className="text-2xl font-bold text-amber-600 mt-1.5 tabular-nums">
            {data?.expiredSubscriptionsCount ?? '—'}
          </div>
        </div>
      </div>

      {/* Today's Cash & Daily Stats Strip */}
      {data?.todayStats && (
        <div
          className={`grid grid-cols-1 sm:grid-cols-2 ${
            user.role === 'director' && data.todayStats.schoolProfit !== null
              ? 'lg:grid-cols-4'
              : 'lg:grid-cols-3'
          } gap-4`}
        >
          <button
            type="button"
            onClick={() => onNavigate('daily_revenue')}
            className="text-right bg-white rounded-2xl border border-emerald-200 hover:border-emerald-400 hover:bg-emerald-50/30 transition-colors p-5 shadow-[0_2px_12px_-4px_rgba(16,185,129,0.1)]"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-500">صافي مقبوضات اليوم</span>
              <span className="text-[11px] font-bold text-emerald-700">التفاصيل ←</span>
            </div>
            <div
              className={`text-2xl font-bold mt-1.5 tabular-nums ${
                data.todayStats.cashReceived < 0 ? 'text-red-600' : 'text-emerald-700'
              }`}
            >
              {data.todayStats.cashReceived.toLocaleString('fr-DZ')} دج
            </div>
            {data.todayStats.refundsTotal < 0 && (
              <div className="text-[11px] font-bold text-red-600 mt-1 tabular-nums">
                استرجاعات بالسالب: {data.todayStats.refundsTotal.toLocaleString('fr-DZ')} دج
              </div>
            )}
          </button>

          {user.role === 'director' &&
            data.todayStats.schoolProfit !== null &&
            data.todayStats.teacherShares !== null && (
              <button
                type="button"
                onClick={() => onNavigate('daily_revenue')}
                className="text-right bg-white rounded-2xl border border-blue-100 hover:border-blue-400 hover:bg-blue-50/30 transition-colors p-5 shadow-[0_2px_12px_-4px_rgba(29,78,216,0.08)]"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-500">أرباح المدرسة اليوم</span>
                  <TrendingUp className="w-4 h-4 text-emerald-600" />
                </div>
                <div className="text-2xl font-bold text-emerald-700 mt-1.5 tabular-nums">
                  {data.todayStats.schoolProfit.toLocaleString('fr-DZ')} دج
                </div>
                <div className="text-[11px] text-slate-500 mt-1 tabular-nums">
                  حصة الأساتذة اليوم: {data.todayStats.teacherShares.toLocaleString('fr-DZ')} دج
                </div>
              </button>
            )}

          <button
            type="button"
            onClick={() => onNavigate('today_attendance')}
            className="text-right bg-white rounded-2xl border border-blue-100 hover:border-blue-400 hover:bg-blue-50/30 transition-colors p-5 shadow-[0_2px_12px_-4px_rgba(29,78,216,0.08)]"
          >
            <div className="text-xs font-semibold text-slate-500">قيمة الحصص المنجزة اليوم</div>
            <div className="text-2xl font-bold text-slate-900 mt-1.5 tabular-nums">
              {data.todayStats.sessionsValue.toLocaleString('fr-DZ')} دج
            </div>
            <div className="text-[11px] text-slate-500 mt-1 tabular-nums">
              إجمالي الحصص اليوم: {data.todayStats.todayAttendanceCount}
            </div>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('daily_revenue')}
            className="text-right bg-white rounded-2xl border border-blue-100 hover:border-blue-400 hover:bg-blue-50/30 transition-colors p-5 shadow-[0_2px_12px_-4px_rgba(29,78,216,0.08)]"
          >
            <div className="text-xs font-semibold text-slate-500">مداخيل الدفع بالحصة اليوم</div>
            <div className="text-2xl font-bold text-blue-700 mt-1.5 tabular-nums">
              {data.todayStats.dropInCash.toLocaleString('fr-DZ')} دج
            </div>
            <div className="text-[11px] text-slate-500 mt-1 tabular-nums">
              عدد الحصص الفردية: {data.todayStats.todayDropInCount}
            </div>
          </button>
        </div>
      )}

      {/* 2-Hour Payments Summary (Visible to both Observer & Director) */}
      {data?.twoHourPayments && (
        <button
          type="button"
          onClick={() => onNavigate('daily_revenue')}
          className={`w-full text-right bg-white rounded-2xl border hover:bg-emerald-50/30 transition-colors p-5 shadow-[0_2px_12px_-4px_rgba(16,185,129,0.1)] flex flex-wrap items-center justify-between gap-4 ${
            twoHourNegative
              ? 'border-red-300 hover:border-red-400'
              : 'border-emerald-200 hover:border-emerald-400'
          }`}
        >
          <div className="flex items-center gap-3.5">
            <div
              className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 ${
                twoHourNegative ? 'bg-red-100 text-red-700' : 'bg-emerald-100 text-emerald-700'
              }`}
            >
              <Banknote className="w-6 h-6" />
            </div>
            <div>
              <div className="text-xs font-semibold text-slate-500 flex items-center gap-2">
                <span>إجمالي مدفوعات الساعتين</span>
                <span className="text-blue-700 font-bold tabular-nums" dir="ltr">
                  ({data.twoHourPayments.periodLabel})
                </span>
              </div>
              <div
                className={`text-2xl font-bold mt-0.5 tabular-nums ${
                  twoHourNegative ? 'text-red-600' : 'text-emerald-700'
                }`}
              >
                {data.twoHourPayments.totalAmount.toLocaleString('fr-DZ')} دج
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-xs font-bold">
            {data.twoHourPayments.byType?.session_dropin > 0 && (
              <span className="px-2.5 py-1 rounded-lg bg-blue-50 text-blue-800 border border-blue-200 tabular-nums">
                بالحصة: +{data.twoHourPayments.byType.session_dropin.toLocaleString('fr-DZ')} دج
              </span>
            )}
            {data.twoHourPayments.byType?.refund < 0 && (
              <span className="px-2.5 py-1 rounded-lg bg-red-50 text-red-700 border border-red-200 tabular-nums">
                استرجاع: {data.twoHourPayments.byType.refund.toLocaleString('fr-DZ')} دج
              </span>
            )}
            <span className="text-slate-600 tabular-nums">
              عدد العمليات: {data.twoHourPayments.paymentsCount}
            </span>
            <span className="text-emerald-700">توزيع الساعتين والأرباح ←</span>
          </div>
        </button>
      )}

      {/* Director Global Totals */}
      {user.role === 'director' && data?.finance && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-white rounded-2xl border border-blue-100 p-5 shadow-[0_2px_12px_-4px_rgba(29,78,216,0.08)]">
            <div className="text-xs font-semibold text-slate-500">إجمالي دخل الحصص المنجزة</div>
            <div className="text-2xl font-bold text-slate-900 mt-1.5 tabular-nums">
              {data.finance.sessionsRevenue.toLocaleString('fr-DZ')} دج
            </div>
          </div>
          <div className="bg-white rounded-2xl border border-blue-100 p-5 shadow-[0_2px_12px_-4px_rgba(29,78,216,0.08)]">
            <div className="text-xs font-semibold text-slate-500">إجمالي المحصّل نقدا</div>
            <div className="text-2xl font-bold text-emerald-700 mt-1.5 tabular-nums">
              {data.finance.cashCollected.toLocaleString('fr-DZ')} دج
            </div>
          </div>
          <div className="bg-white rounded-2xl border border-blue-100 p-5 shadow-[0_2px_12px_-4px_rgba(29,78,216,0.08)]">
            <div className="text-xs font-semibold text-slate-500">إجمالي مستحقات الأساتذة</div>
            <div className="text-2xl font-bold text-blue-700 mt-1.5 tabular-nums">
              {data.finance.teacherShares.toLocaleString('fr-DZ')} دج
            </div>
          </div>
          <div className="bg-white rounded-2xl border border-blue-100 p-5 shadow-[0_2px_12px_-4px_rgba(29,78,216,0.08)]">
            <div className="text-xs font-semibold text-slate-500">إجمالي ربح المؤسسة</div>
            <div className="text-2xl font-bold text-emerald-700 mt-1.5 tabular-nums">
              {data.finance.schoolProfit.toLocaleString('fr-DZ')} دج
            </div>
          </div>
        </div>
      )}

      {/* Two columns: Recent Attendances & Quick Actions */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="bg-white rounded-2xl border border-blue-100 p-5 shadow-[0_2px_12px_-4px_rgba(29,78,216,0.08)]">
          <div className="flex items-center justify-between gap-2 mb-4">
            <h2 className="font-display text-lg font-bold text-slate-900">آخر عمليات الحضور</h2>
            <button
              type="button"
              onClick={() => onNavigate('today_attendance')}
              className="text-xs font-bold text-blue-700 hover:underline"
            >
              عرض حضور اليوم والإحصائيات
            </button>
          </div>
          {!data || data.recentAttendances.length === 0 ? (
            <div className="text-sm text-slate-500 py-8 text-center">لا يوجد</div>
          ) : (
            <div className="divide-y divide-slate-100">
              {data.recentAttendances.map((a) => (
                <div key={a.id} className="py-2.5 flex items-center justify-between gap-3 text-sm">
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-900 flex items-center gap-2 truncate">
                      <span className="truncate">{a.studentName}</span>
                      {a.isDropIn && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 font-bold shrink-0">
                          دفع بالحصة
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-slate-500 truncate">{a.subjectName}</div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <div className="text-xs text-slate-500 tabular-nums">
                      {formatArabicDateTime(a.attendedAt)}
                    </div>
                    {a.teacherPayoutId === null &&
                      (confirmUndoId === a.id ? (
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
                            onClick={() => setConfirmUndoId(null)}
                            className="px-2 py-1 rounded-lg border border-slate-200 text-slate-600 text-[11px] font-semibold"
                          >
                            إلغاء
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmUndoId(a.id)}
                          title="تراجع عن الدخول"
                          className="px-2 py-1 rounded-lg text-red-600 hover:bg-red-50 border border-red-100 text-[11px] font-semibold flex items-center gap-1"
                        >
                          <Undo2 className="w-3 h-3" />
                          <span>تراجع</span>
                        </button>
                      ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="bg-white rounded-2xl border border-blue-100 p-5 shadow-[0_2px_12px_-4px_rgba(29,78,216,0.08)]">
          <h2 className="font-display text-lg font-bold text-slate-900 mb-4">إجراءات سريعة</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => onNavigate('scanner')}
              className="flex items-center gap-3 px-4 py-3.5 rounded-xl bg-[#1d4ed8] hover:bg-blue-800 text-white font-semibold text-sm transition-colors"
            >
              <QrCode className="w-5 h-5 shrink-0" />
              <span>فتح ماسح الحضور</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('register')}
              className="flex items-center gap-3 px-4 py-3.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-900 border border-blue-200 font-semibold text-sm transition-colors"
            >
              <UserPlus className="w-5 h-5 text-blue-700 shrink-0" />
              <span>تسجيل تلميذ جديد</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('credits')}
              className="flex items-center gap-3 px-4 py-3.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-900 border border-blue-200 font-semibold text-sm transition-colors"
            >
              <CreditCard className="w-5 h-5 text-blue-700 shrink-0" />
              <span>تسوية الكريدي</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('students')}
              className="flex items-center gap-3 px-4 py-3.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-900 border border-blue-200 font-semibold text-sm transition-colors"
            >
              <Users className="w-5 h-5 text-blue-700 shrink-0" />
              <span>قائمة التلاميذ</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('today_attendance')}
              className="flex items-center gap-3 px-4 py-3.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-900 border border-blue-200 font-semibold text-sm transition-colors"
            >
              <CalendarCheck2 className="w-5 h-5 text-blue-700 shrink-0" />
              <span>حضور اليوم والإحصائيات</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('notes')}
              className="flex items-center gap-3 px-4 py-3.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-900 border border-blue-200 font-semibold text-sm transition-colors"
            >
              <ClipboardList className="w-5 h-5 text-blue-700 shrink-0" />
              <span>ملاحظات المراقبين (كل ساعتين)</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('staff_attendance')}
              className="flex items-center gap-3 px-4 py-3.5 rounded-xl bg-teal-50 hover:bg-teal-100 text-teal-900 border border-teal-200 font-semibold text-sm transition-colors sm:col-span-2"
            >
              <BadgeCheck className="w-5 h-5 text-teal-700 shrink-0" />
              <span>حضور وانصراف الموظفين (بالبطاقة)</span>
            </button>
          </div>
        </section>
      </div>

      {/* Message Queue Panel */}
      <section className="bg-white rounded-2xl border border-blue-100 p-5 shadow-[0_2px_12px_-4px_rgba(29,78,216,0.08)]">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="font-display text-lg font-bold text-slate-900">طابور الرسائل</h2>
            {waConnected ? (
              <span className="text-xs font-semibold text-emerald-700">
                · واتساب التلقائي متصل{' '}
                {waAutoSend ? '(الإرسال التلقائي مفعّل — بدون تدخل)' : '(الإرسال التلقائي متوقف)'}
              </span>
            ) : (
              <span className="text-xs font-semibold text-amber-700">
                · واتساب التلقائي غير متصل ({waStatus === 'connecting' ? 'جارٍ الاتصال…' : 'مفصول'})
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {waConnected && (data?.pendingMessagesCount ?? 0) > 0 && (
              <button
                type="button"
                disabled={batchWaBusy}
                onClick={handleSendAllPending}
                className="px-3 py-1.5 rounded-xl bg-[#1d4ed8] hover:bg-blue-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                <Send className="w-3.5 h-3.5" />
                <span>إرسال كل المعلقة الآن</span>
              </button>
            )}
            {messages.some((m) => m.status === 'failed') && (
              <button
                type="button"
                disabled={batchWaBusy}
                onClick={handleRetryFailedMessages}
                className="px-3 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>إعادة إرسال الفاشلة</span>
              </button>
            )}
            <div className="flex items-center gap-1 p-1 bg-blue-50 rounded-xl border border-blue-100">
              <button
                type="button"
                onClick={() => setMsgFilter('pending')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                  msgFilter === 'pending'
                    ? 'bg-white text-blue-800 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                المعلقة ({data?.pendingMessagesCount ?? 0})
              </button>
              <button
                type="button"
                onClick={() => setMsgFilter('all')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                  msgFilter === 'all'
                    ? 'bg-white text-blue-800 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                الكل
              </button>
            </div>
          </div>
        </div>

        {(!waConnected || !waAutoSend) && (
          <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-2.5 text-xs text-amber-950 font-semibold">
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <div>
                {!waConnected
                  ? waLastError ||
                    'لإرسال رسائل الأولياء تلقائياً بدون فتح واتساب والضغط على إرسال، يجب ربط حساب واتساب المدرسة مرة واحدة.'
                  : 'الإرسال التلقائي متوقف حالياً — لن تُرسل الرسائل المعلقة تلقائياً حتى يتم تفعيله.'}
              </div>
            </div>
            {isDirector && (
              <div className="flex items-center gap-2 shrink-0">
                {waConnected && !waAutoSend ? (
                  <button
                    type="button"
                    disabled={batchWaBusy}
                    onClick={handleEnableAutoSend}
                    className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold disabled:opacity-50"
                  >
                    تفعيل الإرسال التلقائي
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => onNavigate('admin_finance')}
                    className="px-3 py-1.5 rounded-lg bg-[#1d4ed8] hover:bg-blue-800 text-white text-xs font-bold"
                  >
                    ربط واتساب التلقائي الآن
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {messages.length === 0 ? (
          <div className="text-sm text-slate-500 py-8 text-center">لا توجد رسائل في الطابور حاليا.</div>
        ) : (
          <div className="divide-y divide-slate-100">
            {messages.map((m) => (
              <div
                key={m.id}
                className="py-3.5 flex flex-col md:flex-row md:items-center justify-between gap-3"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                    <span>{m.studentName}</span>
                    <span className="text-slate-400" aria-hidden="true">
                      ·
                    </span>
                    <span className="text-blue-700 tabular-nums" dir="ltr">
                      {m.parentPhone}
                    </span>
                    <span className="text-slate-400" aria-hidden="true">
                      ·
                    </span>
                    <span
                      className={`text-xs font-semibold ${
                        m.status === 'pending'
                          ? 'text-orange-600'
                          : m.status === 'sent' || m.status === 'simulated'
                          ? 'text-emerald-700'
                          : m.status === 'failed'
                          ? 'text-red-600'
                          : 'text-blue-700'
                      }`}
                    >
                      {m.status === 'pending'
                        ? 'معلقة'
                        : m.status === 'sent'
                        ? 'تم الإرسال'
                        : m.status === 'failed'
                        ? 'فشل الإرسال'
                        : m.status === 'simulated'
                        ? 'مُحاكاة'
                        : 'مفتوحة'}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 mt-1 whitespace-pre-line line-clamp-2">
                    {m.body}
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {waConnected && (m.status === 'pending' || m.status === 'failed') && (
                    <button
                      type="button"
                      disabled={sendingId === m.id}
                      onClick={() => handleSendViaAutoWa(m.id)}
                      className="px-3 py-2 rounded-xl bg-[#1d4ed8] hover:bg-blue-800 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>{sendingId === m.id ? 'جارٍ الإرسال…' : 'إرسال الآن'}</span>
                    </button>
                  )}
                  {m.status === 'pending' && (
                    <button
                      type="button"
                      onClick={() => handleUpdateMessage(m, 'simulated')}
                      className="px-3 py-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <CheckCircle className="w-3.5 h-3.5 text-emerald-600" />
                      <span>محاكاة الإرسال</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleUpdateMessage(m, 'opened')}
                    className="px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>فتح في واتساب</span>
                    <ExternalLink className="w-3 h-3" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
