import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BadgeCheck,
  CheckCircle2,
  Download,
  Eye,
  FileDown,
  Package,
  Phone,
  Printer,
  QrCode,
  ShieldCheck,
  Sparkles,
  UserCheck,
  X,
} from 'lucide-react';
import { BarcodeSvg } from '../components/BarcodeSvg';
import {
  buildObserverBadgesPrintableHtml,
  ObserverBadgePrintableCard,
} from '../components/ObserverBadgeCard';
import {
  buildStaffBadgesPrintableHtml,
  StaffBadgePrintableCard,
} from '../components/StaffBadgeCard';
import {
  apiRequest,
  getDesktopBridge,
  LOGO_PATH,
  previewPrintPdf,
  savePrintPdf,
  triggerPrintPage,
} from '../lib/api';
import { loadTransparentLogoDataUrl } from '../lib/transparentLogo';
import {
  buildObserverLoginQrPayload,
  DEFAULT_DROPIN_SESSION_PRICE,
  pickPreferredLanUrl,
  SCHOOL_PHONE,
} from '../shared/rules';
import {
  PackageItem,
  StaffMember,
  Subject,
  UserPublic,
  UserWithBadge,
} from '../shared/types';

interface BarcodeRegistryStats {
  totalIssued: number;
  totalPrinted: number;
  unprintedCount: number;
  lastPrintedAt: string | null;
}

export type PrintTab =
  | 'student_cards'
  | 'package_barcodes'
  | 'observer_badges'
  | 'staff_badges';

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function StudentPrintableCard({
  code,
  logoSrc,
  compact = false,
  withDataAttr = false,
}: {
  code: string;
  logoSrc: string;
  compact?: boolean;
  withDataAttr?: boolean;
}) {
  return (
    <div
      {...(withDataAttr ? { 'data-barcode-card': code } : {})}
      className={`relative overflow-hidden border-2 border-dashed border-sky-400/90 rounded-xl flex flex-col justify-between bg-gradient-to-br from-white via-sky-50/40 to-amber-50/30 break-inside-avoid ${
        compact ? 'min-h-[205px]' : 'min-h-[222px] print:min-h-[205px]'
      }`}
    >
      {/* Top luxury accent ribbon */}
      <div className="relative z-10 h-1.5 w-full bg-gradient-to-l from-sky-500 via-cyan-400 to-amber-400" />

      {/* Full transparent logo watermark (emblem + Edifice Elite wordmark) */}
      <img
        src={logoSrc}
        alt=""
        aria-hidden="true"
        className="pointer-events-none select-none absolute inset-x-0 top-9 mx-auto h-[126px] w-auto object-contain opacity-[0.24] z-0"
      />

      {/* Executive Card Header */}
      <div className="relative z-10 flex items-center justify-between gap-2 px-3.5 pt-2 pb-1.5 border-b border-sky-200/70 bg-white/60">
        <div className="flex items-center gap-2 min-w-0">
          <img
            src={logoSrc}
            alt="شعار Edifice Elite"
            className="w-12 h-12 object-contain shrink-0 drop-shadow-xs"
          />
          <div className="min-w-0 leading-tight">
            <div className="font-display font-extrabold text-sm tracking-wide">
              <span className="text-sky-700">Edifice</span>{' '}
              <span className="text-amber-500">Elite</span>
            </div>
            <div className="text-[10px] font-bold text-slate-600 truncate">
              مدرسة إيديفيس إيليت
            </div>
          </div>
        </div>
        <span className="px-2.5 py-0.5 rounded-full bg-sky-600 text-white text-[10px] font-extrabold shrink-0 shadow-xs">
          بطاقة التلميذ
        </span>
      </div>

      {/* Writable Student Fields */}
      <div
        className={`relative z-10 px-4 ${
          compact ? 'py-1.5 space-y-1.5 text-xs' : 'py-2 space-y-1.5 text-[13px] print:text-xs'
        } font-bold text-slate-950`}
      >
        <div className="flex items-center gap-1.5">
          <span className="w-1.5 h-1.5 rounded-full bg-sky-500 shrink-0" />
          <span>الإسم : ............................................</span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0" />
          <span>اللقب : ............................................</span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="w-1.5 h-1.5 rounded-full bg-sky-500 shrink-0" />
          <span>السنة : ............................................</span>
        </div>
      </div>

      {/* Barcode & School Phone Strip */}
      <div className="relative z-10 text-center">
        <div className="px-3 pb-1.5">
          <div className="inline-block bg-white/95 border border-sky-200/80 rounded-lg px-2.5 py-0.5 shadow-xs">
            <BarcodeSvg value={code} height={compact ? 36 : 38} width={1.45} />
          </div>
        </div>
        <div className="bg-slate-900 text-white px-3 py-1 flex items-center justify-center gap-1.5 text-[10.5px] font-bold">
          <Phone className="w-3 h-3 text-cyan-400 shrink-0" />
          <span>للاتصال بالمدرسة:</span>
          <span dir="ltr" className="text-amber-300 tabular-nums tracking-wide">
            {SCHOOL_PHONE}
          </span>
        </div>
      </div>
    </div>
  );
}

function PackagePrintableCard({
  pkg,
  subject,
  dropInSessionPrice,
  logoSrc,
  compact = false,
  withDataAttr = false,
}: {
  pkg: PackageItem;
  subject?: Subject;
  dropInSessionPrice: number;
  logoSrc: string;
  compact?: boolean;
  withDataAttr?: boolean;
}) {
  return (
    <div
      {...(withDataAttr ? { 'data-package-barcode': pkg.barcode } : {})}
      className={`relative overflow-hidden border-2 border-dashed border-sky-500/90 rounded-xl flex flex-col justify-between bg-gradient-to-br from-white via-sky-50/45 to-amber-50/30 break-inside-avoid ${
        compact ? 'min-h-[205px]' : 'min-h-[222px] print:min-h-[205px]'
      }`}
    >
      {/* Top luxury accent ribbon */}
      <div className="relative z-10 h-1.5 w-full bg-gradient-to-l from-emerald-500 via-sky-500 to-amber-400" />

      {/* Full transparent logo watermark (emblem + Edifice Elite wordmark) */}
      <img
        src={logoSrc}
        alt=""
        aria-hidden="true"
        className="pointer-events-none select-none absolute inset-x-0 top-9 mx-auto h-[126px] w-auto object-contain opacity-[0.24] z-0"
      />

      {/* Executive Card Header */}
      <div className="relative z-10 flex items-center justify-between gap-2 px-3.5 pt-2 pb-1.5 border-b border-sky-200/70 bg-white/60">
        <div className="flex items-center gap-2 min-w-0">
          <img
            src={logoSrc}
            alt="شعار Edifice Elite"
            className="w-12 h-12 object-contain shrink-0 drop-shadow-xs"
          />
          <div className="min-w-0 leading-tight">
            <div className="font-display font-extrabold text-sm tracking-wide">
              <span className="text-sky-700">Edifice</span>{' '}
              <span className="text-amber-500">Elite</span>
            </div>
            <div className="text-[10px] font-bold text-slate-600 truncate">
              مدرسة إيديفيس إيليت
            </div>
          </div>
        </div>
        <span className="px-2.5 py-0.5 rounded-full bg-emerald-600 text-white text-[10px] font-extrabold shrink-0 shadow-xs">
          الدفع بالحصة
        </span>
      </div>

      {/* Subject & Session Info */}
      <div className="relative z-10 px-3 py-1.5 text-center space-y-0.5">
        <div
          className={`font-display font-extrabold text-slate-950 ${
            compact ? 'text-sm' : 'text-[15px] print:text-sm'
          }`}
        >
          {subject?.name} ({subject?.level})
        </div>
        <div className="text-[11.5px] font-bold text-slate-700">
          الأستاذ: {subject?.teacherName}
        </div>
        <div className="inline-block mt-0.5 px-2.5 py-0.5 rounded-full bg-sky-50/95 border border-sky-200 text-[11px] font-extrabold text-sky-800 tabular-nums">
          {pkg.name} — {dropInSessionPrice} دج / حصة
        </div>
      </div>

      {/* Barcode & School Phone Strip */}
      <div className="relative z-10 text-center">
        <div className="px-3 pb-1.5">
          <div className="inline-block bg-white/95 border border-sky-200/80 rounded-lg px-2.5 py-0.5 shadow-xs">
            <BarcodeSvg value={pkg.barcode} height={compact ? 36 : 38} width={1.45} />
          </div>
        </div>
        <div className="bg-slate-900 text-white px-3 py-1 flex items-center justify-center gap-1.5 text-[10.5px] font-bold">
          <Phone className="w-3 h-3 text-cyan-400 shrink-0" />
          <span>للاتصال بالمدرسة:</span>
          <span dir="ltr" className="text-amber-300 tabular-nums tracking-wide">
            {SCHOOL_PHONE}
          </span>
        </div>
      </div>
    </div>
  );
}

export function PrintCardsPage({
  user,
  initialTab,
  notify,
}: {
  user: UserPublic;
  initialTab?: PrintTab;
  notify: (type: 'success' | 'error', msg: string) => void;
}) {
  const isDirector = user.role === 'director';
  const [activeTab, setActiveTab] = useState<PrintTab>(() =>
    initialTab && (isDirector || initialTab !== 'observer_badges') ? initialTab : 'student_cards'
  );

  useEffect(() => {
    if (initialTab && (isDirector || initialTab !== 'observer_badges')) {
      setActiveTab(initialTab);
    }
  }, [initialTab, isDirector]);

  // Student cards state
  const [count, setCount] = useState(8);
  const [barcodes, setBarcodes] = useState<string[]>([]);
  const [batchPrinted, setBatchPrinted] = useState(false);
  const [stats, setStats] = useState<BarcodeRegistryStats | null>(null);
  const [busy, setBusy] = useState(false);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const cardsContainerRef = useRef<HTMLDivElement | null>(null);

  // Package barcodes state
  const [packages, setPackages] = useState<PackageItem[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [dropInSessionPrice, setDropInSessionPrice] = useState<number>(DEFAULT_DROPIN_SESSION_PRICE);
  const [subjectFilter, setSubjectFilter] = useState<string>('all');
  const [selectedPkgIds, setSelectedPkgIds] = useState<number[]>([]);
  const [pkgPreviewOpen, setPkgPreviewOpen] = useState(false);
  const pkgContainerRef = useRef<HTMLDivElement | null>(null);
  const [transparentLogoUrl, setTransparentLogoUrl] = useState<string>(LOGO_PATH);

  // Observer login badges state (director only)
  const [observers, setObservers] = useState<UserWithBadge[]>([]);
  const [selectedObserverIds, setSelectedObserverIds] = useState<number[]>([]);
  const [pairingCode, setPairingCode] = useState<string>('');
  const [lanAddresses, setLanAddresses] = useState<string[]>([]);
  const [selectedLanUrl, setSelectedLanUrl] = useState<string>('');
  const [obsPreviewOpen, setObsPreviewOpen] = useState(false);
  const obsContainerRef = useRef<HTMLDivElement | null>(null);

  // Staff attendance badges state
  const [staffList, setStaffList] = useState<StaffMember[]>([]);
  const [selectedStaffIds, setSelectedStaffIds] = useState<number[]>([]);
  const [staffActiveOnly, setStaffActiveOnly] = useState(true);
  const [staffPreviewOpen, setStaffPreviewOpen] = useState(false);
  const staffContainerRef = useRef<HTMLDivElement | null>(null);

  const desktop = getDesktopBridge();
  const hasDesktopPdf = Boolean(desktop?.previewPdf);

  useEffect(() => {
    apiRequest<BarcodeRegistryStats>('/api/barcodes/stats')
      .then(setStats)
      .catch(() => {});

    apiRequest<{ packages: PackageItem[]; subjects: Subject[]; dropInSessionPrice?: number }>(
      '/api/catalog'
    )
      .then((cat) => {
        setPackages(cat.packages);
        setSubjects(cat.subjects);
        setSelectedPkgIds(cat.packages.map((p) => p.id));
        if (typeof cat.dropInSessionPrice === 'number' && cat.dropInSessionPrice > 0) {
          setDropInSessionPrice(cat.dropInSessionPrice);
        }
      })
      .catch(() => {});

    apiRequest<StaffMember[]>('/api/staff')
      .then((list) => {
        setStaffList(list);
        setSelectedStaffIds(list.filter((s) => s.active).map((s) => s.id));
      })
      .catch(() => {});

    if (isDirector) {
      Promise.all([
        apiRequest<UserWithBadge[]>('/api/users'),
        apiRequest<{ pairingCode: string; lanAddresses: string[] }>('/api/admin/overview'),
      ])
        .then(([allUsers, ov]) => {
          const obsOnly = allUsers.filter((u) => u.role === 'observer');
          setObservers(obsOnly);
          setSelectedObserverIds(obsOnly.map((u) => u.id));
          setPairingCode(ov.pairingCode || '');
          setLanAddresses(ov.lanAddresses || []);
          setSelectedLanUrl((prev) => prev || pickPreferredLanUrl(ov.lanAddresses || [], window.location.origin));
        })
        .catch(() => {});
    }

    loadTransparentLogoDataUrl(LOGO_PATH)
      .then((url) => setTransparentLogoUrl(url))
      .catch(() => {});
  }, [isDirector]);

  const subjectMap = useMemo(() => new Map(subjects.map((s) => [s.id, s])), [subjects]);

  const filteredPackages = useMemo(() => {
    if (subjectFilter === 'all') return packages;
    return packages.filter((p) => String(p.subjectId) === subjectFilter);
  }, [packages, subjectFilter]);

  const selectedPackages = useMemo(() => {
    const idSet = new Set(selectedPkgIds);
    return filteredPackages.filter((p) => idSet.has(p.id));
  }, [filteredPackages, selectedPkgIds]);

  const packagePages = useMemo(() => {
    const out: PackageItem[][] = [];
    for (let i = 0; i < selectedPackages.length; i += 8) {
      out.push(selectedPackages.slice(i, i + 8));
    }
    return out;
  }, [selectedPackages]);

  const togglePackageSelection = (pkgId: number) => {
    setSelectedPkgIds((prev) =>
      prev.includes(pkgId) ? prev.filter((id) => id !== pkgId) : [...prev, pkgId]
    );
  };

  const selectAllFilteredPackages = () => {
    setSelectedPkgIds((prev) => {
      const next = new Set(prev);
      for (const p of filteredPackages) next.add(p.id);
      return Array.from(next);
    });
  };

  const clearFilteredPackages = () => {
    const filteredSet = new Set(filteredPackages.map((p) => p.id));
    setSelectedPkgIds((prev) => prev.filter((id) => !filteredSet.has(id)));
  };

  const effectiveLanUrl = selectedLanUrl || pickPreferredLanUrl(lanAddresses, window.location.origin);

  const selectedObservers = useMemo(() => {
    const idSet = new Set(selectedObserverIds);
    return observers.filter((o) => idSet.has(o.id));
  }, [observers, selectedObserverIds]);

  const observerPages = useMemo(() => {
    const out: UserWithBadge[][] = [];
    for (let i = 0; i < selectedObservers.length; i += 8) {
      out.push(selectedObservers.slice(i, i + 8));
    }
    return out;
  }, [selectedObservers]);

  const getObserverQrPayload = (obs: UserWithBadge) => {
    if (!obs.badgeCode || !pairingCode) return '';
    return buildObserverLoginQrPayload(effectiveLanUrl, pairingCode, obs.badgeCode);
  };

  const toggleObserverSelection = (obsId: number) => {
    setSelectedObserverIds((prev) =>
      prev.includes(obsId) ? prev.filter((id) => id !== obsId) : [...prev, obsId]
    );
  };

  const visibleStaff = useMemo(() => {
    return staffActiveOnly ? staffList.filter((s) => s.active) : staffList;
  }, [staffList, staffActiveOnly]);

  const selectedStaff = useMemo(() => {
    const idSet = new Set(selectedStaffIds);
    return visibleStaff.filter((s) => idSet.has(s.id));
  }, [visibleStaff, selectedStaffIds]);

  const staffPages = useMemo(() => {
    const out: StaffMember[][] = [];
    for (let i = 0; i < selectedStaff.length; i += 8) {
      out.push(selectedStaff.slice(i, i + 8));
    }
    return out;
  }, [selectedStaff]);

  const toggleStaffSelection = (staffId: number) => {
    setSelectedStaffIds((prev) =>
      prev.includes(staffId) ? prev.filter((id) => id !== staffId) : [...prev, staffId]
    );
  };

  const markCurrentBatchPrinted = async (codes: string[]) => {
    if (codes.length === 0) return;
    try {
      const res = await apiRequest<{
        markedCount: number;
        printedAt: string;
        stats: BarcodeRegistryStats;
      }>('/api/barcodes/mark-printed', {
        method: 'POST',
        body: JSON.stringify({ barcodes: codes }),
      });
      setStats(res.stats);
      setBatchPrinted(true);
    } catch {
      // ignore non-blocking tracking failure
    }
  };

  const handleGenerate = async () => {
    if (count < 1 || count > 120) {
      notify('error', 'العدد يجب أن يكون بين 1 و 120');
      return;
    }
    setBusy(true);
    try {
      const res = await apiRequest<{ barcodes: string[]; stats?: BarcodeRegistryStats }>(
        '/api/barcodes/generate',
        {
          method: 'POST',
          body: JSON.stringify({ count }),
        }
      );
      setBarcodes(res.barcodes);
      setBatchPrinted(false);
      if (res.stats) setStats(res.stats);
      notify('success', `تم إنشاء ${res.barcodes.length} باركود فريد وحفظه نهائياً`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر إنشاء الباركودات');
    } finally {
      setBusy(false);
    }
  };

  // Group student cards into A4 pages of 8 cards (2 columns x 4 rows)
  const pages: string[][] = [];
  for (let i = 0; i < barcodes.length; i += 8) {
    pages.push(barcodes.slice(i, i + 8));
  }

  const handleDirectPrint = async () => {
    try {
      await markCurrentBatchPrinted(barcodes);
      await triggerPrintPage();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر بدء الطباعة');
    }
  };

  const handlePreview = async () => {
    if (hasDesktopPdf) {
      setPdfBusy(true);
      try {
        await markCurrentBatchPrinted(barcodes);
        await previewPrintPdf();
      } catch (err) {
        notify('error', err instanceof Error ? err.message : 'تعذر فتح معاينة PDF');
      } finally {
        setPdfBusy(false);
      }
      return;
    }
    setPreviewOpen(true);
  };

  const handleSavePdf = async () => {
    setPdfBusy(true);
    try {
      const savedPath = await savePrintPdf();
      if (savedPath) {
        await markCurrentBatchPrinted(barcodes);
        notify('success', 'تم حفظ ملف البطاقات بصيغة PDF واعتماد طباعتها نهائياً');
      }
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر حفظ ملف PDF');
    } finally {
      setPdfBusy(false);
    }
  };

  const buildSharedCardHtmlStyles = (borderColor: string) => `
    @page { size: A4 portrait; margin: 10mm; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: system-ui, -apple-system, 'Segoe UI', Tahoma, sans-serif; background: #fff; color: #0f172a; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    .toolbar { padding: 12px 16px; background: #eff6ff; border-bottom: 1px solid #bfdbfe; display: flex; justify-content: center; gap: 12px; }
    .toolbar button { padding: 8px 18px; border: 0; border-radius: 8px; background: #1d4ed8; color: #fff; font-weight: 700; cursor: pointer; font-size: 14px; }
    .a4-page { padding: 8px; page-break-after: always; break-after: page; }
    .a4-page:last-child { page-break-after: auto; break-after: auto; }
    .cards-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 12px; }
    .card { position: relative; overflow: hidden; border: 2px dashed ${borderColor}; border-radius: 12px; min-height: 205px; display: flex; flex-direction: column; justify-content: space-between; break-inside: avoid; background: linear-gradient(135deg, #ffffff 0%, #f0f9ff 58%, #fffbeb 100%); -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    .top-ribbon { position: relative; z-index: 1; height: 6px; width: 100%; background: linear-gradient(270deg, #0ea5e9 0%, #22d3ee 50%, #f59e0b 100%); }
    .card-watermark { position: absolute; left: 0; right: 0; top: 34px; margin: 0 auto; height: 126px; width: auto; object-fit: contain; opacity: 0.24; pointer-events: none; z-index: 0; }
    .card-header, .card-fields, .card-footer { position: relative; z-index: 1; }
    .card-header { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 7px 14px 6px; border-bottom: 1px solid rgba(186, 230, 253, 0.8); background: rgba(255, 255, 255, 0.65); }
    .brand-row { display: flex; align-items: center; gap: 8px; }
    .header-logo { width: 46px; height: 46px; object-fit: contain; flex-shrink: 0; }
    .brand-title { font-weight: 800; font-size: 14px; line-height: 1.15; }
    .brand-edifice { color: #0369a1; }
    .brand-elite { color: #f59e0b; }
    .brand-sub { font-size: 9.5px; font-weight: 700; color: #475569; }
    .badge-student { padding: 2px 10px; border-radius: 999px; background: #0284c7; color: #fff; font-size: 10px; font-weight: 800; }
    .badge-pkg { padding: 2px 10px; border-radius: 999px; background: #059669; color: #fff; font-size: 10px; font-weight: 800; }
    .card-fields { padding: 7px 16px; font-size: 12.5px; font-weight: 700; line-height: 1.65; color: #020617; }
    .field-row { display: flex; align-items: center; gap: 6px; }
    .dot-sky { width: 6px; height: 6px; border-radius: 999px; background: #0ea5e9; flex-shrink: 0; }
    .dot-amber { width: 6px; height: 6px; border-radius: 999px; background: #f59e0b; flex-shrink: 0; }
    .pkg-fields { text-align: center; padding: 6px 12px; }
    .subj { font-weight: 800; font-size: 14.5px; color: #020617; }
    .teacher { font-size: 11.5px; color: #334155; font-weight: 700; margin-top: 2px; }
    .pkg-pill { display: inline-block; margin-top: 4px; padding: 2px 10px; border-radius: 999px; background: rgba(240, 249, 255, 0.95); border: 1px solid #bae6fd; font-size: 11px; color: #075985; font-weight: 800; }
    .card-footer { text-align: center; }
    .barcode-wrap { padding: 2px 12px 6px; }
    .barcode-box { display: inline-block; background: rgba(255, 255, 255, 0.95); border: 1px solid rgba(186, 230, 253, 0.85); border-radius: 8px; padding: 2px 10px; }
    .barcode-box svg { max-width: 100%; height: auto; display: block; }
    .phone-bar { background: #0f172a; color: #fff; padding: 4px 10px; font-size: 10.5px; font-weight: 700; display: flex; align-items: center; justify-content: center; gap: 6px; }
    .phone-num { color: #fcd34d; letter-spacing: 0.03em; }
    @media print {
      .toolbar { display: none !important; }
      .a4-page { padding: 0; }
    }
  `;

  const handleDownloadPrintableHtml = async () => {
    const container = cardsContainerRef.current;
    if (!container || barcodes.length === 0) return;

    await markCurrentBatchPrinted(barcodes);

    const svgMap = new Map<string, string>();
    const cardEls = container.querySelectorAll<HTMLElement>('[data-barcode-card]');
    cardEls.forEach((el) => {
      const code = el.dataset.barcodeCard;
      const svg = el.querySelector('svg');
      if (code && svg) {
        svgMap.set(code, svg.outerHTML);
      }
    });

    const logoSrc = escapeHtml(transparentLogoUrl || LOGO_PATH);
    const pagesHtml = pages
      .map(
        (pageCards) => `
      <section class="a4-page">
        <div class="cards-grid">
          ${pageCards
            .map(
              (code) => `
            <div class="card">
              <div class="top-ribbon"></div>
              <img class="card-watermark" src="${logoSrc}" alt="" aria-hidden="true" />
              <div class="card-header">
                <div class="brand-row">
                  <img class="header-logo" src="${logoSrc}" alt="" />
                  <div>
                    <div class="brand-title"><span class="brand-edifice">Edifice</span> <span class="brand-elite">Elite</span></div>
                    <div class="brand-sub">مدرسة إيديفيس إيليت</div>
                  </div>
                </div>
                <span class="badge-student">بطاقة التلميذ</span>
              </div>
              <div class="card-fields">
                <div class="field-row"><span class="dot-sky"></span><span>الإسم : ............................................</span></div>
                <div class="field-row"><span class="dot-amber"></span><span>اللقب : ............................................</span></div>
                <div class="field-row"><span class="dot-sky"></span><span>السنة : ............................................</span></div>
              </div>
              <div class="card-footer">
                <div class="barcode-wrap">
                  <div class="barcode-box" dir="ltr">${svgMap.get(code) || escapeHtml(code)}</div>
                </div>
                <div class="phone-bar">
                  <span>للاتصال بالمدرسة:</span>
                  <span class="phone-num" dir="ltr">${escapeHtml(SCHOOL_PHONE)}</span>
                </div>
              </div>
            </div>`
            )
            .join('')}
        </div>
      </section>`
      )
      .join('');

    const htmlDoc = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <title>بطاقات التلاميذ — EDIFICE ELITE</title>
  <style>${buildSharedCardHtmlStyles('#38bdf8')}</style>
</head>
<body>
  <div class="toolbar">
    <button type="button" onclick="window.print()">طباعة البطاقات</button>
  </div>
  ${pagesHtml}
</body>
</html>`;

    const blob = new Blob([htmlDoc], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `edifice-cards-${new Date().toISOString().slice(0, 10)}.html`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    notify('success', 'تم تنزيل ملف البطاقات الجاهز للطباعة');
  };

  // Package barcodes print / preview / export handlers
  const handlePackagePrint = async () => {
    try {
      await triggerPrintPage();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر بدء الطباعة');
    }
  };

  const handlePackagePreview = async () => {
    if (hasDesktopPdf) {
      setPdfBusy(true);
      try {
        await previewPrintPdf();
      } catch (err) {
        notify('error', err instanceof Error ? err.message : 'تعذر فتح معاينة PDF');
      } finally {
        setPdfBusy(false);
      }
      return;
    }
    setPkgPreviewOpen(true);
  };

  const handlePackageSavePdf = async () => {
    setPdfBusy(true);
    try {
      const savedPath = await savePrintPdf();
      if (savedPath) {
        notify('success', 'تم حفظ ملف باركودات الباقات بصيغة PDF');
      }
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر حفظ ملف PDF');
    } finally {
      setPdfBusy(false);
    }
  };

  const handleDownloadPackageHtml = () => {
    const container = pkgContainerRef.current;
    if (!container || selectedPackages.length === 0) return;

    const svgMap = new Map<string, string>();
    const cardEls = container.querySelectorAll<HTMLElement>('[data-package-barcode]');
    cardEls.forEach((el) => {
      const code = el.dataset.packageBarcode;
      const svg = el.querySelector('svg');
      if (code && svg) {
        svgMap.set(code, svg.outerHTML);
      }
    });

    const logoSrc = escapeHtml(transparentLogoUrl || LOGO_PATH);
    const pagesHtml = packagePages
      .map(
        (pagePkgs) => `
      <section class="a4-page">
        <div class="cards-grid">
          ${pagePkgs
            .map((p) => {
              const subj = subjectMap.get(p.subjectId);
              return `
            <div class="card">
              <div class="top-ribbon"></div>
              <img class="card-watermark" src="${logoSrc}" alt="" aria-hidden="true" />
              <div class="card-header">
                <div class="brand-row">
                  <img class="header-logo" src="${logoSrc}" alt="" />
                  <div>
                    <div class="brand-title"><span class="brand-edifice">Edifice</span> <span class="brand-elite">Elite</span></div>
                    <div class="brand-sub">مدرسة إيديفيس إيليت</div>
                  </div>
                </div>
                <span class="badge-pkg">الدفع بالحصة</span>
              </div>
              <div class="card-fields pkg-fields">
                <div class="subj">${escapeHtml(subj?.name || '')} (${escapeHtml(subj?.level || '')})</div>
                <div class="teacher">الأستاذ: ${escapeHtml(subj?.teacherName || '')}</div>
                <div class="pkg-pill">${escapeHtml(p.name)} — ${dropInSessionPrice} دج / حصة</div>
              </div>
              <div class="card-footer">
                <div class="barcode-wrap">
                  <div class="barcode-box" dir="ltr">${svgMap.get(p.barcode) || escapeHtml(p.barcode)}</div>
                </div>
                <div class="phone-bar">
                  <span>للاتصال بالمدرسة:</span>
                  <span class="phone-num" dir="ltr">${escapeHtml(SCHOOL_PHONE)}</span>
                </div>
              </div>
            </div>`;
            })
            .join('')}
        </div>
      </section>`
      )
      .join('');

    const htmlDoc = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <title>باركودات الباقات (الدفع بالحصة) — EDIFICE ELITE</title>
  <style>${buildSharedCardHtmlStyles('#0ea5e9')}</style>
</head>
<body>
  <div class="toolbar">
    <button type="button" onclick="window.print()">طباعة باركودات الباقات</button>
  </div>
  ${pagesHtml}
</body>
</html>`;

    const blob = new Blob([htmlDoc], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `edifice-packages-barcodes-${new Date().toISOString().slice(0, 10)}.html`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    notify('success', 'تم تنزيل ملف باركودات الباقات الجاهز للطباعة');
  };

  const handleObserverPrint = async () => {
    try {
      await triggerPrintPage();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر بدء الطباعة');
    }
  };

  const handleObserverPreview = async () => {
    if (hasDesktopPdf) {
      setPdfBusy(true);
      try {
        await previewPrintPdf();
      } catch (err) {
        notify('error', err instanceof Error ? err.message : 'تعذر فتح معاينة PDF');
      } finally {
        setPdfBusy(false);
      }
      return;
    }
    setObsPreviewOpen(true);
  };

  const handleObserverSavePdf = async () => {
    setPdfBusy(true);
    try {
      const savedPath = await savePrintPdf();
      if (savedPath) {
        notify('success', 'تم حفظ ملف بطاقات المراقبين بصيغة PDF');
      }
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر حفظ ملف PDF');
    } finally {
      setPdfBusy(false);
    }
  };

  const handleDownloadObserverHtml = async () => {
    const container = obsContainerRef.current;
    if (!container || selectedObservers.length === 0) return;

    const svgByObserverId = new Map<number, string>();
    const cardEls = container.querySelectorAll<HTMLElement>('[data-observer-badge]');
    cardEls.forEach((el) => {
      const obsId = Number(el.dataset.observerBadge);
      const svg = el.querySelector('svg');
      if (obsId && svg) {
        svgByObserverId.set(obsId, svg.outerHTML);
      }
    });

    try {
      const htmlDoc = await buildObserverBadgesPrintableHtml({
        observers: selectedObservers,
        getQrPayload: getObserverQrPayload,
        svgByObserverId,
        logoSrc: transparentLogoUrl || LOGO_PATH,
      });

      const blob = new Blob([htmlDoc], { type: 'text/html;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `edifice-observers-login-${new Date().toISOString().slice(0, 10)}.html`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      notify('success', 'تم تنزيل ملف بطاقات دخول المراقبين الجاهز للطباعة');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر تجهيز ملف الطباعة');
    }
  };

  const handleStaffPrint = async () => {
    try {
      await triggerPrintPage();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر بدء الطباعة');
    }
  };

  const handleStaffPreview = async () => {
    if (hasDesktopPdf) {
      setPdfBusy(true);
      try {
        await previewPrintPdf();
      } catch (err) {
        notify('error', err instanceof Error ? err.message : 'تعذر فتح معاينة PDF');
      } finally {
        setPdfBusy(false);
      }
      return;
    }
    setStaffPreviewOpen(true);
  };

  const handleStaffSavePdf = async () => {
    setPdfBusy(true);
    try {
      const savedPath = await savePrintPdf();
      if (savedPath) {
        notify('success', 'تم حفظ ملف بطاقات الموظفين بصيغة PDF');
      }
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر حفظ ملف PDF');
    } finally {
      setPdfBusy(false);
    }
  };

  const handleDownloadStaffHtml = () => {
    const container = staffContainerRef.current;
    if (!container || selectedStaff.length === 0) return;

    const svgByStaffId = new Map<number, string>();
    const cardEls = container.querySelectorAll<HTMLElement>('[data-staff-badge]');
    cardEls.forEach((el) => {
      const staffId = Number(el.dataset.staffBadge);
      const svg = el.querySelector('svg');
      if (staffId && svg) {
        svgByStaffId.set(staffId, svg.outerHTML);
      }
    });

    const htmlDoc = buildStaffBadgesPrintableHtml({
      staffList: selectedStaff,
      svgByStaffId,
      logoSrc: transparentLogoUrl || LOGO_PATH,
    });

    const blob = new Blob([htmlDoc], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `edifice-staff-badges-${new Date().toISOString().slice(0, 10)}.html`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    notify('success', 'تم تنزيل ملف بطاقات الموظفين الجاهز للطباعة');
  };

  return (
    <div className="space-y-6">
      {/* Mode Switcher */}
      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex flex-wrap bg-white p-1.5 rounded-2xl border border-blue-100 shadow-sm gap-1">
          <button
            type="button"
            onClick={() => setActiveTab('student_cards')}
            className={`px-4 py-2 rounded-xl text-sm font-bold flex items-center gap-2 transition-colors ${
              activeTab === 'student_cards'
                ? 'bg-[#1d4ed8] text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-900 hover:bg-blue-50'
            }`}
          >
            <QrCode className="w-4 h-4" />
            <span>بطاقات التلاميذ</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('package_barcodes')}
            className={`px-4 py-2 rounded-xl text-sm font-bold flex items-center gap-2 transition-colors ${
              activeTab === 'package_barcodes'
                ? 'bg-[#1d4ed8] text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-900 hover:bg-blue-50'
            }`}
          >
            <Package className="w-4 h-4" />
            <span>باركودات الباقات (الدفع بالحصة)</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('staff_badges')}
            className={`px-4 py-2 rounded-xl text-sm font-bold flex items-center gap-2 transition-colors ${
              activeTab === 'staff_badges'
                ? 'bg-teal-700 text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-900 hover:bg-blue-50'
            }`}
          >
            <BadgeCheck className="w-4 h-4" />
            <span>بطاقات الموظفين</span>
          </button>
          {isDirector && (
            <button
              type="button"
              onClick={() => setActiveTab('observer_badges')}
              className={`px-4 py-2 rounded-xl text-sm font-bold flex items-center gap-2 transition-colors ${
                activeTab === 'observer_badges'
                  ? 'bg-[#1d4ed8] text-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-blue-50'
              }`}
            >
              <UserCheck className="w-4 h-4" />
              <span>بطاقات دخول المراقبين</span>
            </button>
          )}
        </div>
      </div>

      {activeTab === 'student_cards' ? (
        <>
          <div className="no-print space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h1 className="font-display text-2xl font-bold text-slate-900">
                  طباعة بطاقات التلاميذ
                </h1>
                <p className="text-sm text-slate-500 mt-0.5">
                  كل بطاقة تُسجَّل نهائياً في القاعدة ولا يُعاد إنشاؤها أبداً — اطبع على ورقة بيضاء ثم قص البطاقات
                </p>
              </div>

              {stats && (
                <div className="bg-blue-50 border border-blue-200 rounded-xl px-4 py-2.5 flex items-center gap-2.5 text-xs font-semibold text-blue-900">
                  <ShieldCheck className="w-4 h-4 text-blue-700 shrink-0" />
                  <span className="tabular-nums">
                    بطاقات مطبوعة ومحفوظة نهائياً: {stats.totalPrinted} · إجمالي المُصدرة:{' '}
                    {stats.totalIssued}
                  </span>
                </div>
              )}
            </div>

            <div className="bg-white rounded-2xl border border-blue-100 p-5 flex flex-wrap items-end gap-3">
              <div>
                <label htmlFor="cards-count" className="block text-sm font-semibold text-slate-700 mb-1.5">
                  عدد البطاقات (8 في كل ورقة)
                </label>
                <input
                  id="cards-count"
                  type="number"
                  min={1}
                  max={120}
                  value={count}
                  onChange={(e) => setCount(Math.max(1, Math.min(120, Number(e.target.value) || 1)))}
                  className="w-40 px-3.5 py-2.5 rounded-xl border border-blue-200 text-sm tabular-nums"
                />
              </div>

              <button
                type="button"
                disabled={busy}
                onClick={handleGenerate}
                className="px-5 py-2.5 rounded-xl bg-[#1d4ed8] hover:bg-blue-800 text-white font-semibold text-sm flex items-center gap-2"
              >
                <Sparkles className="w-4 h-4" />
                <span>إنشاء باركودات جديدة</span>
              </button>

              {barcodes.length > 0 && (
                <>
                  <button
                    type="button"
                    disabled={pdfBusy}
                    onClick={handlePreview}
                    className="px-5 py-2.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 font-semibold text-sm flex items-center gap-2"
                  >
                    <Eye className="w-4 h-4" />
                    <span>{hasDesktopPdf ? 'معاينة PDF للطباعة' : 'معاينة قبل الطباعة'}</span>
                  </button>

                  {hasDesktopPdf && (
                    <button
                      type="button"
                      disabled={pdfBusy}
                      onClick={handleSavePdf}
                      className="px-4 py-2.5 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 font-semibold text-sm flex items-center gap-2"
                    >
                      <FileDown className="w-4 h-4" />
                      <span>حفظ PDF</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={handleDirectPrint}
                    className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-sm flex items-center gap-2"
                  >
                    <Printer className="w-4 h-4" />
                    <span>{batchPrinted ? 'إعادة طباعة الدفعة' : 'طباعة'}</span>
                  </button>
                </>
              )}
            </div>

            {barcodes.length > 0 && batchPrinted && (
              <div className="bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-xl px-4 py-3 text-sm font-semibold flex items-center gap-2.5">
                <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                <span>
                  تم اعتماد طباعة هذه البطاقات وحفظ أرقامها نهائياً — لن يُعاد إنشاؤها أبداً. لطباعة بطاقات جديدة اضغط «إنشاء باركودات جديدة».
                </span>
              </div>
            )}
          </div>

          {barcodes.length === 0 ? (
            <div className="bg-white rounded-2xl border border-blue-100 p-10 text-center text-sm text-slate-500 no-print">
              اضغط «إنشاء باركودات جديدة» لمعاينة البطاقات الجاهزة للطباعة.
            </div>
          ) : (
            <div ref={cardsContainerRef} className="space-y-8 print:space-y-0">
              {pages.map((pageCards, pIdx) => (
                <div
                  key={pIdx}
                  className="bg-white p-6 rounded-2xl border border-blue-100 print:border-0 print:p-0 print:rounded-none print:shadow-none break-after-page last:break-after-auto"
                >
                  <div className="grid grid-cols-2 gap-4 print:gap-3">
                    {pageCards.map((code) => (
                      <StudentPrintableCard
                        key={code}
                        code={code}
                        logoSrc={transparentLogoUrl}
                        withDataAttr
                      />
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}

          {previewOpen && barcodes.length > 0 && (
            <div className="no-print fixed inset-0 z-50 bg-slate-900/60 flex flex-col p-4 md:p-6">
              <div className="bg-white rounded-2xl border border-blue-200 max-w-5xl w-full mx-auto flex flex-col max-h-full shadow-2xl overflow-hidden">
                <div className="px-5 py-3.5 border-b border-blue-100 flex flex-wrap items-center justify-between gap-3 bg-blue-50/60">
                  <div>
                    <h2 className="font-display text-lg font-bold text-slate-900">
                      معاينة الطباعة — ورق A4
                    </h2>
                    <p className="text-xs text-slate-600 tabular-nums">
                      {barcodes.length} بطاقة موزعة على {pages.length} صفحة
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleDownloadPrintableHtml}
                      className="px-3.5 py-2 rounded-xl border border-blue-200 bg-white hover:bg-blue-50 text-blue-800 text-xs font-bold flex items-center gap-1.5"
                    >
                      <Download className="w-4 h-4" />
                      <span>تنزيل نسخة جاهزة للطباعة (HTML)</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleDirectPrint}
                      className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5"
                    >
                      <Printer className="w-4 h-4" />
                      <span>طباعة الآن</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setPreviewOpen(false)}
                      aria-label="إغلاق المعاينة"
                      className="p-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-slate-600"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                <div className="overflow-y-auto bg-slate-200/75 p-4 md:p-6 space-y-6">
                  {pages.map((pageCards, pIdx) => (
                    <div key={pIdx} className="max-w-[794px] mx-auto space-y-2">
                      <div className="text-xs font-bold text-slate-600 text-center tabular-nums">
                        صفحة {pIdx + 1} من {pages.length}
                      </div>
                      <div className="bg-white rounded-lg shadow-md border border-slate-300 p-6">
                        <div className="grid grid-cols-2 gap-3">
                          {pageCards.map((code) => (
                            <StudentPrintableCard
                              key={code}
                              code={code}
                              logoSrc={transparentLogoUrl}
                              compact
                            />
                          ))}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </>
      ) : activeTab === 'package_barcodes' ? (
        <>
          <div className="no-print space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h1 className="font-display text-2xl font-bold text-slate-900">
                  طباعة باركودات الباقات (الدفع بالحصة)
                </h1>
                <p className="text-sm text-slate-500 mt-0.5">
                  لكل باقة باركود خاص بها — عند مسحه في ماسح الحضور يطلب فقط اسم التلميذ ويسجل الحصة مباشرة في أرباح اليوم والساعتين
                </p>
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-blue-100 p-5 space-y-4">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div className="flex flex-wrap items-end gap-3">
                  <div>
                    <label htmlFor="pkg-subj-filter" className="block text-xs font-semibold text-slate-600 mb-1">
                      تصفية حسب المادة
                    </label>
                    <select
                      id="pkg-subj-filter"
                      value={subjectFilter}
                      onChange={(e) => setSubjectFilter(e.target.value)}
                      className="px-3.5 py-2.5 rounded-xl border border-blue-200 bg-white text-sm"
                    >
                      <option value="all">جميع المواد ({packages.length})</option>
                      {subjects.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name} ({s.level}) — {s.teacherName}
                        </option>
                      ))}
                    </select>
                  </div>

                  <button
                    type="button"
                    onClick={selectAllFilteredPackages}
                    className="px-3.5 py-2.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 text-xs font-bold"
                  >
                    تحديد الكل
                  </button>
                  <button
                    type="button"
                    onClick={clearFilteredPackages}
                    className="px-3.5 py-2.5 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-600 text-xs font-bold"
                  >
                    إلغاء التحديد
                  </button>
                </div>

                {selectedPackages.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={pdfBusy}
                      onClick={handlePackagePreview}
                      className="px-4 py-2.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 font-semibold text-sm flex items-center gap-2"
                    >
                      <Eye className="w-4 h-4" />
                      <span>{hasDesktopPdf ? 'معاينة PDF للطباعة' : 'معاينة قبل الطباعة'}</span>
                    </button>

                    {hasDesktopPdf && (
                      <button
                        type="button"
                        disabled={pdfBusy}
                        onClick={handlePackageSavePdf}
                        className="px-4 py-2.5 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 font-semibold text-sm flex items-center gap-2"
                      >
                        <FileDown className="w-4 h-4" />
                        <span>حفظ PDF</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={handlePackagePrint}
                      className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-sm flex items-center gap-2"
                    >
                      <Printer className="w-4 h-4" />
                      <span>طباعة ({selectedPackages.length})</span>
                    </button>
                  </div>
                )}
              </div>

              {filteredPackages.length > 0 && (
                <div className="flex flex-wrap gap-2 pt-1">
                  {filteredPackages.map((p) => {
                    const subj = subjectMap.get(p.subjectId);
                    const checked = selectedPkgIds.includes(p.id);
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => togglePackageSelection(p.id)}
                        className={`px-3 py-2 rounded-xl border text-xs font-semibold transition-colors flex items-center gap-2 ${
                          checked
                            ? 'bg-blue-50 border-blue-400 text-blue-900'
                            : 'bg-white border-slate-200 text-slate-500 hover:bg-slate-50'
                        }`}
                      >
                        <span
                          className={`w-3.5 h-3.5 rounded flex items-center justify-center text-[10px] ${
                            checked ? 'bg-[#1d4ed8] text-white' : 'border border-slate-300'
                          }`}
                        >
                          {checked ? '✓' : ''}
                        </span>
                        <span>
                          {subj?.name} ({subj?.level}) — {p.name} ({dropInSessionPrice} دج/حصة)
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {selectedPackages.length === 0 ? (
            <div className="bg-white rounded-2xl border border-blue-100 p-10 text-center text-sm text-slate-500 no-print">
              اختر باقة واحدة على الأقل لعرض وطباعة باركودها.
            </div>
          ) : (
            <div ref={pkgContainerRef} className="space-y-8 print:space-y-0">
              {packagePages.map((pagePkgs, pIdx) => (
                <div
                  key={pIdx}
                  className="bg-white p-6 rounded-2xl border border-blue-100 print:border-0 print:p-0 print:rounded-none print:shadow-none break-after-page last:break-after-auto"
                >
                  <div className="grid grid-cols-2 gap-4 print:gap-3">
                    {pagePkgs.map((p) => (
                      <PackagePrintableCard
                        key={p.id}
                        pkg={p}
                        subject={subjectMap.get(p.subjectId)}
                        dropInSessionPrice={dropInSessionPrice}
                        logoSrc={transparentLogoUrl}
                        withDataAttr
                      />
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}

          {pkgPreviewOpen && selectedPackages.length > 0 && (
            <div className="no-print fixed inset-0 z-50 bg-slate-900/60 flex flex-col p-4 md:p-6">
              <div className="bg-white rounded-2xl border border-blue-200 max-w-5xl w-full mx-auto flex flex-col max-h-full shadow-2xl overflow-hidden">
                <div className="px-5 py-3.5 border-b border-blue-100 flex flex-wrap items-center justify-between gap-3 bg-blue-50/60">
                  <div>
                    <h2 className="font-display text-lg font-bold text-slate-900">
                      معاينة طباعة باركودات الباقات — ورق A4
                    </h2>
                    <p className="text-xs text-slate-600 tabular-nums">
                      {selectedPackages.length} باقة موزعة على {packagePages.length} صفحة
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleDownloadPackageHtml}
                      className="px-3.5 py-2 rounded-xl border border-blue-200 bg-white hover:bg-blue-50 text-blue-800 text-xs font-bold flex items-center gap-1.5"
                    >
                      <Download className="w-4 h-4" />
                      <span>تنزيل نسخة جاهزة للطباعة (HTML)</span>
                    </button>
                    <button
                      type="button"
                      onClick={handlePackagePrint}
                      className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5"
                    >
                      <Printer className="w-4 h-4" />
                      <span>طباعة الآن</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setPkgPreviewOpen(false)}
                      aria-label="إغلاق المعاينة"
                      className="p-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-slate-600"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                <div className="overflow-y-auto bg-slate-200/75 p-4 md:p-6 space-y-6">
                  {packagePages.map((pagePkgs, pIdx) => (
                    <div key={pIdx} className="max-w-[794px] mx-auto space-y-2">
                      <div className="text-xs font-bold text-slate-600 text-center tabular-nums">
                        صفحة {pIdx + 1} من {packagePages.length}
                      </div>
                      <div className="bg-white rounded-lg shadow-md border border-slate-300 p-6">
                        <div className="grid grid-cols-2 gap-3">
                          {pagePkgs.map((p) => (
                            <PackagePrintableCard
                              key={p.id}
                              pkg={p}
                              subject={subjectMap.get(p.subjectId)}
                              dropInSessionPrice={dropInSessionPrice}
                              logoSrc={transparentLogoUrl}
                              compact
                            />
                          ))}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </>
      ) : activeTab === 'staff_badges' ? (
        <>
          <div className="no-print space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h1 className="font-display text-2xl font-bold text-slate-900">
                  طباعة بطاقات الموظفين (الحضور والانصراف)
                </h1>
                <p className="text-sm text-slate-500 mt-0.5">
                  تحمل كل بطاقة باركود EAN-13 خاصاً بالموظف (يبدأ بـ 203) يُقرأ مباشرة عند الدخول والانصراف
                </p>
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-blue-100 p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setStaffActiveOnly((v) => !v)}
                    className={`px-3.5 py-2.5 rounded-xl border text-xs font-bold transition-colors ${
                      staffActiveOnly
                        ? 'bg-teal-50 border-teal-400 text-teal-900'
                        : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    {staffActiveOnly ? 'النشطون فقط ✓' : 'عرض الكل'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedStaffIds(visibleStaff.map((s) => s.id))}
                    className="px-3.5 py-2.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 text-xs font-bold"
                  >
                    تحديد الكل
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedStaffIds([])}
                    className="px-3.5 py-2.5 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-600 text-xs font-bold"
                  >
                    إلغاء التحديد
                  </button>
                </div>

                {selectedStaff.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={pdfBusy}
                      onClick={handleStaffPreview}
                      className="px-4 py-2.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 font-semibold text-sm flex items-center gap-2"
                    >
                      <Eye className="w-4 h-4" />
                      <span>{hasDesktopPdf ? 'معاينة PDF للطباعة' : 'معاينة قبل الطباعة'}</span>
                    </button>

                    {hasDesktopPdf && (
                      <button
                        type="button"
                        disabled={pdfBusy}
                        onClick={handleStaffSavePdf}
                        className="px-4 py-2.5 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 font-semibold text-sm flex items-center gap-2"
                      >
                        <FileDown className="w-4 h-4" />
                        <span>حفظ PDF</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={handleDownloadStaffHtml}
                      className="px-4 py-2.5 rounded-xl border border-teal-200 bg-white hover:bg-teal-50 text-teal-800 font-semibold text-sm flex items-center gap-2"
                    >
                      <Download className="w-4 h-4" />
                      <span>تنزيل للطباعة</span>
                    </button>

                    <button
                      type="button"
                      onClick={handleStaffPrint}
                      className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-sm flex items-center gap-2"
                    >
                      <Printer className="w-4 h-4" />
                      <span>طباعة ({selectedStaff.length})</span>
                    </button>
                  </div>
                )}
              </div>

              {visibleStaff.length > 0 && (
                <div className="flex flex-wrap gap-2 pt-1">
                  {visibleStaff.map((st) => {
                    const checked = selectedStaffIds.includes(st.id);
                    return (
                      <button
                        key={st.id}
                        type="button"
                        onClick={() => toggleStaffSelection(st.id)}
                        className={`px-3 py-2 rounded-xl border text-xs font-semibold transition-colors flex items-center gap-2 ${
                          checked
                            ? 'bg-teal-50 border-teal-400 text-teal-900'
                            : 'bg-white border-slate-200 text-slate-500 hover:bg-slate-50'
                        }`}
                      >
                        <span
                          className={`w-3.5 h-3.5 rounded flex items-center justify-center text-[10px] ${
                            checked ? 'bg-teal-700 text-white' : 'border border-slate-300'
                          }`}
                        >
                          {checked ? '✓' : ''}
                        </span>
                        <span>
                          {st.fullName} ({st.roleTitle})
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {visibleStaff.length === 0 ? (
            <div className="bg-white rounded-2xl border border-blue-100 p-10 text-center text-sm text-slate-500 no-print">
              لا يوجد موظفون مسجلون حالياً. يمكنك إضافة الموظفين من صفحة «حضور الموظفين».
            </div>
          ) : selectedStaff.length === 0 ? (
            <div className="bg-white rounded-2xl border border-blue-100 p-10 text-center text-sm text-slate-500 no-print">
              اختر موظفاً واحداً على الأقل لعرض وطباعة بطاقته.
            </div>
          ) : (
            <div ref={staffContainerRef} className="space-y-8 print:space-y-0">
              {staffPages.map((pageStaff, pIdx) => (
                <div
                  key={pIdx}
                  className="bg-white p-6 rounded-2xl border border-blue-100 print:border-0 print:p-0 print:rounded-none print:shadow-none break-after-page last:break-after-auto"
                >
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 print:grid-cols-2 print:gap-3">
                    {pageStaff.map((st) => (
                      <StaffBadgePrintableCard
                        key={st.id}
                        staff={st}
                        logoSrc={transparentLogoUrl}
                        withDataAttr
                      />
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}

          {staffPreviewOpen && selectedStaff.length > 0 && (
            <div className="no-print fixed inset-0 z-50 bg-slate-900/60 flex flex-col p-4 md:p-6">
              <div className="bg-white rounded-2xl border border-teal-200 max-w-5xl w-full mx-auto flex flex-col max-h-full shadow-2xl overflow-hidden">
                <div className="px-5 py-3.5 border-b border-teal-100 flex flex-wrap items-center justify-between gap-3 bg-teal-50/60">
                  <div>
                    <h2 className="font-display text-lg font-bold text-slate-900">
                      معاينة طباعة بطاقات الموظفين — ورق A4
                    </h2>
                    <p className="text-xs text-slate-600 tabular-nums">
                      {selectedStaff.length} بطاقة موزعة على {staffPages.length} صفحة
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleDownloadStaffHtml}
                      className="px-3.5 py-2 rounded-xl border border-teal-200 bg-white hover:bg-teal-50 text-teal-800 text-xs font-bold flex items-center gap-1.5"
                    >
                      <Download className="w-4 h-4" />
                      <span>تنزيل نسخة جاهزة للطباعة (HTML)</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleStaffPrint}
                      className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5"
                    >
                      <Printer className="w-4 h-4" />
                      <span>طباعة الآن</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setStaffPreviewOpen(false)}
                      aria-label="إغلاق المعاينة"
                      className="p-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-slate-600"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                <div className="overflow-y-auto bg-slate-200/75 p-4 md:p-6 space-y-6">
                  {staffPages.map((pageStaff, pIdx) => (
                    <div key={pIdx} className="max-w-[794px] mx-auto space-y-2">
                      <div className="text-xs font-bold text-slate-600 text-center tabular-nums">
                        صفحة {pIdx + 1} من {staffPages.length}
                      </div>
                      <div className="bg-white rounded-lg shadow-md border border-slate-300 p-6">
                        <div className="grid grid-cols-2 gap-3">
                          {pageStaff.map((st) => (
                            <StaffBadgePrintableCard
                              key={st.id}
                              staff={st}
                              logoSrc={transparentLogoUrl}
                              compact
                            />
                          ))}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </>
      ) : (
        <>
          <div className="no-print space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h1 className="font-display text-2xl font-bold text-slate-900">
                  طباعة بطاقات دخول المراقبين
                </h1>
                <p className="text-sm text-slate-500 mt-0.5">
                  تضم كل بطاقة باركود الدخول السريع لقارئ USB ورمز QR للربط والدخول المباشر من الكاميرا لأي جهاز مراقب
                </p>
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-blue-100 p-5 space-y-4">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div className="flex flex-wrap items-end gap-3">
                  <div>
                    <label htmlFor="obs-lan-url" className="block text-xs font-semibold text-slate-600 mb-1">
                      عنوان الخادم داخل رمز QR
                    </label>
                    <select
                      id="obs-lan-url"
                      dir="ltr"
                      value={effectiveLanUrl}
                      onChange={(e) => setSelectedLanUrl(e.target.value)}
                      className="px-3 py-2.5 rounded-xl border border-blue-200 bg-white text-xs font-mono text-slate-800"
                    >
                      {(lanAddresses.length > 0
                        ? Array.from(new Set([...lanAddresses, window.location.origin]))
                        : [window.location.origin]
                      ).map((addr) => (
                        <option key={addr} value={addr}>
                          {addr}
                        </option>
                      ))}
                    </select>
                  </div>

                  <button
                    type="button"
                    onClick={() => setSelectedObserverIds(observers.map((o) => o.id))}
                    className="px-3.5 py-2.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 text-xs font-bold"
                  >
                    تحديد الكل
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedObserverIds([])}
                    className="px-3.5 py-2.5 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-600 text-xs font-bold"
                  >
                    إلغاء التحديد
                  </button>
                </div>

                {selectedObservers.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={pdfBusy}
                      onClick={handleObserverPreview}
                      className="px-4 py-2.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 font-semibold text-sm flex items-center gap-2"
                    >
                      <Eye className="w-4 h-4" />
                      <span>{hasDesktopPdf ? 'معاينة PDF للطباعة' : 'معاينة قبل الطباعة'}</span>
                    </button>

                    {hasDesktopPdf && (
                      <button
                        type="button"
                        disabled={pdfBusy}
                        onClick={handleObserverSavePdf}
                        className="px-4 py-2.5 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 font-semibold text-sm flex items-center gap-2"
                      >
                        <FileDown className="w-4 h-4" />
                        <span>حفظ PDF</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={handleDownloadObserverHtml}
                      className="px-4 py-2.5 rounded-xl border border-blue-200 bg-white hover:bg-blue-50 text-blue-800 font-semibold text-sm flex items-center gap-2"
                    >
                      <Download className="w-4 h-4" />
                      <span>تنزيل للطباعة</span>
                    </button>

                    <button
                      type="button"
                      onClick={handleObserverPrint}
                      className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-sm flex items-center gap-2"
                    >
                      <Printer className="w-4 h-4" />
                      <span>طباعة ({selectedObservers.length})</span>
                    </button>
                  </div>
                )}
              </div>

              {observers.length > 0 && (
                <div className="flex flex-wrap gap-2 pt-1">
                  {observers.map((obs) => {
                    const checked = selectedObserverIds.includes(obs.id);
                    return (
                      <button
                        key={obs.id}
                        type="button"
                        onClick={() => toggleObserverSelection(obs.id)}
                        className={`px-3 py-2 rounded-xl border text-xs font-semibold transition-colors flex items-center gap-2 ${
                          checked
                            ? 'bg-indigo-50 border-indigo-400 text-indigo-900'
                            : 'bg-white border-slate-200 text-slate-500 hover:bg-slate-50'
                        }`}
                      >
                        <span
                          className={`w-3.5 h-3.5 rounded flex items-center justify-center text-[10px] ${
                            checked ? 'bg-indigo-600 text-white' : 'border border-slate-300'
                          }`}
                        >
                          {checked ? '✓' : ''}
                        </span>
                        <span>{obs.name}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {observers.length === 0 ? (
            <div className="bg-white rounded-2xl border border-blue-100 p-10 text-center text-sm text-slate-500 no-print">
              لا يوجد مراقبون مسجلون حالياً. يمكنك إضافة مراقب جديد من صفحة الإدارة والمالية.
            </div>
          ) : selectedObservers.length === 0 ? (
            <div className="bg-white rounded-2xl border border-blue-100 p-10 text-center text-sm text-slate-500 no-print">
              اختر مراقباً واحداً على الأقل لعرض وطباعة بطاقة دخوله.
            </div>
          ) : (
            <div ref={obsContainerRef} className="space-y-8 print:space-y-0">
              {observerPages.map((pageObs, pIdx) => (
                <div
                  key={pIdx}
                  className="bg-white p-6 rounded-2xl border border-blue-100 print:border-0 print:p-0 print:rounded-none print:shadow-none break-after-page last:break-after-auto"
                >
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 print:grid-cols-2 print:gap-3">
                    {pageObs.map((obs) => (
                      <ObserverBadgePrintableCard
                        key={obs.id}
                        observer={obs}
                        qrPayload={getObserverQrPayload(obs)}
                        logoSrc={transparentLogoUrl}
                        withDataAttr
                      />
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}

          {obsPreviewOpen && selectedObservers.length > 0 && (
            <div className="no-print fixed inset-0 z-50 bg-slate-900/60 flex flex-col p-4 md:p-6">
              <div className="bg-white rounded-2xl border border-blue-200 max-w-5xl w-full mx-auto flex flex-col max-h-full shadow-2xl overflow-hidden">
                <div className="px-5 py-3.5 border-b border-blue-100 flex flex-wrap items-center justify-between gap-3 bg-blue-50/60">
                  <div>
                    <h2 className="font-display text-lg font-bold text-slate-900">
                      معاينة طباعة بطاقات دخول المراقبين — ورق A4
                    </h2>
                    <p className="text-xs text-slate-600 tabular-nums">
                      {selectedObservers.length} بطاقة موزعة على {observerPages.length} صفحة
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleDownloadObserverHtml}
                      className="px-3.5 py-2 rounded-xl border border-blue-200 bg-white hover:bg-blue-50 text-blue-800 text-xs font-bold flex items-center gap-1.5"
                    >
                      <Download className="w-4 h-4" />
                      <span>تنزيل نسخة جاهزة للطباعة (HTML)</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleObserverPrint}
                      className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5"
                    >
                      <Printer className="w-4 h-4" />
                      <span>طباعة الآن</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setObsPreviewOpen(false)}
                      aria-label="إغلاق المعاينة"
                      className="p-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-slate-600"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                <div className="overflow-y-auto bg-slate-200/75 p-4 md:p-6 space-y-6">
                  {observerPages.map((pageObs, pIdx) => (
                    <div key={pIdx} className="max-w-[794px] mx-auto space-y-2">
                      <div className="text-xs font-bold text-slate-600 text-center tabular-nums">
                        صفحة {pIdx + 1} من {observerPages.length}
                      </div>
                      <div className="bg-white rounded-lg shadow-md border border-slate-300 p-6">
                        <div className="grid grid-cols-2 gap-3">
                          {pageObs.map((obs) => (
                            <ObserverBadgePrintableCard
                              key={obs.id}
                              observer={obs}
                              qrPayload={getObserverQrPayload(obs)}
                              logoSrc={transparentLogoUrl}
                              compact
                            />
                          ))}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
