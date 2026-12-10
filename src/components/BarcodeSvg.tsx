import { useEffect, useRef } from 'react';
import JsBarcode from 'jsbarcode';

interface BarcodeSvgProps {
  value: string;
  height?: number;
  width?: number;
}

export function BarcodeSvg({ value, height = 46, width = 1.6 }: BarcodeSvgProps) {
  const svgRef = useRef<SVGSVGElement | null>(null);

  useEffect(() => {
    if (!svgRef.current || !value) return;
    try {
      JsBarcode(svgRef.current, value, {
        format: /^\d{13}$/.test(value) ? 'EAN13' : 'CODE128',
        width,
        height,
        displayValue: true,
        fontSize: 13,
        margin: 4,
        background: '#ffffff',
        lineColor: '#0f172a',
      });
    } catch {
      // Fallback to CODE128 if invalid EAN13 checksum
      try {
        JsBarcode(svgRef.current, value, {
          format: 'CODE128',
          width,
          height,
          displayValue: true,
          fontSize: 12,
          margin: 4,
        });
      } catch {
        // ignore
      }
    }
  }, [value, height, width]);

  return (
    <div dir="ltr" className="flex justify-center">
      <svg ref={svgRef} className="max-w-full" />
    </div>
  );
}
