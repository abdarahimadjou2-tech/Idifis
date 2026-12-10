import { useRef, useState } from 'react';
import { Download, Eye, FileDown, Printer, Sparkles, X } from 'lucide-react';
import { BarcodeSvg } from '../components/BarcodeSvg';
import {
  apiRequest,
  getDesktopBridge,
  previewPrintPdf,
  savePrintPdf,
  triggerPrintPage,
} from '../lib/api';

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function PrintCardsPage({
  notify,
}: {
  notify: (type: 'success' | 'error', msg: string) => void;
}) {
  const [count, setCount] = useState(8);
  const [barcodes, setBarcodes] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const cardsContainerRef = useRef<HTMLDivElement | null>(null);

  const desktop = getDesktopBridge();
  const hasDesktopPdf = Boolean(desktop?.previewPdf);

  const handleGenerate = async () => {
    if (count < 1 || count > 120) {
      notify('error', 'العدد يجب أن يكون بين 1 و 120');
      return;
    }
    setBusy(true);
    try {
      const res = await apiRequest<{ barcodes: string[] }>('/api/barcodes/generate', {
        method: 'POST',
        body: JSON.stringify({ count }),
      });
      setBarcodes(res.barcodes);
      notify('success', `تم إنشاء ${res.barcodes.length} باركود فريد بنجاح`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر إنشاء الباركودات');
    } finally {
      setBusy(false);
    }
  };

  // Group into A4 pages of 8 cards (2 columns x 4 rows)
  const pages: string[][] = [];
  for (let i = 0; i < barcodes.length; i += 8) {
    pages.push(barcodes.slice(i, i + 8));
  }

  const handleDirectPrint = async () => {
    try {
      await triggerPrintPage();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر بدء الطباعة');
    }
  };

  const handlePreview = async () => {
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
    setPreviewOpen(true);
  };

  const handleSavePdf = async () => {
    setPdfBusy(true);
    try {
      const savedPath = await savePrintPdf();
      if (savedPath) {
        notify('success', 'تم حفظ ملف البطاقات بصيغة PDF بنجاح');
      }
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر حفظ ملف PDF');
    } finally {
      setPdfBusy(false);
    }
  };

  const handleDownloadPrintableHtml = () => {
    const container = cardsContainerRef.current;
    if (!container || barcodes.length === 0) return;

    const svgMap = new Map<string, string>();
    const cardEls = container.querySelectorAll<HTMLElement>('[data-barcode-card]');
    cardEls.forEach((el) => {
      const code = el.dataset.barcodeCard;
      const svg = el.querySelector('svg');
      if (code && svg) {
        svgMap.set(code, svg.outerHTML);
      }
    });

    const pagesHtml = pages
      .map(
        (pageCards) => `
      <section class="a4-page">
        <div class="cards-grid">
          ${pageCards
            .map(
              (code) => `
            <div class="card">
              <div class="card-header">
                <div class="school-ar">مدرسة إيديفيس الأخضرية</div>
                <div class="school-fr">ECOLE EDIFICE LAKHDARIA</div>
              </div>
              <div class="card-fields">
                <div>الإسم: ......................................</div>
                <div>اللقب: ......................................</div>
                <div>السنة: ......................................</div>
              </div>
              <div class="card-barcode">${svgMap.get(code) || escapeHtml(code)}</div>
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
  <title>بطاقات التلاميذ — مدرسة إيديفيس الأخضرية</title>
  <style>
    @page { size: A4 portrait; margin: 10mm; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: system-ui, -apple-system, 'Segoe UI', Tahoma, sans-serif; background: #fff; color: #0f172a; }
    .toolbar { padding: 12px 16px; background: #eff6ff; border-bottom: 1px solid #bfdbfe; display: flex; justify-content: center; gap: 12px; }
    .toolbar button { padding: 8px 18px; border: 0; border-radius: 8px; background: #1d4ed8; color: #fff; font-weight: 700; cursor: pointer; font-size: 14px; }
    .a4-page { padding: 8px; page-break-after: always; break-after: page; }
    .a4-page:last-child { page-break-after: auto; break-after: auto; }
    .cards-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 12px; }
    .card { border: 2px dashed #94a3b8; border-radius: 12px; padding: 12px 14px; min-height: 196px; display: flex; flex-direction: column; justify-content: space-between; break-inside: avoid; }
    .card-header { text-align: center; border-bottom: 1px solid #dbeafe; padding-bottom: 6px; }
    .school-ar { font-weight: 800; font-size: 15px; color: #1e3a8a; }
    .school-fr { font-size: 10px; font-weight: 700; color: #1d4ed8; }
    .card-fields { margin: 8px 0; font-size: 13px; font-weight: 700; line-height: 1.75; }
    .card-barcode { text-align: center; }
    .card-barcode svg { max-width: 100%; height: auto; }
    @media print {
      .toolbar { display: none !important; }
      .a4-page { padding: 0; }
    }
  </style>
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

  return (
    <div className="space-y-6">
      <div className="no-print space-y-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">طباعة بطاقات التلاميذ</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            كل بطاقة بباركود جديد لا يتكرر — اطبع على ورقة بيضاء ثم قص البطاقات
          </p>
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
                <span>طباعة</span>
              </button>
            </>
          )}
        </div>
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
                  <div
                    key={code}
                    data-barcode-card={code}
                    className="border-2 border-dashed border-slate-400 rounded-xl p-4 print:p-3 flex flex-col justify-between bg-white min-h-[210px] print:min-h-[195px] break-inside-avoid"
                  >
                    <div className="text-center border-b border-blue-100 pb-2">
                      <div className="font-display font-bold text-base text-blue-900">
                        مدرسة إيديفيس الأخضرية
                      </div>
                      <div className="text-[10px] text-blue-700 font-semibold">
                        ECOLE EDIFICE LAKHDARIA
                      </div>
                    </div>

                    <div className="space-y-2 my-3 print:my-2 text-sm font-semibold text-slate-800">
                      <div>الإسم: ......................................</div>
                      <div>اللقب: ......................................</div>
                      <div>السنة: ......................................</div>
                    </div>

                    <div className="pt-1 text-center">
                      <BarcodeSvg value={code} height={42} width={1.5} />
                    </div>
                  </div>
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
                        <div
                          key={code}
                          className="border-2 border-dashed border-slate-400 rounded-xl p-3.5 flex flex-col justify-between bg-white min-h-[195px]"
                        >
                          <div className="text-center border-b border-blue-100 pb-1.5">
                            <div className="font-display font-bold text-sm text-blue-900">
                              مدرسة إيديفيس الأخضرية
                            </div>
                            <div className="text-[10px] text-blue-700 font-semibold">
                              ECOLE EDIFICE LAKHDARIA
                            </div>
                          </div>

                          <div className="space-y-1.5 my-2 text-xs font-semibold text-slate-800">
                            <div>الإسم: ......................................</div>
                            <div>اللقب: ......................................</div>
                            <div>السنة: ......................................</div>
                          </div>

                          <div className="pt-1 text-center">
                            <BarcodeSvg value={code} height={38} width={1.45} />
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

