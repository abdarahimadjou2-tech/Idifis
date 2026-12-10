import { useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import { Camera, X } from 'lucide-react';

interface CameraQrModalProps {
  open: boolean;
  onClose: () => void;
  onDetected: (rawValue: string) => void;
}

export function CameraQrModal({ open, onClose, onDetected }: CameraQrModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [camError, setCamError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    let stream: MediaStream | null = null;
    let rafId = 0;

    async function start() {
      setCamError(null);
      if (!navigator.mediaDevices?.getUserMedia) {
        setCamError('المتصفح أو الجهاز لا يدعم تشغيل الكاميرا، يمكنك المسح بقارئ الباركود مباشرة.');
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment' },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        const video = videoRef.current;
        if (!video) return;
        video.srcObject = stream;
        await video.play();

        const tick = () => {
          if (cancelled) return;
          const v = videoRef.current;
          const c = canvasRef.current;
          if (v && c && v.readyState === v.HAVE_ENOUGH_DATA && v.videoWidth > 0) {
            c.width = v.videoWidth;
            c.height = v.videoHeight;
            const ctx = c.getContext('2d', { willReadFrequently: true });
            if (ctx) {
              ctx.drawImage(v, 0, 0, c.width, c.height);
              const imgData = ctx.getImageData(0, 0, c.width, c.height);
              const hit = jsQR(imgData.data, imgData.width, imgData.height, {
                inversionAttempts: 'dontInvert',
              });
              if (hit?.data) {
                cancelled = true;
                stream?.getTracks().forEach((t) => t.stop());
                onDetected(hit.data);
                return;
              }
            }
          }
          rafId = requestAnimationFrame(tick);
        };
        rafId = requestAnimationFrame(tick);
      } catch {
        if (!cancelled) {
          setCamError('تعذر فتح الكاميرا — تأكد من توصيل الكاميرا أو السماح باستخدامها.');
        }
      }
    }

    start();

    return () => {
      cancelled = true;
      if (rafId) cancelAnimationFrame(rafId);
      if (stream) {
        stream.getTracks().forEach((t) => t.stop());
      }
    };
  }, [open, onDetected]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl border border-blue-100 max-w-md w-full p-5 space-y-4 shadow-xl">
        <div className="flex items-center justify-between gap-3">
          <h3 className="font-display text-lg font-bold text-slate-900 flex items-center gap-2">
            <Camera className="w-5 h-5 text-blue-700" />
            <span>مسح رمز QR بكاميرا الحاسوب</span>
          </h3>
          <button
            type="button"
            aria-label="إغلاق ماسح الكاميرا"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <p className="text-xs text-slate-600">
          وجّه الكاميرا نحو رمز QR الظاهر على شاشة المدير للربط والدخول مباشرة.
        </p>

        {camError ? (
          <div className="rounded-xl bg-red-50 border border-red-200 p-4 text-xs font-semibold text-red-800">
            {camError}
          </div>
        ) : (
          <div className="relative rounded-xl overflow-hidden bg-slate-950 aspect-video flex items-center justify-center">
            <video ref={videoRef} playsInline muted className="w-full h-full object-cover" />
            <canvas ref={canvasRef} className="hidden" />
            <div className="pointer-events-none absolute inset-6 border-2 border-blue-400/80 rounded-xl" />
          </div>
        )}

        <div className="flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-50 text-sm font-semibold"
          >
            إلغاء
          </button>
        </div>
      </div>
    </div>
  );
}
