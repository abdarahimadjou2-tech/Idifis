import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BadgeCheck,
  Banknote,
  CheckCircle2,
  LogOut,
  MessageCircle,
  Package,
  QrCode,
  RefreshCw,
  Search,
  Send,
  Undo2,
  User,
  XCircle,
} from 'lucide-react';
import {
  apiRequest,
  enqueueOfflineMutation,
  enqueueOfflineScan,
  isNetworkError,
  openWhatsAppProtocol,
  SCANNER_BANNER_PATH,
} from '../lib/api';
import {
  buildWhatsAppDesktopUrl,
  DEFAULT_DROPIN_SESSION_PRICE,
  formatArabicDateTime,
  formatDurationArabic,
} from '../shared/rules';
import {
  MessageQueueItem,
  MessageStatus,
  PackageItem,
  ScanOutcome,
  Student,
  Subject,
  Subscription,
} from '../shared/types';

interface ScannerPageProps {
  refreshTick: number;
  isOffline: boolean;
  onOfflineQueueChange: () => void;
  onOpenStudentProfile: (studentId: number) => void;
  notify: (type: 'success' | 'error', msg: string) => void;
}

export function ScannerPage({
  refreshTick,
  isOffline,
  onOfflineQueueChange,
  onOpenStudentProfile,
  notify,
}: ScannerPageProps) {
  const [bannerError, setBannerError] = useState(false);
  const [todayCount, setTodayCount] = useState(0);
  const [barcodeInput, setBarcodeInput] = useState('');
  const [scanning, setScanning] = useState(false);
  const [outcome, setOutcome] = useState<ScanOutcome | null>(null);

  // Scan without card (search by name)
  const [nameQuery, setNameQuery] = useState('');
  const [students, setStudents] = useState<Student[]>([]);

  // Renewal modal
  const [renewTarget, setRenewTarget] = useState<Subscription | null>(null);
  const [packages, setPackages] = useState<PackageItem[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [renewPkgId, setRenewPkgId] = useState<number>(0);
  const [renewPaid, setRenewPaid] = useState<string>('');
  const [renewBusy, setRenewBusy] = useState(false);

  // Package barcode pay-per-session prompt state
  const [dropInSessionPrice, setDropInSessionPrice] = useState<number>(DEFAULT_DROPIN_SESSION_PRICE);
  const [pkgStudentName, setPkgStudentName] = useState('');
  const [pkgSelectedStudentId, setPkgSelectedStudentId] = useState<number | null>(null);
  const [pkgSessionPrice, setPkgSessionPrice] = useState('');
  const [pkgBusy, setPkgBusy] = useState(false);

  // Undo mistaken scan
  const [confirmUndo, setConfirmUndo] = useState(false);
  const [undoBusy, setUndoBusy] = useState(false);

  // WhatsApp auto-send live status
  const [waState, setWaState] = useState<{
    status: 'disconnected' | 'connecting' | 'qr' | 'connected';
    autoSendEnabled: boolean;
    lastError: string | null;
  } | null>(null);
  const [scannedMsgStatus, setScannedMsgStatus] = useState<MessageStatus | null>(null);
  const [waSendBusy, setWaSendBusy] = useState(false);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const pkgNameInputRef = useRef<HTMLInputElement | null>(null);

  const subjectMap = useMemo(() => new Map(subjects.map((s) => [s.id, s])), [subjects]);

  const loadMeta = useCallback(async () => {
    try {
      const [dash, studs, cat, wa] = await Promise.all([
        apiRequest<{ todayAttendanceCount: number }>('/api/dashboard'),
        apiRequest<Student[]>('/api/students'),
        apiRequest<{ packages: PackageItem[]; subjects: Subject[]; dropInSessionPrice?: number }>(
          '/api/catalog'
        ),
        apiRequest<{
          status: 'disconnected' | 'connecting' | 'qr' | 'connected';
          autoSendEnabled: boolean;
          lastError: string | null;
        }>('/api/whatsapp/status').catch(() => null),
      ]);
      setTodayCount(dash.todayAttendanceCount);
      setStudents(studs);
      setPackages(cat.packages);
      setSubjects(cat.subjects);
      if (typeof cat.dropInSessionPrice === 'number' && cat.dropInSessionPrice > 0) {
        setDropInSessionPrice(cat.dropInSessionPrice);
      }
      if (wa) {
        setWaState(wa);
      }
    } catch {
      // keep existing state when offline
    }
  }, []);

  useEffect(() => {
    loadMeta();
  }, [loadMeta, refreshTick]);

  const activeScanMessageId = outcome?.status === 'success' ? outcome.message.id : null;
  const activeScanMessageInitialStatus =
    outcome?.status === 'success' ? outcome.message.status : null;

  useEffect(() => {
    if (!activeScanMessageId) {
      setScannedMsgStatus(null);
      return;
    }
    setScannedMsgStatus(activeScanMessageInitialStatus);
    apiRequest<MessageQueueItem>(`/api/messages/${activeScanMessageId}`)
      .then((m) => setScannedMsgStatus(m.status))
      .catch(() => {});
  }, [activeScanMessageId, activeScanMessageInitialStatus, refreshTick]);

  // Keep barcode input focused whenever modals are closed
  useEffect(() => {
    if (outcome?.status === 'package_session_prompt') {
      setPkgStudentName('');
      setPkgSelectedStudentId(null);
      setPkgSessionPrice(String(outcome.defaultSessionPrice));
      setTimeout(() => pkgNameInputRef.current?.focus(), 40);
      return;
    }
    if (!renewTarget && outcome?.status !== 'choose_subject') {
      inputRef.current?.focus();
    }
  }, [renewTarget, outcome]);

  const openPackagePromptLocally = useCallback(
    (pkg: PackageItem): boolean => {
      const subj = subjectMap.get(pkg.subjectId);
      if (!subj) return false;
      setOutcome({
        status: 'package_session_prompt',
        pkg,
        subject: subj,
        defaultSessionPrice: dropInSessionPrice,
      });
      setBarcodeInput('');
      return true;
    },
    [subjectMap, dropInSessionPrice]
  );

  const executeScan = async (payload: {
    barcode?: string;
    studentId?: number;
    subscriptionId?: number;
  }) => {
    const cleanBarcode = payload.barcode?.trim();
    const matchedPkg = cleanBarcode
      ? packages.find((p) => p.barcode === cleanBarcode)
      : undefined;

    const mutationId = crypto.randomUUID();

    const matchedStudent = payload.studentId
      ? students.find((s) => s.id === payload.studentId)
      : cleanBarcode
      ? students.find((s) => s.cards.includes(cleanBarcode))
      : undefined;

    if (isOffline || !navigator.onLine) {
      if (matchedPkg && openPackagePromptLocally(matchedPkg)) {
        return;
      }
      enqueueOfflineScan({
        clientMutationId: mutationId,
        ...payload,
        queuedAt: new Date().toISOString(),
      });
      onOfflineQueueChange();
      setBarcodeInput('');
      notify(
        'success',
        matchedStudent
          ? `تم تسجيل (${matchedStudent.fullName}) محلياً دون إنترنت — سيُرسل تلقائياً`
          : 'تم حفظ عملية المسح محلياً وسيتم إرسالها تلقائيا عند عودة الاتصال'
      );
      inputRef.current?.focus();
      return;
    }

    setScanning(true);
    try {
      const res = await apiRequest<ScanOutcome>('/api/scan', {
        method: 'POST',
        body: JSON.stringify({ ...payload, clientMutationId: mutationId }),
      });
      setOutcome(res);
      setBarcodeInput('');
      if (res.status === 'success') {
        await loadMeta();
      }
    } catch (err) {
      if (isNetworkError(err)) {
        if (matchedPkg && openPackagePromptLocally(matchedPkg)) {
          return;
        }
        enqueueOfflineScan({
          clientMutationId: mutationId,
          ...payload,
          queuedAt: new Date().toISOString(),
        });
        onOfflineQueueChange();
        setBarcodeInput('');
        notify(
          'success',
          matchedStudent
            ? `انقطع الاتصال — حُفظ حضور (${matchedStudent.fullName}) محلياً`
            : 'انقطع الاتصال — حُفظت العملية في الطابور المحلي'
        );
      } else {
        notify('error', err instanceof Error ? err.message : 'تعذر قراءة البطاقة');
      }
    } finally {
      setScanning(false);
    }
  };

  const handleBarcodeSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const code = barcodeInput.trim();
    if (!code) return;
    executeScan({ barcode: code });
  };

  const handleConfirmPackageSession = async (e: React.FormEvent) => {
    e.preventDefault();
    if (outcome?.status !== 'package_session_prompt') return;
    const cleanName = pkgStudentName.trim();
    const amountNum = Number(pkgSessionPrice);
    if (!cleanName) {
      notify('error', 'أدخل اسم التلميذ لتسجيل الحصة');
      return;
    }
    if (!Number.isFinite(amountNum) || amountNum <= 0) {
      notify('error', 'مبلغ الحصة يجب أن يكون أكبر من 0');
      return;
    }

    const mutationId = crypto.randomUUID();
    const body = {
      packageId: outcome.pkg.id,
      studentName: cleanName,
      studentId: pkgSelectedStudentId,
      amount: amountNum,
      clientMutationId: mutationId,
    };

    if (isOffline || !navigator.onLine) {
      enqueueOfflineMutation({
        id: mutationId,
        path: '/api/scan/package-session',
        method: 'POST',
        body,
        label: `حصة فردية (${cleanName})`,
        queuedAt: new Date().toISOString(),
      });
      onOfflineQueueChange();
      setOutcome(null);
      notify('success', `تم حفظ حصة (${cleanName}) بمبلغ ${amountNum} دج محلياً — ستُرسل تلقائياً`);
      setTimeout(() => inputRef.current?.focus(), 30);
      return;
    }

    setPkgBusy(true);
    try {
      const res = await apiRequest<Extract<ScanOutcome, { status: 'package_session_success' }>>(
        '/api/scan/package-session',
        {
          method: 'POST',
          body: JSON.stringify(body),
        }
      );
      setOutcome(res);
      notify('success', `تم تسجيل حضور ودفع حصة (${res.studentName}) بنجاح`);
      await loadMeta();
    } catch (err) {
      if (isNetworkError(err)) {
        enqueueOfflineMutation({
          id: mutationId,
          path: '/api/scan/package-session',
          method: 'POST',
          body,
          label: `حصة فردية (${cleanName})`,
          queuedAt: new Date().toISOString(),
        });
        onOfflineQueueChange();
        setOutcome(null);
        notify('success', `انقطع الاتصال — حُفظت حصة (${cleanName}) محلياً وستُرسل تلقائياً`);
      } else {
        notify('error', err instanceof Error ? err.message : 'تعذر تسجيل الحصة');
      }
    } finally {
      setPkgBusy(false);
    }
  };

  const pkgMatchingStudents = useMemo(() => {
    const q = pkgStudentName.trim().toLowerCase();
    if (!q) return [];
    return students.filter((s) => s.fullName.toLowerCase().includes(q)).slice(0, 6);
  }, [students, pkgStudentName]);

  const matchingStudents = useMemo(() => {
    const q = nameQuery.trim().toLowerCase();
    if (!q) return [];
    return students.filter((s) => s.fullName.toLowerCase().includes(q)).slice(0, 12);
  }, [students, nameQuery]);

  const subjectPackages = useMemo(() => {
    if (!renewTarget) return [];
    return packages.filter((p) => p.subjectId === renewTarget.subjectId);
  }, [packages, renewTarget]);

  const openRenewModal = (sub: Subscription) => {
    setRenewTarget(sub);
    const matching = packages.filter((p) => p.subjectId === sub.subjectId);
    if (matching.length > 0) {
      setRenewPkgId(matching[0].id);
      setRenewPaid(String(matching[0].price));
    } else {
      setRenewPkgId(0);
      setRenewPaid('0');
    }
  };

  const handleConfirmRenew = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renewTarget || !renewPkgId) return;
    setRenewBusy(true);
    try {
      await apiRequest(`/api/subscriptions/${renewTarget.id}/renew`, {
        method: 'POST',
        body: JSON.stringify({
          packageId: renewPkgId,
          paidAmount: Number(renewPaid || 0),
        }),
      });
      notify('success', 'تم تجديد الاشتراك بنجاح');
      setRenewTarget(null);
      setOutcome(null);
      await loadMeta();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر تجديد الاشتراك');
    } finally {
      setRenewBusy(false);
    }
  };

  const resetForNextScan = () => {
    setOutcome(null);
    setConfirmUndo(false);
    setBarcodeInput('');
    setTimeout(() => inputRef.current?.focus(), 30);
  };

  const handleUndoCurrentScan = async () => {
    if (!outcome) return;
    if (outcome.status === 'staff_checkin' || outcome.status === 'staff_checkout') {
      setUndoBusy(true);
      try {
        const res = await apiRequest<{ deleted: boolean; reopenedCheckIn: boolean }>(
          `/api/staff/attendance/${outcome.attendance.id}/undo`,
          {
            method: 'POST',
            body: JSON.stringify({ mode: 'auto' }),
          }
        );
        notify(
          'success',
          res.reopenedCheckIn
            ? 'تم التراجع عن تسجيل الانصراف وإبقاء الموظف متواجداً'
            : 'تم التراجع عن تسجيل دخول الموظف'
        );
        resetForNextScan();
      } catch (err) {
        notify('error', err instanceof Error ? err.message : 'تعذر التراجع عن حركة الموظف');
      } finally {
        setUndoBusy(false);
        setConfirmUndo(false);
      }
      return;
    }

    if (outcome.status !== 'success' && outcome.status !== 'package_session_success') return;
    setUndoBusy(true);
    try {
      await apiRequest(`/api/attendances/${outcome.attendance.id}/undo`, {
        method: 'POST',
      });
      notify(
        'success',
        outcome.status === 'package_session_success'
          ? 'تم التراجع عن الحصة وحذفها من المداخيل'
          : 'تم التراجع عن تسجيل الدخول وإرجاع الحصة للرصيد'
      );
      resetForNextScan();
      await loadMeta();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر التراجع عن الحضور');
    } finally {
      setUndoBusy(false);
      setConfirmUndo(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Wide Banner */}
      <div className="relative rounded-2xl overflow-hidden border border-blue-200 bg-gradient-to-l from-blue-950 via-blue-900 to-blue-800 text-white shadow-sm min-h-[170px] flex items-end">
        {!bannerError && (
          <img
            src={SCANNER_BANNER_PATH}
            alt="تلميذ يمسح بطاقته عند مدخل المدرسة"
            referrerPolicy="no-referrer"
            onError={() => setBannerError(true)}
            className="absolute inset-0 w-full h-full object-cover opacity-25"
          />
        )}
        <div className="relative z-10 w-full p-6 bg-gradient-to-t from-blue-950/90 via-blue-900/55 to-transparent flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl md:text-3xl font-bold">ماسح الحضور</h1>
            <p className="text-sm text-blue-100 mt-1">
              امسح بطاقة التلميذ أو الموظف (دخول/انصراف) أو باركود الباقة (للدفع بالحصة) — يعمل تلقائياً وبسرعة
            </p>
          </div>
          <div className="bg-white/15 backdrop-blur-sm border border-white/25 rounded-xl px-4 py-2.5 text-center shrink-0">
            <div className="text-xs text-blue-100">حضور اليوم</div>
            <div className="text-2xl font-bold tabular-nums">{todayCount}</div>
          </div>
        </div>
      </div>

      {/* Main Scan Input Card */}
      <section className="bg-white rounded-2xl border border-blue-100 p-6 shadow-[0_2px_12px_-4px_rgba(29,78,216,0.08)]">
        <form onSubmit={handleBarcodeSubmit} className="space-y-3">
          <div className="flex items-center justify-between">
            <label htmlFor="scanner-barcode-input" className="text-sm font-bold text-slate-800">
              قارئ الباركود
            </label>
            <span
              className={`text-xs font-bold ${scanning ? 'text-amber-600' : 'text-emerald-700'}`}
            >
              {scanning ? 'جارٍ التحقق…' : 'جاهز للمسح'}
            </span>
          </div>

          <div className="flex gap-3">
            <div className="relative flex-1">
              <QrCode className="w-6 h-6 text-blue-700 absolute right-4 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                ref={inputRef}
                id="scanner-barcode-input"
                type="text"
                autoFocus
                value={barcodeInput}
                onChange={(e) => setBarcodeInput(e.target.value)}
                placeholder="امسح بطاقة التلميذ أو الموظف أو باركود الباقة هنا ثم اضغط Enter"
                className="w-full pr-12 pl-4 py-4 rounded-xl border-2 border-blue-400 bg-blue-50/40 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-600 text-xl font-bold text-center tabular-nums"
              />
            </div>
            <button
              type="submit"
              disabled={scanning || !barcodeInput.trim()}
              className="px-6 py-4 rounded-xl bg-[#1d4ed8] hover:bg-blue-800 text-white font-bold text-sm transition-colors disabled:opacity-50 shrink-0"
            >
              تحقق
            </button>
          </div>
        </form>

        {/* Result Window */}
        {outcome &&
          outcome.status !== 'choose_subject' &&
          outcome.status !== 'package_session_prompt' && (
            <div className="mt-6">
              {outcome.status === 'success' && (
                <div className="rounded-2xl border-2 border-emerald-400 bg-emerald-50 p-6 space-y-4">
                  <div className="flex items-center gap-3 text-emerald-900">
                    <CheckCircle2 className="w-9 h-9 text-emerald-600 shrink-0" />
                    <div>
                      <h2 className="font-display text-2xl font-bold">تم تسجيل الحضور</h2>
                      <div className="text-sm text-emerald-800">
                        الحضور والرسالة محفوظان على الجهاز
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 bg-white/80 rounded-xl p-4 border border-emerald-200">
                    <div>
                      <div className="text-xs text-slate-500">التلميذ</div>
                      <div className="font-bold text-slate-900">{outcome.student.fullName}</div>
                    </div>
                    <div>
                      <div className="text-xs text-slate-500">المادة</div>
                      <div className="font-bold text-slate-900">
                        {outcome.subscription.subjectName}
                      </div>
                    </div>
                    <div>
                      <div className="text-xs text-slate-500">الوقت</div>
                      <div className="font-bold text-slate-900 tabular-nums">
                        {formatArabicDateTime(outcome.attendance.attendedAt)}
                      </div>
                    </div>
                    <div>
                      <div className="text-xs text-slate-500">الحصص المتبقية</div>
                      <div className="font-bold text-blue-700 text-lg tabular-nums">
                        {outcome.subscription.remainingSessions} من{' '}
                        {outcome.subscription.totalSessions}
                      </div>
                    </div>
                  </div>

                  {outcome.creditRemaining > 0 && (
                    <div className="rounded-xl bg-red-100 border border-red-300 px-4 py-3 text-red-900 font-bold text-sm flex items-center gap-2">
                      <AlertTriangle className="w-5 h-5 text-red-700 shrink-0" />
                      <span className="tabular-nums">
                        تنبيه: يوجد دين (كريدي) بقيمة {outcome.creditRemaining} دج
                      </span>
                    </div>
                  )}

                  {/* Live WhatsApp Auto-Send Status */}
                  <div
                    className={`rounded-xl px-4 py-2.5 border text-xs font-semibold flex flex-wrap items-center justify-between gap-2 ${
                      scannedMsgStatus === 'sent'
                        ? 'bg-emerald-100/80 border-emerald-300 text-emerald-900'
                        : scannedMsgStatus === 'failed'
                        ? 'bg-red-50 border-red-200 text-red-900'
                        : waState?.status === 'connected' && waState.autoSendEnabled
                        ? 'bg-blue-50 border-blue-200 text-blue-900'
                        : 'bg-amber-50 border-amber-200 text-amber-900'
                    }`}
                  >
                    <span>
                      {scannedMsgStatus === 'sent'
                        ? 'تم تمرير رسالة الولي تلقائياً عبر واتساب ✓'
                        : scannedMsgStatus === 'failed'
                        ? `تعذر الإرسال التلقائي عبر واتساب${waState?.lastError ? `: ${waState.lastError}` : ''}`
                        : waState?.status === 'connected' && waState.autoSendEnabled
                        ? 'جارٍ تمرير رسالة الولي تلقائياً عبر واتساب في الخلفية…'
                        : waState?.status === 'connected'
                        ? 'واتساب متصل لكن الإرسال التلقائي متوقف — يمكنك إرسالها الآن بضغطة واحدة'
                        : 'واتساب التلقائي غير مربوط — لن تمر الرسالة تلقائياً بدون ربط الحساب في الإدارة والمالية'}
                    </span>
                    {waState?.status === 'connected' && scannedMsgStatus !== 'sent' && (
                      <button
                        type="button"
                        disabled={waSendBusy}
                        onClick={async () => {
                          setWaSendBusy(true);
                          try {
                            await apiRequest(`/api/whatsapp/send/${outcome.message.id}`, {
                              method: 'POST',
                            });
                            setScannedMsgStatus('sent');
                            notify('success', 'تم إرسال رسالة الولي تلقائياً عبر واتساب');
                          } catch (err) {
                            notify(
                              'error',
                              err instanceof Error ? err.message : 'تعذر إرسال الرسالة'
                            );
                          } finally {
                            setWaSendBusy(false);
                          }
                        }}
                        className="px-3 py-1 rounded-lg bg-[#1d4ed8] hover:bg-blue-800 text-white text-xs font-bold inline-flex items-center gap-1 disabled:opacity-50"
                      >
                        <Send className="w-3 h-3" />
                        <span>{waSendBusy ? 'جارٍ الإرسال…' : 'إرسال فوري عبر واتساب'}</span>
                      </button>
                    )}
                  </div>

                  <div className="flex flex-wrap gap-3 pt-1">
                    <button
                      type="button"
                      onClick={() => onOpenStudentProfile(outcome.student.id)}
                      className="px-4 py-2.5 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-800 font-semibold text-sm flex items-center gap-2"
                    >
                      <User className="w-4 h-4" />
                      <span>ملف التلميذ</span>
                    </button>
                    {scannedMsgStatus !== 'sent' && (
                      <button
                        type="button"
                        onClick={() => {
                          const url = buildWhatsAppDesktopUrl(
                            outcome.student.parentPhone,
                            outcome.message.body
                          );
                          openWhatsAppProtocol(url);
                          apiRequest(`/api/messages/${outcome.message.id}`, {
                            method: 'PATCH',
                            body: JSON.stringify({ status: 'opened' }),
                          }).catch(() => {});
                        }}
                        className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-sm flex items-center gap-2"
                      >
                        <MessageCircle className="w-4 h-4" />
                        <span>فتح في واتساب يدوياً</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={resetForNextScan}
                      className="px-4 py-2.5 rounded-xl bg-[#1d4ed8] hover:bg-blue-800 text-white font-semibold text-sm"
                    >
                      متابعة المسح
                    </button>
                    {confirmUndo ? (
                      <div className="flex items-center gap-2 bg-red-50 border border-red-200 rounded-xl px-3 py-1.5">
                        <span className="text-xs font-bold text-red-800">تأكيد التراجع؟</span>
                        <button
                          type="button"
                          disabled={undoBusy}
                          onClick={handleUndoCurrentScan}
                          className="px-3 py-1 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-bold disabled:opacity-50"
                        >
                          {undoBusy ? 'جارٍ التراجع…' : 'نعم، تراجع'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmUndo(false)}
                          className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-slate-700 text-xs font-semibold"
                        >
                          لا
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmUndo(true)}
                        className="px-4 py-2.5 rounded-xl bg-white border border-red-200 hover:bg-red-50 text-red-700 font-semibold text-sm flex items-center gap-2"
                      >
                        <Undo2 className="w-4 h-4" />
                        <span>تراجع عن الدخول</span>
                      </button>
                    )}
                  </div>
                </div>
              )}

              {outcome.status === 'package_session_success' && (
                <div className="rounded-2xl border-2 border-emerald-400 bg-emerald-50 p-6 space-y-4">
                  <div className="flex items-center gap-3 text-emerald-900">
                    <Banknote className="w-9 h-9 text-emerald-600 shrink-0" />
                    <div>
                      <h2 className="font-display text-2xl font-bold">تم تسجيل حصة (دفع فردي)</h2>
                      <div className="text-sm text-emerald-800">
                        أُضيف المبلغ والحضور مباشرة إلى أرباح اليوم وإحصائيات الساعتين
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 bg-white/80 rounded-xl p-4 border border-emerald-200">
                    <div>
                      <div className="text-xs text-slate-500">التلميذ</div>
                      <div className="font-bold text-slate-900">{outcome.studentName}</div>
                    </div>
                    <div>
                      <div className="text-xs text-slate-500">المادة والباقة</div>
                      <div className="font-bold text-slate-900">
                        {outcome.subject.name} — {outcome.pkg.name}
                      </div>
                    </div>
                    <div>
                      <div className="text-xs text-slate-500">المبلغ المدفوع</div>
                      <div className="font-bold text-emerald-700 text-lg tabular-nums">
                        {outcome.amount.toLocaleString('fr-DZ')} دج
                      </div>
                    </div>
                    <div>
                      <div className="text-xs text-slate-500">الوقت</div>
                      <div className="font-bold text-slate-900 tabular-nums">
                        {formatArabicDateTime(outcome.attendance.attendedAt)}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-3 pt-1">
                    {outcome.studentId && (
                      <button
                        type="button"
                        onClick={() => onOpenStudentProfile(outcome.studentId!)}
                        className="px-4 py-2.5 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-800 font-semibold text-sm flex items-center gap-2"
                      >
                        <User className="w-4 h-4" />
                        <span>ملف التلميذ</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={resetForNextScan}
                      className="px-4 py-2.5 rounded-xl bg-[#1d4ed8] hover:bg-blue-800 text-white font-semibold text-sm"
                    >
                      متابعة المسح
                    </button>
                    {confirmUndo ? (
                      <div className="flex items-center gap-2 bg-red-50 border border-red-200 rounded-xl px-3 py-1.5">
                        <span className="text-xs font-bold text-red-800">تأكيد التراجع؟</span>
                        <button
                          type="button"
                          disabled={undoBusy}
                          onClick={handleUndoCurrentScan}
                          className="px-3 py-1 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-bold disabled:opacity-50"
                        >
                          {undoBusy ? 'جارٍ التراجع…' : 'نعم، تراجع'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmUndo(false)}
                          className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-slate-700 text-xs font-semibold"
                        >
                          لا
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmUndo(true)}
                        className="px-4 py-2.5 rounded-xl bg-white border border-red-200 hover:bg-red-50 text-red-700 font-semibold text-sm flex items-center gap-2"
                      >
                        <Undo2 className="w-4 h-4" />
                        <span>تراجع عن الدخول</span>
                      </button>
                    )}
                  </div>
                </div>
              )}

              {outcome.status === 'depleted' && (
                <div className="rounded-2xl border-2 border-red-400 bg-red-50 p-6 space-y-4">
                  <div className="flex items-center gap-3 text-red-900">
                    <XCircle className="w-9 h-9 text-red-600 shrink-0" />
                    <div>
                      <h2 className="font-display text-2xl font-bold">انتهى رصيد الحصص</h2>
                      <p className="text-sm text-red-800">{outcome.student.fullName}</p>
                    </div>
                  </div>

                  <div className="space-y-2">
                    {outcome.subscriptions.map((sub) => (
                      <div
                        key={sub.id}
                        className="flex flex-wrap items-center justify-between gap-3 bg-white rounded-xl p-3.5 border border-red-200"
                      >
                        <div className="text-sm font-bold text-slate-900">
                          {sub.subjectName} — المتبقي: 0 / {sub.totalSessions}
                        </div>
                        <button
                          type="button"
                          onClick={() => openRenewModal(sub)}
                          className="px-4 py-2 rounded-xl bg-[#1d4ed8] hover:bg-blue-800 text-white font-semibold text-xs flex items-center gap-1.5"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                          <span>تجديد الاشتراك</span>
                        </button>
                      </div>
                    ))}
                  </div>

                  <div className="flex flex-wrap gap-3">
                    <button
                      type="button"
                      onClick={() => onOpenStudentProfile(outcome.student.id)}
                      className="px-4 py-2.5 rounded-xl bg-white border border-slate-200 text-slate-800 font-semibold text-sm"
                    >
                      ملف التلميذ
                    </button>
                    <button
                      type="button"
                      onClick={resetForNextScan}
                      className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-900 text-white font-semibold text-sm"
                    >
                      متابعة المسح
                    </button>
                  </div>
                </div>
              )}

              {outcome.status === 'not_enrolled' && (
                <div className="rounded-2xl border-2 border-amber-300 bg-amber-50 p-6 space-y-3">
                  <h2 className="font-display text-xl font-bold text-amber-950">
                    غير مسجل في هذه المادة
                  </h2>
                  <button
                    type="button"
                    onClick={resetForNextScan}
                    className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-semibold text-sm"
                  >
                    متابعة المسح
                  </button>
                </div>
              )}

              {outcome.status === 'staff_checkin' && (
                <div className="rounded-2xl border-2 border-teal-400 bg-teal-50 p-6 space-y-4">
                  <div className="flex items-center gap-3 text-teal-950">
                    <BadgeCheck className="w-9 h-9 text-teal-700 shrink-0" />
                    <div>
                      <h2 className="font-display text-2xl font-bold">تم تسجيل دخول الموظف</h2>
                      <div className="text-sm text-teal-800">بداية مناوبة عمل جديدة</div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-white/85 rounded-xl p-4 border border-teal-200">
                    <div>
                      <div className="text-xs text-slate-500">الموظف</div>
                      <div className="font-bold text-slate-900">{outcome.staff.fullName}</div>
                    </div>
                    <div>
                      <div className="text-xs text-slate-500">الوظيفة</div>
                      <div className="font-bold text-slate-900">{outcome.staff.roleTitle}</div>
                    </div>
                    <div>
                      <div className="text-xs text-slate-500">وقت الدخول</div>
                      <div className="font-bold text-emerald-700 tabular-nums">
                        {formatArabicDateTime(outcome.attendance.checkInAt)}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-3 pt-1">
                    <button
                      type="button"
                      onClick={resetForNextScan}
                      className="px-4 py-2.5 rounded-xl bg-[#1d4ed8] hover:bg-blue-800 text-white font-semibold text-sm"
                    >
                      متابعة المسح
                    </button>
                    {confirmUndo ? (
                      <div className="flex items-center gap-2 bg-red-50 border border-red-200 rounded-xl px-3 py-1.5">
                        <span className="text-xs font-bold text-red-800">تأكيد التراجع؟</span>
                        <button
                          type="button"
                          disabled={undoBusy}
                          onClick={handleUndoCurrentScan}
                          className="px-3 py-1 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-bold disabled:opacity-50"
                        >
                          {undoBusy ? 'جارٍ التراجع…' : 'نعم، تراجع'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmUndo(false)}
                          className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-slate-700 text-xs font-semibold"
                        >
                          لا
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmUndo(true)}
                        className="px-4 py-2.5 rounded-xl bg-white border border-red-200 hover:bg-red-50 text-red-700 font-semibold text-sm flex items-center gap-2"
                      >
                        <Undo2 className="w-4 h-4" />
                        <span>تراجع عن الدخول</span>
                      </button>
                    )}
                  </div>
                </div>
              )}

              {outcome.status === 'staff_checkout' && (
                <div className="rounded-2xl border-2 border-blue-400 bg-blue-50 p-6 space-y-4">
                  <div className="flex items-center gap-3 text-blue-950">
                    <LogOut className="w-9 h-9 text-blue-700 shrink-0" />
                    <div>
                      <h2 className="font-display text-2xl font-bold">تم تسجيل انصراف الموظف</h2>
                      <div className="text-sm text-blue-800">تم إغلاق المناوبة وحساب ساعات العمل</div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 bg-white/85 rounded-xl p-4 border border-blue-200">
                    <div>
                      <div className="text-xs text-slate-500">الموظف</div>
                      <div className="font-bold text-slate-900">{outcome.staff.fullName}</div>
                    </div>
                    <div>
                      <div className="text-xs text-slate-500">الوظيفة</div>
                      <div className="font-bold text-slate-900">{outcome.staff.roleTitle}</div>
                    </div>
                    <div>
                      <div className="text-xs text-slate-500">وقت الخروج</div>
                      <div className="font-bold text-blue-700 tabular-nums">
                        {outcome.attendance.checkOutAt
                          ? formatArabicDateTime(outcome.attendance.checkOutAt)
                          : '—'}
                      </div>
                    </div>
                    <div>
                      <div className="text-xs text-slate-500">مدة العمل</div>
                      <div className="font-bold text-teal-700 text-lg tabular-nums">
                        {formatDurationArabic(outcome.attendance.durationMinutes)}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-3 pt-1">
                    <button
                      type="button"
                      onClick={resetForNextScan}
                      className="px-4 py-2.5 rounded-xl bg-[#1d4ed8] hover:bg-blue-800 text-white font-semibold text-sm"
                    >
                      متابعة المسح
                    </button>
                    {confirmUndo ? (
                      <div className="flex items-center gap-2 bg-red-50 border border-red-200 rounded-xl px-3 py-1.5">
                        <span className="text-xs font-bold text-red-800">تأكيد التراجع؟</span>
                        <button
                          type="button"
                          disabled={undoBusy}
                          onClick={handleUndoCurrentScan}
                          className="px-3 py-1 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-bold disabled:opacity-50"
                        >
                          {undoBusy ? 'جارٍ التراجع…' : 'نعم، تراجع'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmUndo(false)}
                          className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-slate-700 text-xs font-semibold"
                        >
                          لا
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmUndo(true)}
                        className="px-4 py-2.5 rounded-xl bg-white border border-red-200 hover:bg-red-50 text-red-700 font-semibold text-sm flex items-center gap-2"
                      >
                        <Undo2 className="w-4 h-4" />
                        <span>تراجع عن الانصراف</span>
                      </button>
                    )}
                  </div>
                </div>
              )}

              {outcome.status === 'staff_inactive' && (
                <div className="rounded-2xl border-2 border-amber-300 bg-amber-50 p-6 space-y-3">
                  <div className="flex items-center gap-3 text-amber-950">
                    <AlertTriangle className="w-8 h-8 text-amber-600 shrink-0" />
                    <div>
                      <h2 className="font-display text-xl font-bold">
                        بطاقة الموظف موقوفة — {outcome.staff.fullName}
                      </h2>
                      <p className="text-sm text-amber-800">
                        فعّل البطاقة من صفحة «حضور الموظفين» للسماح بتسجيل الدخول والانصراف.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={resetForNextScan}
                    className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-semibold text-sm"
                  >
                    متابعة المسح
                  </button>
                </div>
              )}

              {outcome.status === 'unknown_card' && (
                <div className="rounded-2xl border-2 border-red-300 bg-red-50 p-6 space-y-3">
                  <h2 className="font-display text-xl font-bold text-red-900">بطاقة غير معروفة</h2>
                  <p className="text-sm text-red-800">
                    هذه البطاقة غير مرتبطة بأي تلميذ أو موظف أو باقة في النظام.
                  </p>
                  <button
                    type="button"
                    onClick={resetForNextScan}
                    className="px-4 py-2 rounded-xl bg-red-700 hover:bg-red-800 text-white font-semibold text-sm"
                  >
                    متابعة المسح
                  </button>
                </div>
              )}
            </div>
          )}
      </section>

      {/* Scan Without Card */}
      <section className="bg-white rounded-2xl border border-blue-100 p-6 shadow-[0_2px_12px_-4px_rgba(29,78,216,0.08)] space-y-4">
        <h2 className="font-display text-lg font-bold text-slate-900">تسجيل الحضور بدون بطاقة</h2>
        <div className="relative">
          <Search className="w-5 h-5 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={nameQuery}
            onChange={(e) => setNameQuery(e.target.value)}
            placeholder="اكتب الاسم أو اللقب"
            className="w-full pr-11 pl-4 py-2.5 rounded-xl border border-blue-200 focus:outline-none focus:ring-2 focus:ring-blue-600 text-sm"
          />
        </div>

        {nameQuery.trim() !== '' && (
          <div>
            {matchingStudents.length === 0 ? (
              <div className="text-sm text-slate-500 py-3">لا يوجد تلميذ بهذا الاسم</div>
            ) : (
              <div className="flex flex-wrap gap-2">
                {matchingStudents.map((st) => (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => executeScan({ studentId: st.id })}
                    className="px-4 py-2.5 rounded-xl bg-blue-50 hover:bg-[#1d4ed8] hover:text-white text-blue-900 border border-blue-200 font-semibold text-sm transition-colors"
                  >
                    {st.fullName} ({st.level})
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </section>

      {/* Package Barcode Pay-Per-Session Prompt Modal */}
      {outcome?.status === 'package_session_prompt' && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleConfirmPackageSession}
            className="bg-white rounded-2xl border border-blue-200 max-w-md w-full p-6 space-y-4 shadow-2xl"
          >
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
                <Package className="w-6 h-6" />
              </div>
              <div>
                <h2 className="font-display text-xl font-bold text-slate-900">
                  دفع بالحصة — باركود الباقة
                </h2>
                <p className="text-xs text-slate-500">
                  {outcome.subject.name} ({outcome.subject.level}) · {outcome.pkg.name}
                </p>
              </div>
            </div>

            <div className="bg-blue-50/70 border border-blue-100 rounded-xl px-3.5 py-2.5 text-xs font-semibold text-blue-900">
              الأستاذ: {outcome.subject.teacherName || '—'} · بدون اشتراك شهري
            </div>

            <div>
              <label
                htmlFor="pkg-session-student-name"
                className="block text-sm font-bold text-slate-800 mb-1.5"
              >
                أدخل اسم التلميذ
              </label>
              <input
                ref={pkgNameInputRef}
                id="pkg-session-student-name"
                type="text"
                autoFocus
                required
                value={pkgStudentName}
                onChange={(e) => {
                  setPkgStudentName(e.target.value);
                  setPkgSelectedStudentId(null);
                }}
                placeholder="الاسم واللقب (مسجل أو تلميذ جديد)"
                className="w-full px-3.5 py-3 rounded-xl border-2 border-blue-300 focus:border-blue-600 focus:outline-none text-sm font-bold"
              />
              {pkgMatchingStudents.length > 0 && !pkgSelectedStudentId && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {pkgMatchingStudents.map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => {
                        setPkgStudentName(st.fullName);
                        setPkgSelectedStudentId(st.id);
                      }}
                      className="px-2.5 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 text-xs font-semibold"
                    >
                      {st.fullName} ({st.level})
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div>
              <label
                htmlFor="pkg-session-price"
                className="block text-xs font-semibold text-slate-700 mb-1"
              >
                سعر الحصة الواحدة (دج)
              </label>
              <input
                id="pkg-session-price"
                type="number"
                min={1}
                step="any"
                required
                value={pkgSessionPrice}
                onChange={(e) => setPkgSessionPrice(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-blue-200 text-sm font-bold tabular-nums"
              />
            </div>

            <div className="flex gap-2 pt-2">
              <button
                type="submit"
                disabled={pkgBusy}
                className="flex-1 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-sm disabled:opacity-50"
              >
                {pkgBusy ? 'جارٍ التسجيل…' : 'تسجيل الحصة والمدخول'}
              </button>
              <button
                type="button"
                onClick={resetForNextScan}
                className="py-2.5 px-4 rounded-xl border border-slate-200 text-slate-700 font-semibold text-sm"
              >
                إلغاء
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Choose Subject Modal */}
      {outcome?.status === 'choose_subject' && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-blue-100 max-w-md w-full p-6 space-y-4 shadow-xl">
            <h2 className="font-display text-xl font-bold text-slate-900">اختر المادة</h2>
            <p className="text-sm text-slate-600">
              التلميذ: <strong>{outcome.student.fullName}</strong>
            </p>
            <div className="space-y-2">
              {outcome.options.map((sub) => (
                <button
                  key={sub.id}
                  type="button"
                  onClick={() => executeScan({ subscriptionId: sub.id })}
                  className="w-full flex items-center justify-between px-4 py-3 rounded-xl bg-blue-50 hover:bg-[#1d4ed8] hover:text-white text-slate-900 border border-blue-200 font-semibold text-sm transition-colors"
                >
                  <span>{sub.subjectName}</span>
                  <span className="tabular-nums">
                    المتبقي: {sub.remainingSessions} / {sub.totalSessions}
                  </span>
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={resetForNextScan}
              className="w-full py-2.5 rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-50 font-semibold text-sm"
            >
              إلغاء
            </button>
          </div>
        </div>
      )}

      {/* Renew Subscription Modal */}
      {renewTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleConfirmRenew}
            className="bg-white rounded-2xl border border-blue-100 max-w-md w-full p-6 space-y-4 shadow-xl"
          >
            <h2 className="font-display text-xl font-bold text-slate-900">تجديد الاشتراك</h2>
            <p className="text-sm text-slate-600">
              المادة: <strong>{renewTarget.subjectName}</strong>
            </p>

            <div>
              <label htmlFor="renew-pkg" className="block text-sm font-semibold text-slate-700 mb-1.5">
                الباقة
              </label>
              <select
                id="renew-pkg"
                value={renewPkgId}
                onChange={(e) => {
                  const id = Number(e.target.value);
                  setRenewPkgId(id);
                  const found = subjectPackages.find((p) => p.id === id);
                  if (found) setRenewPaid(String(found.price));
                }}
                className="w-full px-3.5 py-2.5 rounded-xl border border-blue-200 bg-white text-sm"
              >
                {subjectPackages.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} — {p.sessionsCount} حصص — {p.price} دج
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="renew-paid" className="block text-sm font-semibold text-slate-700 mb-1.5">
                المبلغ المدفوع (دج)
              </label>
              <input
                id="renew-paid"
                type="number"
                min={0}
                value={renewPaid}
                onChange={(e) => setRenewPaid(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-blue-200 text-sm tabular-nums"
              />
            </div>

            <div className="flex gap-2 pt-2">
              <button
                type="submit"
                disabled={renewBusy}
                className="flex-1 py-2.5 rounded-xl bg-[#1d4ed8] hover:bg-blue-800 text-white font-semibold text-sm"
              >
                تأكيد التجديد
              </button>
              <button
                type="button"
                onClick={() => setRenewTarget(null)}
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
