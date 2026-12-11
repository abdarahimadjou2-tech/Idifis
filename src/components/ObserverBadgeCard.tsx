import { Phone } from 'lucide-react';
import JsBarcode from 'jsbarcode';
import QRCode from 'qrcode';
import { BarcodeSvg } from './BarcodeSvg';
import { QrCodeImg } from './QrCodeImg';
import { SCHOOL_PHONE } from '../shared/rules';
import { UserWithBadge } from '../shared/types';

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function ObserverBadgePrintableCard({
  observer,
  qrPayload,
  logoSrc,
  compact = false,
  withDataAttr = false,
}: {
  observer: UserWithBadge;
  qrPayload: string;
  logoSrc: string;
  compact?: boolean;
  withDataAttr?: boolean;
}) {
  const badgeCode = observer.badgeCode || '';

  return (
    <div
      {...(withDataAttr ? { 'data-observer-badge': String(observer.id) } : {})}
      className={`relative overflow-hidden border-2 border-dashed border-indigo-400/90 rounded-xl flex flex-col justify-between bg-gradient-to-br from-white via-sky-50/45 to-amber-50/30 break-inside-avoid ${
        compact ? 'min-h-[205px]' : 'min-h-[222px] print:min-h-[205px]'
      }`}
    >
      {/* Top luxury accent ribbon */}
      <div className="relative z-10 h-1.5 w-full bg-gradient-to-l from-indigo-600 via-sky-500 to-amber-400" />

      {/* Full transparent logo watermark (emblem + Edifice Elite wordmark) */}
      <img
        src={logoSrc}
        alt=""
        aria-hidden="true"
        className="pointer-events-none select-none absolute inset-x-0 top-8 mx-auto h-[108px] w-auto object-contain opacity-[0.22] z-0"
      />

      {/* Executive Card Header */}
      <div className="relative z-10 flex items-center justify-between gap-2 px-3.5 pt-2 pb-1.5 border-b border-indigo-200/70 bg-white/65">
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
        <span className="px-2.5 py-0.5 rounded-full bg-indigo-600 text-white text-[10px] font-extrabold shrink-0 shadow-xs">
          بطاقة دخول المراقب
        </span>
      </div>

      {/* Observer Details + Compact Camera QR */}
      <div className="relative z-10 px-4 py-1.5 flex items-center justify-between gap-3">
        <div
          className={`space-y-1 font-bold text-slate-950 min-w-0 ${
            compact ? 'text-xs' : 'text-[13px] print:text-xs'
          }`}
        >
          <div className="flex items-center gap-1.5">
            <span className="w-1.5 h-1.5 rounded-full bg-indigo-600 shrink-0" />
            <span className="truncate">المراقب : {observer.name}</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0" />
            <span>الصفة : مراقب (دخول سريع)</span>
          </div>
          <div className="flex items-center gap-1.5 text-[11px] text-slate-700">
            <span className="w-1.5 h-1.5 rounded-full bg-sky-500 shrink-0" />
            <span className="tabular-nums">الرقم التعريفي : #{observer.id}</span>
          </div>
        </div>

        {qrPayload && (
          <div className="bg-white/95 border border-indigo-200/80 rounded-lg p-1 shadow-xs shrink-0 text-center">
            <QrCodeImg
              value={qrPayload}
              size={compact ? 50 : 54}
              alt={`رمز QR دخول المراقب ${observer.name}`}
              className="!p-0.5 !border-0 !rounded-md mx-auto"
            />
            <div className="text-[8px] font-bold text-slate-600">ربط QR</div>
          </div>
        )}
      </div>

      {/* Full-Width EAN-13 Barcode Cradle (identical scan specs to student cards) + School Phone */}
      <div className="relative z-10 text-center">
        {badgeCode && (
          <div className="px-3 pb-1.5">
            <div className="inline-block bg-white/95 border border-indigo-200/80 rounded-lg px-2.5 py-0.5 shadow-xs">
              <BarcodeSvg value={badgeCode} height={compact ? 36 : 38} width={1.45} />
            </div>
          </div>
        )}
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

export async function buildObserverBadgesPrintableHtml(params: {
  observers: UserWithBadge[];
  getQrPayload: (observer: UserWithBadge) => string;
  svgByObserverId: Map<number, string>;
  logoSrc: string;
}): Promise<string> {
  const { observers, getQrPayload, svgByObserverId, logoSrc } = params;
  const safeLogo = escapeHtml(logoSrc);

  const cardsWithQr = await Promise.all(
    observers.map(async (obs) => {
      const payload = getQrPayload(obs);
      const qrDataUrl = payload
        ? await QRCode.toDataURL(payload, { width: 140, margin: 1, errorCorrectionLevel: 'M' })
        : '';
      return { obs, qrDataUrl };
    })
  );

  const pages: Array<typeof cardsWithQr> = [];
  for (let i = 0; i < cardsWithQr.length; i += 8) {
    pages.push(cardsWithQr.slice(i, i + 8));
  }

  const pagesHtml = pages
    .map(
      (pageItems) => `
      <section class="a4-page">
        <div class="cards-grid">
          ${pageItems
            .map(({ obs, qrDataUrl }) => {
              const badgeCode = obs.badgeCode || '';
              let barcodeSvg = svgByObserverId.get(obs.id) || '';
              if (!barcodeSvg && badgeCode && typeof document !== 'undefined') {
                try {
                  const tmpSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
                  JsBarcode(tmpSvg, badgeCode, {
                    format: /^\d{13}$/.test(badgeCode) ? 'EAN13' : 'CODE128',
                    width: 1.45,
                    height: 38,
                    displayValue: true,
                    fontSize: 13,
                    margin: 4,
                    background: '#ffffff',
                    lineColor: '#0f172a',
                  });
                  barcodeSvg = tmpSvg.outerHTML;
                } catch {
                  barcodeSvg = '';
                }
              }
              if (!barcodeSvg) barcodeSvg = escapeHtml(badgeCode);
              return `
            <div class="card">
              <div class="top-ribbon"></div>
              <img class="card-watermark" src="${safeLogo}" alt="" aria-hidden="true" />
              <div class="card-header">
                <div class="brand-row">
                  <img class="header-logo" src="${safeLogo}" alt="" />
                  <div>
                    <div class="brand-title"><span class="brand-edifice">Edifice</span> <span class="brand-elite">Elite</span></div>
                    <div class="brand-sub">مدرسة إيديفيس إيليت</div>
                  </div>
                </div>
                <span class="badge-observer">بطاقة دخول المراقب</span>
              </div>
              <div class="card-body">
                <div class="card-fields">
                  <div class="field-row"><span class="dot-indigo"></span><span>المراقب : ${escapeHtml(obs.name)}</span></div>
                  <div class="field-row"><span class="dot-amber"></span><span>الصفة : مراقب (دخول سريع)</span></div>
                  <div class="field-row field-sub"><span class="dot-sky"></span><span>الرقم التعريفي : #${obs.id}</span></div>
                </div>
                ${
                  qrDataUrl
                    ? `<div class="qr-box">
                        <img src="${escapeHtml(qrDataUrl)}" alt="" width="54" height="54" />
                        <div class="qr-label">ربط QR</div>
                      </div>`
                    : ''
                }
              </div>
              <div class="card-footer">
                <div class="barcode-wrap">
                  <div class="barcode-box" dir="ltr">${barcodeSvg}</div>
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

  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <title>بطاقات دخول المراقبين — EDIFICE ELITE</title>
  <style>
    @page { size: A4 portrait; margin: 10mm; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: system-ui, -apple-system, 'Segoe UI', Tahoma, sans-serif; background: #fff; color: #0f172a; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    .toolbar { padding: 12px 16px; background: #eff6ff; border-bottom: 1px solid #bfdbfe; display: flex; justify-content: center; gap: 12px; }
    .toolbar button { padding: 8px 18px; border: 0; border-radius: 8px; background: #1d4ed8; color: #fff; font-weight: 700; cursor: pointer; font-size: 14px; }
    .a4-page { padding: 8px; page-break-after: always; break-after: page; }
    .a4-page:last-child { page-break-after: auto; break-after: auto; }
    .cards-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 12px; }
    .card { position: relative; overflow: hidden; border: 2px dashed #6366f1; border-radius: 12px; min-height: 205px; display: flex; flex-direction: column; justify-content: space-between; break-inside: avoid; background: linear-gradient(135deg, #ffffff 0%, #f0f9ff 58%, #fffbeb 100%); -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    .top-ribbon { position: relative; z-index: 1; height: 6px; width: 100%; background: linear-gradient(270deg, #4f46e5 0%, #0ea5e9 50%, #f59e0b 100%); }
    .card-watermark { position: absolute; left: 0; right: 0; top: 30px; margin: 0 auto; height: 108px; width: auto; object-fit: contain; opacity: 0.22; pointer-events: none; z-index: 0; }
    .card-header, .card-body, .card-footer { position: relative; z-index: 1; }
    .card-header { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 7px 14px 6px; border-bottom: 1px solid rgba(199, 210, 254, 0.8); background: rgba(255, 255, 255, 0.65); }
    .brand-row { display: flex; align-items: center; gap: 8px; }
    .header-logo { width: 46px; height: 46px; object-fit: contain; flex-shrink: 0; }
    .brand-title { font-weight: 800; font-size: 14px; line-height: 1.15; }
    .brand-edifice { color: #0369a1; }
    .brand-elite { color: #f59e0b; }
    .brand-sub { font-size: 9.5px; font-weight: 700; color: #475569; }
    .badge-observer { padding: 2px 10px; border-radius: 999px; background: #4f46e5; color: #fff; font-size: 10px; font-weight: 800; }
    .card-body { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 6px 16px; }
    .card-fields { font-size: 12.5px; font-weight: 700; line-height: 1.6; color: #020617; }
    .field-row { display: flex; align-items: center; gap: 6px; }
    .field-sub { font-size: 11px; color: #334155; }
    .dot-indigo { width: 6px; height: 6px; border-radius: 999px; background: #4f46e5; flex-shrink: 0; }
    .dot-amber { width: 6px; height: 6px; border-radius: 999px; background: #f59e0b; flex-shrink: 0; }
    .dot-sky { width: 6px; height: 6px; border-radius: 999px; background: #0ea5e9; flex-shrink: 0; }
    .qr-box { flex-shrink: 0; background: rgba(255, 255, 255, 0.95); border: 1px solid rgba(199, 210, 254, 0.85); border-radius: 8px; padding: 3px; text-align: center; }
    .qr-box img { display: block; border-radius: 5px; margin: 0 auto; }
    .qr-label { font-size: 8px; font-weight: 700; color: #475569; }
    .card-footer { text-align: center; }
    .barcode-wrap { padding: 2px 12px 6px; }
    .barcode-box { display: inline-block; background: rgba(255, 255, 255, 0.95); border: 1px solid rgba(199, 210, 254, 0.85); border-radius: 8px; padding: 2px 10px; }
    .barcode-box svg { max-width: 100%; height: auto; display: block; }
    .phone-bar { background: #0f172a; color: #fff; padding: 4px 10px; font-size: 10.5px; font-weight: 700; display: flex; align-items: center; justify-content: center; gap: 6px; }
    .phone-num { color: #fcd34d; letter-spacing: 0.03em; }
    @media print {
      .toolbar { display: none !important; }
      .a4-page { padding: 0; }
    }
  </style>
</head>
<body>
  <div class="toolbar">
    <button type="button" onclick="window.print()">طباعة بطاقات دخول المراقبين</button>
  </div>
  ${pagesHtml}
</body>
</html>`;
}
