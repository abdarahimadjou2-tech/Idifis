/**
 * Extracts a crisp transparent-background PNG data URL from a dark-slate logo image
 * by flood-filling low-saturation dark background pixels from the outer edges and
 * cleaning enclosed letter holes in the bottom wordmark zone while preserving
 * dark elements inside the center emblem.
 */
export function extractTransparentLogoPixels(
  data: Uint8ClampedArray,
  width: number,
  height: number
): { minX: number; minY: number; maxX: number; maxY: number } {
  const visited = new Uint8Array(width * height);
  const removed = new Uint8Array(width * height);

  const isBackgroundSlate = (idx4: number): boolean => {
    const r = data[idx4];
    const g = data[idx4 + 1];
    const b = data[idx4 + 2];
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const sat = max - min;
    return sat <= 34 && max <= 128;
  };

  // Flood-fill from outer border using an explicit typed queue for speed
  const queue = new Int32Array(width * height);
  let head = 0;
  let tail = 0;

  const tryEnqueue = (x: number, y: number) => {
    if (x < 0 || x >= width || y < 0 || y >= height) return;
    const p = y * width + x;
    if (visited[p]) return;
    visited[p] = 1;
    if (isBackgroundSlate(p * 4)) {
      removed[p] = 1;
      queue[tail++] = p;
    }
  };

  for (let x = 0; x < width; x++) {
    tryEnqueue(x, 0);
    tryEnqueue(x, height - 1);
  }
  for (let y = 1; y < height - 1; y++) {
    tryEnqueue(0, y);
    tryEnqueue(width - 1, y);
  }

  while (head < tail) {
    const p = queue[head++];
    const x = p % width;
    const y = (p - x) / width;
    if (x > 0) tryEnqueue(x - 1, y);
    if (x + 1 < width) tryEnqueue(x + 1, y);
    if (y > 0) tryEnqueue(x, y - 1);
    if (y + 1 < height) tryEnqueue(x, y + 1);
  }

  // Clear enclosed background holes inside the bottom wordmark ("Edifice Elite")
  const textZoneStartY = Math.floor(height * 0.71);
  for (let y = textZoneStartY; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = y * width + x;
      if (!removed[p] && isBackgroundSlate(p * 4)) {
        removed[p] = 1;
      }
    }
  }

  // Apply transparency and 1px edge feathering to remove dark halo
  for (let p = 0; p < width * height; p++) {
    const idx4 = p * 4;
    if (removed[p]) {
      data[idx4 + 3] = 0;
    }
  }

  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const p = y * width + x;
      if (removed[p]) continue;
      const touchesTransparent =
        removed[p - 1] || removed[p + 1] || removed[p - width] || removed[p + width];
      if (!touchesTransparent) continue;
      const idx4 = p * 4;
      const r = data[idx4];
      const g = data[idx4 + 1];
      const b = data[idx4 + 2];
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      const sat = max - min;
      if (sat <= 45 && max <= 145) {
        data[idx4 + 3] = Math.round(data[idx4 + 3] * 0.35);
      }
    }
  }

  let minX = width;
  let minY = height;
  let maxX = 0;
  let maxY = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = y * width + x;
      if (data[p * 4 + 3] > 10) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (minX >= maxX || minY >= maxY) {
    return { minX: 0, minY: 0, maxX: width - 1, maxY: height - 1 };
  }
  return { minX, minY, maxX, maxY };
}

const transparentLogoCache = new Map<string, string>();

export async function loadTransparentLogoDataUrl(src: string): Promise<string> {
  const cached = transparentLogoCache.get(src);
  if (cached) return cached;

  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const w = img.naturalWidth || img.width;
        const h = img.naturalHeight || img.height;
        if (!w || !h) {
          resolve(src);
          return;
        }
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(src);
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        const imageData = ctx.getImageData(0, 0, w, h);
        const bounds = extractTransparentLogoPixels(imageData.data, w, h);
        ctx.putImageData(imageData, 0, 0);

        const pad = Math.round(Math.max(w, h) * 0.02);
        const sx = Math.max(0, bounds.minX - pad);
        const sy = Math.max(0, bounds.minY - pad);
        const sw = Math.min(w - sx, bounds.maxX - bounds.minX + 1 + pad * 2);
        const sh = Math.min(h - sy, bounds.maxY - bounds.minY + 1 + pad * 2);

        const outCanvas = document.createElement('canvas');
        outCanvas.width = sw;
        outCanvas.height = sh;
        const outCtx = outCanvas.getContext('2d');
        if (!outCtx) {
          const fullUrl = canvas.toDataURL('image/png');
          transparentLogoCache.set(src, fullUrl);
          resolve(fullUrl);
          return;
        }
        outCtx.drawImage(canvas, sx, sy, sw, sh, 0, 0, sw, sh);
        const pngUrl = outCanvas.toDataURL('image/png');
        transparentLogoCache.set(src, pngUrl);
        resolve(pngUrl);
      } catch {
        resolve(src);
      }
    };
    img.onerror = () => resolve(src);
    img.src = src;
  });
}
