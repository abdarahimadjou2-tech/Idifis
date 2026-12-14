import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Database,
  Download,
  FolderOpen,
  Laptop,
  MessageCircle,
  Plus,
  Printer,
  QrCode,
  RefreshCw,
  Trash2,
  Upload,
  Wifi,
  X,
} from 'lucide-react';
import { BarcodeSvg } from '../components/BarcodeSvg';
import {
  buildObserverBadgesPrintableHtml,
  ObserverBadgePrintableCard,
} from '../components/ObserverBadgeCard';
import { QrCodeImg } from '../components/QrCodeImg';
import { apiRequest, getAuthToken, getBaseUrl, LOGO_PATH, triggerPrintPage } from '../lib/api';
import { loadTransparentLogoDataUrl } from '../lib/transparentLogo';
import {
  buildObserverLoginQrPayload,
  buildObserverPairQrPayload,
  calculateSessionValue,
  DEFAULT_DROPIN_SESSION_PRICE,
  pickPreferredLanUrl,
} from '../shared/rules';
import {
  ARABIC_DAYS,
  GroupItem,
  LEVELS,
  Level,
  PackageItem,
  PairedDevice,
  Subject,
  Teacher,
  UserWithBadge,
} from '../shared/types';

interface AdminOverview {
  finance: {
    sessionsRevenue: number;
    cashCollected: number;
    teacherShares: number;
    unpaidTeacherShares: number;
    schoolProfit: number;
  };
  unpaidTeachers: Array<{
    teacherId: number;
    teacherName: string;
    percentage: number;
    unpaidSessions: number;
    unpaidAmount: number;
  }>;
  pairingCode: string;
  lanAddresses: string[];
  devices: PairedDevice[];
  autoBackupDir: string;
}

interface CatalogData {
  teachers: Teacher[];
  subjects: Subject[];
  packages: PackageItem[];
  groups: GroupItem[];
  dropInSessionPrice?: number;
}

export function AdminFinancePage({
  refreshTick,
  onForceLogout,
  notify,
}: {
  refreshTick: number;
  onForceLogout: () => void;
  notify: (type: 'success' | 'error', msg: string) => void;
}) {
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [catalog, setCatalog] = useState<CatalogData>({
    teachers: [],
    subjects: [],
    packages: [],
    groups: [],
  });
  const [users, setUsers] = useState<UserWithBadge[]>([]);
  const [selectedLanUrl, setSelectedLanUrl] = useState<string>('');

  // 1. Add Subject
  const [subName, setSubName] = useState('');
  const [subLevel, setSubLevel] = useState<Level>('3AS');
  const [subTeacherId, setSubTeacherId] = useState<number>(0);

  // 2. Add Package
  const [pkgSubjectId, setPkgSubjectId] = useState<number>(0);
  const [pkgName, setPkgName] = useState('');
  const [pkgSessions, setPkgSessions] = useState('4');
  const [pkgPrice, setPkgPrice] = useState('1600');
  const [dropInPriceDraft, setDropInPriceDraft] = useState(String(DEFAULT_DROPIN_SESSION_PRICE));
  const [savingDropInPrice, setSavingDropInPrice] = useState(false);

  // 3. Add Teacher
  const [tName, setTName] = useState('');
  const [tPercent, setTPercent] = useState('60');

  // 4. Add Group
  const [grpSubjectId, setGrpSubjectId] = useState<number>(0);
  const [grpName, setGrpName] = useState('');
  const [grpDay, setGrpDay] = useState<number>(0);
  const [grpTime, setGrpTime] = useState('14:00');

  // 5. Add Observer
  const [obsName, setObsName] = useState('');
  const [obsPin, setObsPin] = useState('');

  // Auto backup dir
  const [autoDir, setAutoDir] = useState('');

  // Confirm modals
  const [confirmPayTeacher, setConfirmPayTeacher] = useState<{
    teacherId: number;
    teacherName: string;
    amount: number;
  } | null>(null);
  const [confirmDemoSeed, setConfirmDemoSeed] = useState(false);
  const [busy, setBusy] = useState(false);

  // WhatsApp Auto-Sender state
  const [waState, setWaState] = useState<{
    status: 'disconnected' | 'connecting' | 'qr' | 'connected';
    qrDataUrl: string | null;
    connectedNumber: string | null;
    autoSendEnabled: boolean;
    intervalSeconds: number;
    lastError: string | null;
  } | null>(null);
  const [waIntervalDraft, setWaIntervalDraft] = useState('12');
  const [printingObserver, setPrintingObserver] = useState<UserWithBadge | null>(null);
  const [transparentLogoUrl, setTransparentLogoUrl] = useState<string>(LOGO_PATH);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const printObserverRef = useRef<HTMLDivElement | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [ov, cat, usrs, wa] = await Promise.all([
        apiRequest<AdminOverview>('/api/admin/overview'),
        apiRequest<CatalogData>('/api/catalog'),
        apiRequest<UserWithBadge[]>('/api/users'),
        apiRequest<{
          status: 'disconnected' | 'connecting' | 'qr' | 'connected';
          qrDataUrl: string | null;
          connectedNumber: string | null;
          autoSendEnabled: boolean;
          intervalSeconds: number;
          lastError: string | null;
        }>('/api/whatsapp/status'),
      ]);
      setOverview(ov);
      setCatalog(cat);
      if (typeof cat.dropInSessionPrice === 'number' && cat.dropInSessionPrice > 0) {
        setDropInPriceDraft(String(cat.dropInSessionPrice));
      }
      setUsers(usrs);
      setWaState(wa);
      setWaIntervalDraft(String(wa.intervalSeconds ?? 12));
      setAutoDir(ov.autoBackupDir || '');
      setSelectedLanUrl((prev) => {
        if (prev && (ov.lanAddresses.includes(prev) || prev === window.location.origin)) {
          return prev;
        }
        return pickPreferredLanUrl(ov.lanAddresses, window.location.origin);
      });

      if (cat.teachers.length > 0 && !cat.teachers.some((t) => t.id === subTeacherId)) {
        setSubTeacherId(cat.teachers[0].id);
      }
      if (cat.subjects.length > 0 && !cat.subjects.some((s) => s.id === pkgSubjectId)) {
        setPkgSubjectId(cat.subjects[0].id);
      }
      if (cat.subjects.length > 0 && !cat.subjects.some((s) => s.id === grpSubjectId)) {
        setGrpSubjectId(cat.subjects[0].id);
      }
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر تحميل بيانات الإدارة');
    }
  }, [grpSubjectId, notify, pkgSubjectId, subTeacherId]);

  useEffect(() => {
    loadAll();
  }, [loadAll, refreshTick]);

  useEffect(() => {
    if (waState?.status !== 'qr' && waState?.status !== 'connecting') return;
    const timer = setInterval(() => {
      apiRequest<typeof waState>('/api/whatsapp/status')
        .then((next) => setWaState(next))
        .catch(() => {});
    }, 2000);
    return () => clearInterval(timer);
  }, [waState?.status]);

  useEffect(() => {
    loadTransparentLogoDataUrl(LOGO_PATH)
      .then((url) => setTransparentLogoUrl(url))
      .catch(() => {});
  }, []);

  const handleWaConnect = async () => {
    setBusy(true);
    try {
      const next = await apiRequest<typeof waState>('/api/whatsapp/connect', { method: 'POST' });
      setWaState(next);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر بدء ربط واتساب');
    } finally {
      setBusy(false);
    }
  };

  const handleWaDisconnect = async () => {
    setBusy(true);
    try {
      const next = await apiRequest<typeof waState>('/api/whatsapp/disconnect', { method: 'POST' });
      setWaState(next);
      notify('success', 'تم فصل واتساب التلقائي');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر فصل واتساب');
    } finally {
      setBusy(false);
    }
  };

  const handleWaSendAllNow = async () => {
    setBusy(true);
    try {
      const res = await apiRequest<{ pendingCount: number }>('/api/whatsapp/send-all', {
        method: 'POST',
      });
      if (res.pendingCount === 0) {
        notify('success', 'لا توجد رسائل معلقة في الطابور حالياً');
      } else {
        notify('success', `بدأ الإرسال التلقائي لـ ${res.pendingCount} رسالة معلقة`);
      }
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر بدء الإرسال');
    } finally {
      setBusy(false);
    }
  };

  const handleWaConfigUpdate = async (autoSendEnabled: boolean, intervalSeconds: number) => {
    const prev = waState;
    setWaState((cur) =>
      cur
        ? {
            ...cur,
            autoSendEnabled,
            intervalSeconds: Math.min(120, Math.max(8, Math.round(intervalSeconds || 12))),
          }
        : cur
    );
    try {
      const next = await apiRequest<typeof waState>('/api/whatsapp/config', {
        method: 'POST',
        body: JSON.stringify({ autoSendEnabled, intervalSeconds }),
      });
      setWaState(next);
      if (next) setWaIntervalDraft(String(next.intervalSeconds));
      notify('success', 'تم حفظ إعدادات الإرسال التلقائي');
    } catch (err) {
      setWaState(prev);
      notify('error', err instanceof Error ? err.message : 'تعذر حفظ الإعدادات');
    }
  };

  const handlePayTeacher = async () => {
    if (!confirmPayTeacher) return;
    setBusy(true);
    try {
      await apiRequest(`/api/teachers/${confirmPayTeacher.teacherId}/payout`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      notify('success', 'تم الدفع');
      setConfirmPayTeacher(null);
      await loadAll();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر الدفع');
    } finally {
      setBusy(false);
    }
  };

  const handleAddSubject = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/subjects', {
        method: 'POST',
        body: JSON.stringify({ name: subName, level: subLevel, teacherId: subTeacherId }),
      });
      setSubName('');
      notify('success', 'تمت إضافة المادة');
      await loadAll();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر إضافة المادة');
    }
  };

  const handleAddPackage = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/packages', {
        method: 'POST',
        body: JSON.stringify({
          subjectId: pkgSubjectId,
          name: pkgName,
          sessionsCount: Number(pkgSessions),
          price: Number(pkgPrice),
        }),
      });
      setPkgName('');
      notify('success', 'تمت إضافة الباقة');
      await loadAll();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر إضافة الباقة');
    }
  };

  const handleSaveDropInPrice = async (e: React.FormEvent) => {
    e.preventDefault();
    const num = Number(dropInPriceDraft);
    if (!Number.isFinite(num) || num <= 0) {
      notify('error', 'سعر الحصة الواحدة يجب أن يكون أكبر من 0');
      return;
    }
    setSavingDropInPrice(true);
    try {
      const res = await apiRequest<{ dropInSessionPrice: number }>('/api/settings/dropin-price', {
        method: 'PUT',
        body: JSON.stringify({ price: num }),
      });
      setDropInPriceDraft(String(res.dropInSessionPrice));
      notify('success', `تم اعتماد سعر الحصة الواحدة: ${res.dropInSessionPrice} دج`);
      await loadAll();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر حفظ سعر الحصة');
    } finally {
      setSavingDropInPrice(false);
    }
  };

  const handleAddTeacher = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/teachers', {
        method: 'POST',
        body: JSON.stringify({ name: tName, percentage: Number(tPercent) }),
      });
      setTName('');
      notify('success', 'تمت إضافة الأستاذ');
      await loadAll();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر إضافة الأستاذ');
    }
  };

  const handleAddGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/groups', {
        method: 'POST',
        body: JSON.stringify({
          subjectId: grpSubjectId,
          name: grpName,
          dayOfWeek: grpDay,
          timeHHMM: grpTime,
        }),
      });
      setGrpName('');
      notify('success', 'تمت إضافة القسم');
      await loadAll();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر إضافة القسم');
    }
  };

  const handleAddObserver = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/users', {
        method: 'POST',
        body: JSON.stringify({ name: obsName, pin: obsPin }),
      });
      setObsName('');
      setObsPin('');
      notify('success', 'تمت إضافة حساب المراقب وتوليد باركود الدخول تلقائيا');
      await loadAll();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر إضافة المراقب');
    }
  };

  const handleRotateObserverBadge = async (userId: number) => {
    try {
      await apiRequest(`/api/users/${userId}/rotate-badge`, { method: 'POST' });
      notify('success', 'تم تجديد باركود الدخول السريع للمراقب');
      await loadAll();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر تجديد الباركود');
    }
  };

  const handleDelete = async (endpoint: string) => {
    try {
      await apiRequest(endpoint, { method: 'DELETE' });
      notify('success', 'تم الحذف');
      await loadAll();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر الحذف');
    }
  };

  const handleExportBackup = async () => {
    try {
      const token = getAuthToken();
      const res = await fetch(`${getBaseUrl()}/api/backup/export`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) throw new Error('تعذر تصدير النسخة الاحتياطية');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `edifice-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      notify('success', 'تم تنزيل النسخة الاحتياطية بنجاح');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر التصدير');
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      await apiRequest('/api/backup/import', {
        method: 'POST',
        body: JSON.stringify(parsed),
      });
      notify('success', 'تم استيراد النسخة الاحتياطية بنجاح، سيتم تسجيل الخروج');
      onForceLogout();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'ملف النسخة الاحتياطية غير صالح');
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleSaveAutoDir = async () => {
    try {
      await apiRequest('/api/backup/auto-dir', {
        method: 'POST',
        body: JSON.stringify({ dirPath: autoDir }),
      });
      notify('success', 'تم حفظ مسار النسخ الاحتياطي التلقائي اليومي');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر حفظ المجلد');
    }
  };

  const handleChooseAutoDirElectron = async () => {
    const desktop = (
      window as unknown as { edificeDesktop?: { chooseBackupDir?: () => Promise<string | null> } }
    ).edificeDesktop;
    if (desktop?.chooseBackupDir) {
      const picked = await desktop.chooseBackupDir();
      if (picked) setAutoDir(picked);
    }
  };

  const handleSeedDemo = async () => {
    setBusy(true);
    try {
      await apiRequest('/api/demo/seed', { method: 'POST' });
      setConfirmDemoSeed(false);
      notify('success', 'تم ملء البيانات التجريبية بنجاح (120 تلميذا و8 أساتذة)');
      await loadAll();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر ملء البيانات التجريبية');
    } finally {
      setBusy(false);
    }
  };

  const handleRotateCode = async () => {
    try {
      const res = await apiRequest<{ pairingCode: string }>('/api/devices/rotate-code', {
        method: 'POST',
      });
      setOverview((prev) => (prev ? { ...prev, pairingCode: res.pairingCode } : prev));
      notify('success', 'تم تجديد رمز الاقتران');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر تجديد الرمز');
    }
  };

  const handleDisconnectDevice = async (deviceId: string) => {
    try {
      await apiRequest(`/api/devices/${deviceId}/disconnect`, { method: 'POST' });
      notify('success', 'تم فصل الجهاز');
      await loadAll();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر فصل الجهاز');
    }
  };

  const subjectMap = new Map(catalog.subjects.map((s) => [s.id, s]));

  const handleDownloadSingleObserverHtml = async (obs: UserWithBadge) => {
    const el = printObserverRef.current;
    const svgByObserverId = new Map<number, string>();
    const svg = el?.querySelector('svg');
    if (svg) svgByObserverId.set(obs.id, svg.outerHTML);

    const effectiveLanUrl =
      selectedLanUrl || pickPreferredLanUrl(overview?.lanAddresses ?? [], window.location.origin);

    try {
      const htmlDoc = await buildObserverBadgesPrintableHtml({
        observers: [obs],
        getQrPayload: (u) =>
          u.badgeCode && overview?.pairingCode
            ? buildObserverLoginQrPayload(effectiveLanUrl, overview.pairingCode, u.badgeCode)
            : '',
        svgByObserverId,
        logoSrc: transparentLogoUrl || LOGO_PATH,
      });

      const blob = new Blob([htmlDoc], { type: 'text/html;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `edifice-observer-${obs.id}-${new Date().toISOString().slice(0, 10)}.html`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      notify('success', 'تم تنزيل بطاقة دخول المراقب الجاهزة للطباعة');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر تجهيز ملف الطباعة');
    }
  };

  return (
    <>
    <div className={printingObserver ? 'no-print space-y-6' : 'space-y-6'}>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">الإدارة والمالية</h1>
          <p className="text-sm text-slate-500 mt-0.5">خاص بالمدير</p>
        </div>
        <button
          type="button"
          onClick={() => setConfirmDemoSeed(true)}
          className="px-4 py-2.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-900 border border-blue-200 font-semibold text-sm flex items-center gap-2"
        >
          <Database className="w-4 h-4 text-blue-700" />
          <span>ملء بيانات تجريبية للعرض</span>
        </button>
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl border border-blue-100 p-5">
          <div className="text-xs font-semibold text-slate-500">دخل الحصص المنجزة</div>
          <div className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">
            {overview ? `${overview.finance.sessionsRevenue.toLocaleString('fr-DZ')} دج` : '—'}
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-blue-100 p-5">
          <div className="text-xs font-semibold text-slate-500">المحصّل نقدا</div>
          <div className="text-2xl font-bold text-emerald-700 mt-1 tabular-nums">
            {overview ? `${overview.finance.cashCollected.toLocaleString('fr-DZ')} دج` : '—'}
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-blue-100 p-5">
          <div className="text-xs font-semibold text-slate-500">مستحقات غير مدفوعة</div>
          <div className="text-2xl font-bold text-amber-700 mt-1 tabular-nums">
            {overview ? `${overview.finance.unpaidTeacherShares.toLocaleString('fr-DZ')} دج` : '—'}
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-blue-100 p-5">
          <div className="text-xs font-semibold text-slate-500">ربح المؤسسة</div>
          <div className="text-2xl font-bold text-emerald-700 mt-1 tabular-nums">
            {overview ? `${overview.finance.schoolProfit.toLocaleString('fr-DZ')} دج` : '—'}
          </div>
        </div>
      </div>

      {/* Unpaid Teacher Dues */}
      <section className="bg-white rounded-2xl border border-blue-100 p-5">
        <div className="mb-3">
          <h2 className="font-display text-lg font-bold text-slate-900">
            مستحقات الأساتذة غير المدفوعة
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            تُحتسب مستحقات الأساتذة كاملة عن كل حصة منجزة في جميع الأحوال ولا تتأثر بديون (كريدي) التلاميذ
          </p>
        </div>
        {!overview || overview.unpaidTeachers.length === 0 ? (
          <div className="text-sm text-slate-500 py-4 text-center">لا توجد مستحقات غير مدفوعة</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-right">
              <thead className="text-xs text-slate-500 border-b border-slate-100">
                <tr>
                  <th className="py-2 px-3">الأستاذ</th>
                  <th className="py-2 px-3">النسبة</th>
                  <th className="py-2 px-3">حصص غير مدفوعة</th>
                  <th className="py-2 px-3">المستحق</th>
                  <th className="py-2 px-3">إجراء</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {overview.unpaidTeachers.map((u) => (
                  <tr key={u.teacherId}>
                    <td className="py-2.5 px-3 font-semibold">{u.teacherName}</td>
                    <td className="py-2.5 px-3 tabular-nums">{u.percentage}%</td>
                    <td className="py-2.5 px-3 tabular-nums">{u.unpaidSessions}</td>
                    <td className="py-2.5 px-3 font-bold text-blue-700 tabular-nums">
                      {u.unpaidAmount} دج
                    </td>
                    <td className="py-2.5 px-3">
                      <button
                        type="button"
                        onClick={() =>
                          setConfirmPayTeacher({
                            teacherId: u.teacherId,
                            teacherName: u.teacherName,
                            amount: u.unpaidAmount,
                          })
                        }
                        className="px-3 py-1.5 rounded-lg bg-[#1d4ed8] hover:bg-blue-800 text-white text-xs font-semibold"
                      >
                        دفع
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* 1. Subjects */}
      <section className="bg-white rounded-2xl border border-blue-100 p-5 space-y-4">
        <h2 className="font-display text-lg font-bold text-slate-900">المواد</h2>
        <form onSubmit={handleAddSubject} className="grid grid-cols-1 sm:grid-cols-4 gap-3">
          <input
            type="text"
            value={subName}
            onChange={(e) => setSubName(e.target.value)}
            placeholder="اسم المادة"
            required
            className="px-3 py-2 rounded-xl border border-blue-200 text-sm"
          />
          <select
            value={subLevel}
            onChange={(e) => setSubLevel(e.target.value as Level)}
            className="px-3 py-2 rounded-xl border border-blue-200 bg-white text-sm"
          >
            {LEVELS.map((lv) => (
              <option key={lv} value={lv}>
                {lv}
              </option>
            ))}
          </select>
          <select
            value={subTeacherId}
            onChange={(e) => setSubTeacherId(Number(e.target.value))}
            className="px-3 py-2 rounded-xl border border-blue-200 bg-white text-sm"
          >
            {catalog.teachers.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
          <button
            type="submit"
            className="px-4 py-2 rounded-xl bg-[#1d4ed8] hover:bg-blue-800 text-white text-sm font-semibold flex items-center justify-center gap-1.5"
          >
            <Plus className="w-4 h-4" />
            <span>إضافة مادة</span>
          </button>
        </form>
        <div className="divide-y divide-slate-100">
          {catalog.subjects.map((s) => (
            <div key={s.id} className="py-2 flex items-center justify-between text-sm">
              <div>
                <span className="font-semibold">{s.name}</span> · <span>{s.level}</span> ·{' '}
                <span className="text-slate-500">{s.teacherName}</span>
              </div>
              <button
                type="button"
                aria-label={`حذف مادة ${s.name}`}
                onClick={() => handleDelete(`/api/subjects/${s.id}`)}
                className="p-1.5 rounded-lg text-red-600 hover:bg-red-50"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          ))}
        </div>
      </section>

      {/* 2. Packages */}
      <section className="bg-white rounded-2xl border border-blue-100 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-lg font-bold text-slate-900">الباقات والأسعار</h2>
          <form
            onSubmit={handleSaveDropInPrice}
            className="flex flex-wrap items-center gap-2 bg-emerald-50/70 border border-emerald-200 rounded-xl px-3 py-1.5"
          >
            <label
              htmlFor="admin-dropin-price"
              className="text-xs font-bold text-emerald-900 whitespace-nowrap"
            >
              سعر الحصة (الدفع بالحصة):
            </label>
            <input
              id="admin-dropin-price"
              type="number"
              min={1}
              step="any"
              value={dropInPriceDraft}
              onChange={(e) => setDropInPriceDraft(e.target.value)}
              className="w-24 px-2.5 py-1 rounded-lg border border-emerald-300 bg-white text-xs font-bold tabular-nums text-center"
            />
            <span className="text-xs font-semibold text-emerald-800">دج</span>
            <button
              type="submit"
              disabled={savingDropInPrice}
              className="px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold disabled:opacity-50"
            >
              {savingDropInPrice ? 'جارٍ الحفظ…' : 'حفظ'}
            </button>
          </form>
        </div>
        <form onSubmit={handleAddPackage} className="grid grid-cols-1 sm:grid-cols-5 gap-3">
          <select
            value={pkgSubjectId}
            onChange={(e) => setPkgSubjectId(Number(e.target.value))}
            className="px-3 py-2 rounded-xl border border-blue-200 bg-white text-sm sm:col-span-2"
          >
            {catalog.subjects.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} ({s.level})
              </option>
            ))}
          </select>
          <input
            type="text"
            value={pkgName}
            onChange={(e) => setPkgName(e.target.value)}
            placeholder="اسم الباقة"
            required
            className="px-3 py-2 rounded-xl border border-blue-200 text-sm"
          />
          <div className="grid grid-cols-2 gap-2">
            <input
              type="number"
              min={1}
              value={pkgSessions}
              onChange={(e) => setPkgSessions(e.target.value)}
              placeholder="الحصص"
              required
              className="px-3 py-2 rounded-xl border border-blue-200 text-sm tabular-nums"
            />
            <input
              type="number"
              min={0}
              value={pkgPrice}
              onChange={(e) => setPkgPrice(e.target.value)}
              placeholder="السعر"
              required
              className="px-3 py-2 rounded-xl border border-blue-200 text-sm tabular-nums"
            />
          </div>
          <button
            type="submit"
            className="px-4 py-2 rounded-xl bg-[#1d4ed8] hover:bg-blue-800 text-white text-sm font-semibold flex items-center justify-center gap-1.5"
          >
            <Plus className="w-4 h-4" />
            <span>إضافة باقة</span>
          </button>
        </form>
        <div className="divide-y divide-slate-100">
          {catalog.packages.map((p) => {
            const subj = subjectMap.get(p.subjectId);
            const sessionVal = calculateSessionValue(p.price, p.sessionsCount);
            const dropInVal = catalog.dropInSessionPrice ?? DEFAULT_DROPIN_SESSION_PRICE;
            return (
              <div key={p.id} className="py-2.5 flex flex-wrap items-center justify-between gap-3 text-sm">
                <div className="space-y-0.5">
                  <div>
                    <span className="font-semibold">
                      {subj?.name} ({subj?.level})
                    </span>{' '}
                    — {p.name} ·{' '}
                    <span className="tabular-nums">
                      {p.sessionsCount} حصص · {p.price} دج (اشتراك: {sessionVal} دج/حصة)
                    </span>
                  </div>
                  {p.barcode && (
                    <div className="text-xs text-blue-700 font-semibold tabular-nums">
                      باركود الدفع بالحصة: <span dir="ltr">{p.barcode}</span> · {dropInVal} دج/حصة
                    </div>
                  )}
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  {p.barcode && (
                    <div className="hidden sm:block bg-white border border-slate-200 rounded-lg px-2 py-1">
                      <BarcodeSvg value={p.barcode} height={24} width={1.1} />
                    </div>
                  )}
                  <button
                    type="button"
                    aria-label={`حذف باقة ${p.name}`}
                    onClick={() => handleDelete(`/api/packages/${p.id}`)}
                    className="p-1.5 rounded-lg text-red-600 hover:bg-red-50"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* 3. Teachers */}
      <section className="bg-white rounded-2xl border border-blue-100 p-5 space-y-4">
        <h2 className="font-display text-lg font-bold text-slate-900">الأساتذة</h2>
        <form onSubmit={handleAddTeacher} className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <input
            type="text"
            value={tName}
            onChange={(e) => setTName(e.target.value)}
            placeholder="اسم الأستاذ"
            required
            className="px-3 py-2 rounded-xl border border-blue-200 text-sm"
          />
          <input
            type="number"
            min={0}
            max={100}
            value={tPercent}
            onChange={(e) => setTPercent(e.target.value)}
            placeholder="النسبة %"
            required
            className="px-3 py-2 rounded-xl border border-blue-200 text-sm tabular-nums"
          />
          <button
            type="submit"
            className="px-4 py-2 rounded-xl bg-[#1d4ed8] hover:bg-blue-800 text-white text-sm font-semibold flex items-center justify-center gap-1.5"
          >
            <Plus className="w-4 h-4" />
            <span>إضافة أستاذ</span>
          </button>
        </form>
        <div className="divide-y divide-slate-100">
          {catalog.teachers.map((t) => (
            <div key={t.id} className="py-2 flex items-center justify-between text-sm">
              <div>
                <span className="font-semibold">{t.name}</span> ·{' '}
                <span className="tabular-nums text-blue-700 font-bold">{t.percentage}%</span>
              </div>
              <button
                type="button"
                aria-label={`حذف أستاذ ${t.name}`}
                onClick={() => handleDelete(`/api/teachers/${t.id}`)}
                className="p-1.5 rounded-lg text-red-600 hover:bg-red-50"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          ))}
        </div>
      </section>

      {/* 4. Groups & Schedule */}
      <section className="bg-white rounded-2xl border border-blue-100 p-5 space-y-4">
        <h2 className="font-display text-lg font-bold text-slate-900">الأقسام وجدول الحصص</h2>
        <form onSubmit={handleAddGroup} className="grid grid-cols-1 sm:grid-cols-5 gap-3">
          <select
            value={grpSubjectId}
            onChange={(e) => setGrpSubjectId(Number(e.target.value))}
            className="px-3 py-2 rounded-xl border border-blue-200 bg-white text-sm"
          >
            {catalog.subjects.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} ({s.level})
              </option>
            ))}
          </select>
          <input
            type="text"
            value={grpName}
            onChange={(e) => setGrpName(e.target.value)}
            placeholder="اسم القسم (مثال: القسم الأول)"
            required
            className="px-3 py-2 rounded-xl border border-blue-200 text-sm"
          />
          <select
            value={grpDay}
            onChange={(e) => setGrpDay(Number(e.target.value))}
            className="px-3 py-2 rounded-xl border border-blue-200 bg-white text-sm"
          >
            {ARABIC_DAYS.map((day, idx) => (
              <option key={day} value={idx}>
                {day}
              </option>
            ))}
          </select>
          <input
            type="time"
            value={grpTime}
            onChange={(e) => setGrpTime(e.target.value)}
            required
            className="px-3 py-2 rounded-xl border border-blue-200 text-sm tabular-nums"
          />
          <button
            type="submit"
            className="px-4 py-2 rounded-xl bg-[#1d4ed8] hover:bg-blue-800 text-white text-sm font-semibold flex items-center justify-center gap-1.5"
          >
            <Plus className="w-4 h-4" />
            <span>إضافة قسم</span>
          </button>
        </form>
        <div className="divide-y divide-slate-100">
          {catalog.groups.map((g) => {
            const subj = subjectMap.get(g.subjectId);
            return (
              <div key={g.id} className="py-2 flex items-center justify-between text-sm">
                <div>
                  <span className="font-semibold">
                    {subj?.name} ({subj?.level})
                  </span>{' '}
                  — {g.name} · {ARABIC_DAYS[g.dayOfWeek]}{' '}
                  <span className="tabular-nums font-bold text-blue-700">{g.timeHHMM}</span>
                </div>
                <button
                  type="button"
                  aria-label={`حذف قسم ${g.name}`}
                  onClick={() => handleDelete(`/api/groups/${g.id}`)}
                  className="p-1.5 rounded-lg text-red-600 hover:bg-red-50"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            );
          })}
        </div>
      </section>

      {/* 5. Users */}
      <section className="bg-white rounded-2xl border border-blue-100 p-5 space-y-4">
        <h2 className="font-display text-lg font-bold text-slate-900">المستخدمون</h2>
        <form onSubmit={handleAddObserver} className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <input
            type="text"
            value={obsName}
            onChange={(e) => setObsName(e.target.value)}
            placeholder="اسم المراقب"
            required
            className="px-3 py-2 rounded-xl border border-blue-200 text-sm"
          />
          <input
            type="password"
            inputMode="numeric"
            dir="ltr"
            value={obsPin}
            onChange={(e) => setObsPin(e.target.value.replace(/\D/g, ''))}
            placeholder="الرمز (4 أرقام على الأقل)"
            required
            className="px-3 py-2 rounded-xl border border-blue-200 text-sm tabular-nums"
          />
          <button
            type="submit"
            className="px-4 py-2 rounded-xl bg-[#1d4ed8] hover:bg-blue-800 text-white text-sm font-semibold flex items-center justify-center gap-1.5"
          >
            <Plus className="w-4 h-4" />
            <span>إضافة مراقب</span>
          </button>
        </form>
        <div className="divide-y divide-slate-100">
          {users.map((u) => {
            const effectiveLanUrl =
              selectedLanUrl || pickPreferredLanUrl(overview?.lanAddresses ?? [], window.location.origin);
            const fullQrPayload =
              u.role === 'observer' && u.badgeCode && overview?.pairingCode
                ? buildObserverLoginQrPayload(effectiveLanUrl, overview.pairingCode, u.badgeCode)
                : '';

            return (
              <div key={u.id} className="py-3 space-y-3 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <span className="font-semibold">{u.name}</span> ·{' '}
                    <span className="text-blue-700 font-semibold">
                      {u.role === 'director' ? 'مدير' : 'مراقب'}
                    </span>
                  </div>
                  {u.role !== 'director' && (
                    <div className="flex flex-wrap items-center gap-2">
                      {u.badgeCode && (
                        <button
                          type="button"
                          onClick={() => setPrintingObserver(u)}
                          className="px-2.5 py-1 rounded-lg bg-indigo-50 border border-indigo-200 text-indigo-800 hover:bg-indigo-100 text-xs font-semibold flex items-center gap-1"
                        >
                          <Printer className="w-3.5 h-3.5" />
                          <span>طباعة بطاقة الدخول</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleRotateObserverBadge(u.id)}
                        className="px-2.5 py-1 rounded-lg border border-blue-200 text-blue-800 hover:bg-blue-50 text-xs font-semibold flex items-center gap-1"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>تجديد الباركود</span>
                      </button>
                      <button
                        type="button"
                        aria-label={`حذف المستخدم ${u.name}`}
                        onClick={() => handleDelete(`/api/users/${u.id}`)}
                        className="p-1.5 rounded-lg text-red-600 hover:bg-red-50"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  )}
                </div>

                {u.role === 'observer' && u.badgeCode && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 bg-blue-50/60 border border-blue-100 rounded-xl p-3.5 items-center">
                    <div className="space-y-1.5 text-center">
                      <div className="text-xs font-bold text-slate-700">
                        باركود الدخول السريع (قارئ الباركود USB)
                      </div>
                      <div className="bg-white rounded-xl p-2 border border-blue-100">
                        <BarcodeSvg value={u.badgeCode} height={42} width={1.5} />
                      </div>
                    </div>

                    {fullQrPayload && (
                      <div className="flex items-center gap-3 justify-center md:justify-start">
                        <QrCodeImg
                          value={fullQrPayload}
                          size={112}
                          alt={`رمز QR دخول المراقب ${u.name}`}
                        />
                        <div className="space-y-1">
                          <div className="text-xs font-bold text-slate-800">
                            رمز QR للربط والدخول المباشر
                          </div>
                          <p className="text-[11px] text-slate-600 leading-relaxed">
                            يمسحه المراقب لربط جهازه والدخول مباشرة لحسابه دون كتابة أي عنوان أو رمز.
                          </p>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Backups */}
      <section className="bg-white rounded-2xl border border-blue-100 p-5 space-y-4">
        <h2 className="font-display text-lg font-bold text-slate-900">النسخ الاحتياطي</h2>
        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            onClick={handleExportBackup}
            className="px-4 py-2.5 rounded-xl bg-[#1d4ed8] hover:bg-blue-800 text-white font-semibold text-sm flex items-center gap-2"
          >
            <Download className="w-4 h-4" />
            <span>تصدير نسخة احتياطية من البيانات</span>
          </button>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="px-4 py-2.5 rounded-xl border border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-900 font-semibold text-sm flex items-center gap-2"
          >
            <Upload className="w-4 h-4" />
            <span>استيراد نسخة احتياطية</span>
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json,.json"
            onChange={handleImportFile}
            className="hidden"
          />
        </div>

        <div className="pt-2 border-t border-slate-100 flex flex-wrap items-end gap-3">
          <div className="flex-1 min-w-[240px]">
            <label htmlFor="auto-backup-dir" className="block text-xs font-semibold text-slate-600 mb-1">
              مجلد النسخ الاحتياطي التلقائي اليومي
            </label>
            <input
              id="auto-backup-dir"
              type="text"
              dir="ltr"
              value={autoDir}
              onChange={(e) => setAutoDir(e.target.value)}
              placeholder="C:\EdificeBackups"
              className="w-full px-3 py-2 rounded-xl border border-blue-200 text-sm"
            />
          </div>
          <button
            type="button"
            onClick={handleChooseAutoDirElectron}
            className="px-3.5 py-2 rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-50 text-xs font-semibold flex items-center gap-1.5"
          >
            <FolderOpen className="w-4 h-4" />
            <span>اختيار مجلد</span>
          </button>
          <button
            type="button"
            onClick={handleSaveAutoDir}
            className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-900 text-white text-xs font-semibold"
          >
            حفظ المسار
          </button>
        </div>
      </section>

      {/* Director LAN Device Pairing */}
      <section className="bg-white rounded-2xl border border-blue-100 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-lg font-bold text-slate-900 flex items-center gap-2">
            <Wifi className="w-5 h-5 text-blue-700" />
            <span>إعداد «جهاز المدير» للربط في الشبكة المحلية</span>
          </h2>
          <button
            type="button"
            onClick={handleRotateCode}
            className="px-3 py-1.5 rounded-xl border border-blue-200 text-blue-800 hover:bg-blue-50 text-xs font-semibold flex items-center gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>تجديد رمز الاقتران</span>
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 bg-blue-50/70 border border-blue-100 rounded-xl p-4 items-center">
          <div>
            <div className="text-xs font-semibold text-slate-600">رمز الاقتران (6 أرقام)</div>
            <div className="text-3xl font-bold text-blue-800 tracking-widest mt-1 tabular-nums" dir="ltr">
              {overview?.pairingCode ?? '------'}
            </div>
          </div>
          <div>
            <label htmlFor="lan-url-select" className="block text-xs font-semibold text-slate-600 mb-1">
              عنوان الخادم المستخدم في رمز QR
            </label>
            <select
              id="lan-url-select"
              dir="ltr"
              value={
                selectedLanUrl || pickPreferredLanUrl(overview?.lanAddresses ?? [], window.location.origin)
              }
              onChange={(e) => setSelectedLanUrl(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg border border-blue-200 bg-white text-xs font-mono text-slate-800"
            >
              {(overview?.lanAddresses && overview.lanAddresses.length > 0
                ? Array.from(new Set([...overview.lanAddresses, window.location.origin]))
                : [window.location.origin]
              ).map((addr) => (
                <option key={addr} value={addr}>
                  {addr}
                </option>
              ))}
            </select>
          </div>
          {overview?.pairingCode && (
            <div className="flex items-center gap-3 justify-center md:justify-end">
              <QrCodeImg
                value={buildObserverPairQrPayload(
                  selectedLanUrl || pickPreferredLanUrl(overview.lanAddresses, window.location.origin),
                  overview.pairingCode
                )}
                size={104}
                alt="رمز QR لربط جهاز مراقب تلقائيا"
              />
              <div className="text-xs text-slate-600">
                <div className="font-bold text-slate-800">QR ربط الجهاز</div>
                <div>يمسح لربط الجهاز فورا</div>
              </div>
            </div>
          )}
        </div>

        <div>
          <h3 className="text-sm font-bold text-slate-800 mb-2">الأجهزة المتصلة</h3>
          {!overview || overview.devices.length === 0 ? (
            <div className="text-sm text-slate-500 py-3">لا توجد أجهزة مراقبين مقترنة حاليا.</div>
          ) : (
            <div className="divide-y divide-slate-100">
              {overview.devices.map((dev) => (
                <div key={dev.id} className="py-2.5 flex items-center justify-between gap-3 text-sm">
                  <div className="flex items-center gap-2.5">
                    <Laptop className="w-4 h-4 text-blue-700 shrink-0" />
                    <div>
                      <div className="font-semibold text-slate-900">
                        {dev.name}{' '}
                        <span className={dev.online ? 'text-emerald-700 text-xs' : 'text-slate-400 text-xs'}>
                          ({dev.online ? 'متصل الآن' : 'غير متصل'})
                        </span>
                      </div>
                      <div className="text-xs text-slate-500 tabular-nums" dir="ltr">
                        {dev.ip}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleDisconnectDevice(dev.id)}
                    className="px-3 py-1.5 rounded-lg border border-red-200 text-red-700 hover:bg-red-50 text-xs font-semibold"
                  >
                    فصل
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Auto WhatsApp QR Linking & Queue Sender */}
      <section className="bg-white rounded-2xl border border-blue-100 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-bold text-slate-900 flex items-center gap-2">
              <MessageCircle className="w-5 h-5 text-emerald-600" />
              <span>ربط واتساب التلقائي (إرسال مجاني من الطابور)</span>
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              امسح رمز QR بهاتف المدرسة مرة واحدة لإرسال رسائل الحضور والغياب تلقائيا بفاصل زمني آمن.
            </p>
          </div>
          <span
            className={`text-xs font-bold ${
              waState?.status === 'connected'
                ? 'text-emerald-700'
                : waState?.status === 'qr' || waState?.status === 'connecting'
                ? 'text-blue-700'
                : 'text-slate-500'
            }`}
          >
            {waState?.status === 'connected'
              ? `متصل (${waState.connectedNumber ?? 'واتساب المدرسة'})`
              : waState?.status === 'qr'
              ? 'في انتظار مسح رمز QR'
              : waState?.status === 'connecting'
              ? 'جارٍ الاتصال…'
              : 'غير متصل'}
          </span>
        </div>

        {waState?.lastError && (
          <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs font-semibold text-red-800">
            {waState.lastError}
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-center">
          <div className="space-y-3">
            <div className="flex flex-wrap gap-2">
              {waState?.status !== 'connected' ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleWaConnect}
                  className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold flex items-center gap-2 disabled:opacity-50"
                >
                  <QrCode className="w-4 h-4" />
                  <span>تفعيل الربط وعرض رمز QR</span>
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleWaSendAllNow}
                    className="px-4 py-2.5 rounded-xl bg-[#1d4ed8] hover:bg-blue-800 text-white text-sm font-semibold disabled:opacity-50"
                  >
                    إرسال الرسائل المعلقة الآن
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleWaDisconnect}
                    className="px-4 py-2.5 rounded-xl border border-red-200 text-red-700 hover:bg-red-50 text-sm font-semibold"
                  >
                    فصل واتساب
                  </button>
                </>
              )}
            </div>

            <div className="bg-blue-50/70 border border-blue-100 rounded-xl p-4 space-y-3">
              <label className="flex items-center justify-between gap-3 cursor-pointer">
                <span className="text-sm font-semibold text-slate-800">
                  تشغيل الإرسال التلقائي للرسائل المعلقة
                </span>
                <input
                  type="checkbox"
                  checked={waState?.autoSendEnabled ?? false}
                  onChange={(e) =>
                    handleWaConfigUpdate(
                      e.target.checked,
                      Number(waIntervalDraft) || waState?.intervalSeconds || 12
                    )
                  }
                  className="w-5 h-5 accent-blue-700"
                />
              </label>

              <div>
                <label
                  htmlFor="wa-interval"
                  className="block text-xs font-semibold text-slate-600 mb-1"
                >
                  الفاصل الزمني الآمن بين كل رسالة (بالثواني — لتجنب الحظر)
                </label>
                <div className="flex items-center gap-2">
                  <input
                    id="wa-interval"
                    type="number"
                    min={8}
                    max={120}
                    value={waIntervalDraft}
                    onChange={(e) => setWaIntervalDraft(e.target.value)}
                    onBlur={() => {
                      const num = Number(waIntervalDraft || 12);
                      if (num !== (waState?.intervalSeconds ?? 12)) {
                        handleWaConfigUpdate(waState?.autoSendEnabled ?? false, num);
                      }
                    }}
                    className="w-28 px-3 py-1.5 rounded-lg border border-blue-200 bg-white text-sm tabular-nums"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      handleWaConfigUpdate(
                        waState?.autoSendEnabled ?? false,
                        Number(waIntervalDraft || 12)
                      )
                    }
                    className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-900 text-white text-xs font-semibold"
                  >
                    حفظ الفاصل
                  </button>
                </div>
              </div>
            </div>
          </div>

          {waState?.qrDataUrl && (
            <div className="flex flex-col items-center justify-center p-4 bg-blue-50/40 rounded-xl border border-blue-100">
              <img
                src={waState.qrDataUrl}
                alt="رمز QR لربط واتساب المدرسة"
                className="w-52 h-52 rounded-xl bg-white p-2 border border-blue-200"
              />
              <p className="text-xs text-slate-600 mt-2 text-center">
                افتح واتساب في الهاتف ← الأجهزة المرتبطة ← ربط جهاز وامسح الرمز
              </p>
            </div>
          )}
        </div>
      </section>

      {/* Confirm Pay Teacher Modal */}
      {confirmPayTeacher && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-blue-100 max-w-sm w-full p-6 space-y-4 shadow-xl">
            <h2 className="font-display text-lg font-bold text-slate-900">
              تأكيد دفع {confirmPayTeacher.amount} دج للأستاذ {confirmPayTeacher.teacherName}؟
            </h2>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={handlePayTeacher}
                className="flex-1 py-2.5 rounded-xl bg-[#1d4ed8] hover:bg-blue-800 text-white font-semibold text-sm"
              >
                تأكيد الدفع
              </button>
              <button
                type="button"
                onClick={() => setConfirmPayTeacher(null)}
                className="py-2.5 px-4 rounded-xl border border-slate-200 text-slate-700 font-semibold text-sm"
              >
                إلغاء
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Demo Seed Modal */}
      {confirmDemoSeed && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-blue-100 max-w-md w-full p-6 space-y-4 shadow-xl">
            <h2 className="font-display text-lg font-bold text-slate-900">
              ملء بيانات تجريبية للعرض؟
            </h2>
            <p className="text-sm text-slate-600">
              سيتم إنشاء 8 أساتذة ومواد وأقسام وباقات و120 تلميذا ببيانات حضور ومالية ورسائل للعرض،
              مع استبدال البيانات التشغيلية الحالية.
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={handleSeedDemo}
                className="flex-1 py-2.5 rounded-xl bg-[#1d4ed8] hover:bg-blue-800 text-white font-semibold text-sm"
              >
                تأكيد الملء
              </button>
              <button
                type="button"
                onClick={() => setConfirmDemoSeed(false)}
                className="py-2.5 px-4 rounded-xl border border-slate-200 text-slate-700 font-semibold text-sm"
              >
                إلغاء
              </button>
            </div>
          </div>
        </div>
      )}
    </div>

    {/* Observer Login Badge Print Modal & Print-Only Sheet */}
    {printingObserver && (
      <>
        <div className="no-print fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-blue-200 max-w-xl w-full shadow-2xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-blue-100 flex items-center justify-between gap-3 bg-blue-50/60">
              <div>
                <h2 className="font-display text-lg font-bold text-slate-900">
                  طباعة بطاقة دخول المراقب — {printingObserver.name}
                </h2>
                <p className="text-xs text-slate-600">
                  تحتوي على باركود USB ورمز QR للربط والدخول المباشر
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPrintingObserver(null)}
                aria-label="إغلاق نافذة الطباعة"
                className="p-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 bg-slate-100/80 flex justify-center">
              <div ref={printObserverRef} className="w-full max-w-[390px]">
                <ObserverBadgePrintableCard
                  observer={printingObserver}
                  qrPayload={
                    printingObserver.badgeCode && overview?.pairingCode
                      ? buildObserverLoginQrPayload(
                          selectedLanUrl ||
                            pickPreferredLanUrl(overview.lanAddresses ?? [], window.location.origin),
                          overview.pairingCode,
                          printingObserver.badgeCode
                        )
                      : ''
                  }
                  logoSrc={transparentLogoUrl}
                />
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-slate-100 flex flex-wrap items-center justify-end gap-2 bg-white">
              <button
                type="button"
                onClick={() => handleDownloadSingleObserverHtml(printingObserver)}
                className="px-3.5 py-2 rounded-xl border border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-800 text-xs font-bold flex items-center gap-1.5"
              >
                <Download className="w-4 h-4" />
                <span>تنزيل نسخة جاهزة للطباعة (HTML)</span>
              </button>
              <button
                type="button"
                onClick={() => triggerPrintPage().catch(() => {})}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5"
              >
                <Printer className="w-4 h-4" />
                <span>طباعة الآن</span>
              </button>
            </div>
          </div>
        </div>

        <div className="hidden print-only p-4">
          <div className="max-w-[380px] mx-auto">
            <ObserverBadgePrintableCard
              observer={printingObserver}
              qrPayload={
                printingObserver.badgeCode && overview?.pairingCode
                  ? buildObserverLoginQrPayload(
                      selectedLanUrl ||
                        pickPreferredLanUrl(overview.lanAddresses ?? [], window.location.origin),
                      overview.pairingCode,
                      printingObserver.badgeCode
                    )
                  : ''
              }
              logoSrc={transparentLogoUrl}
            />
          </div>
        </div>
      </>
    )}
    </>
  );
}
