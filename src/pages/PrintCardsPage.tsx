import { useState } from 'react';
import { Printer, Sparkles } from 'lucide-react';
import { BarcodeSvg } from '../components/BarcodeSvg';
import { apiRequest } from '../lib/api';

export function PrintCardsPage({
  notify,
}: {
  notify: (type: 'success' | 'error', msg: string) => void;
}) {
  const [count, setCount] = useState(8);
  const [barcodes, setBarcodes] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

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

  return (
    <div className="space-y-6">
      <div className="no-print space-y-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">طباعة بطاقات التلاميذ</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            كل بطاقة بباركود جديد لا يتكرر — اطبع على ورقة بيضاء ثم قص البطاقات
          </p>
        </div>

        <div className="bg-white rounded-2xl border border-blue-100 p-5 flex flex-wrap items-end gap-4">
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
            <button
              type="button"
              onClick={() => window.print()}
              className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-sm flex items-center gap-2"
            >
              <Printer className="w-4 h-4" />
              <span>طباعة</span>
            </button>
          )}
        </div>
      </div>

      {barcodes.length === 0 ? (
        <div className="bg-white rounded-2xl border border-blue-100 p-10 text-center text-sm text-slate-500 no-print">
          اضغط «إنشاء باركودات جديدة» لمعاينة البطاقات الجاهزة للطباعة.
        </div>
      ) : (
        <div className="space-y-8">
          {pages.map((pageCards, pIdx) => (
            <div
              key={pIdx}
              className="bg-white p-6 rounded-2xl border border-blue-100 print:border-0 print:p-0 print:rounded-none break-after-page"
            >
              <div className="grid grid-cols-2 gap-4">
                {pageCards.map((code) => (
                  <div
                    key={code}
                    className="border-2 border-dashed border-slate-400 rounded-xl p-4 flex flex-col justify-between bg-white min-h-[210px]"
                  >
                    <div className="text-center border-b border-blue-100 pb-2">
                      <div className="font-display font-bold text-base text-blue-900">
                        مدرسة إيديفيس الأخضرية
                      </div>
                      <div className="text-[10px] text-blue-700 font-semibold">
                        ECOLE EDIFICE LAKHDARIA
                      </div>
                    </div>

                    <div className="space-y-2 my-3 text-sm font-semibold text-slate-800">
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
    </div>
  );
}
