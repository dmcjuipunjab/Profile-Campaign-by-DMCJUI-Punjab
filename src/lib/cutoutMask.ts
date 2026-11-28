import type { CutoutBounds } from '../types/campaign';

export interface FrameCutoutAnalysis {
  bounds: CutoutBounds;
  maskCanvas: HTMLCanvasElement;
}

const FULL_FRAME_BOUNDS: CutoutBounds = {
  minX: 0,
  minY: 0,
  maxX: 1,
  maxY: 1,
  width: 1,
  height: 1,
  centerX: 0.5,
  centerY: 0.5,
  hasEnclosedCutout: false,
};

/**
 * Loads an image safely for Canvas 2D drawing and PNG export without tainting.
 */
export async function loadCorsSafeImage(url: string): Promise<HTMLImageElement> {
  const isLocalOrInline =
    url.startsWith('/') ||
    url.startsWith('data:') ||
    url.startsWith('blob:') ||
    url.startsWith(window.location.origin);

  const loadElement = (src: string, withCrossOrigin: boolean): Promise<HTMLImageElement> =>
    new Promise((resolve, reject) => {
      const img = new Image();
      if (withCrossOrigin) {
        img.crossOrigin = 'anonymous';
      }
      img.decoding = 'async';
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error(`Failed to load image: ${src}`));
      img.src = src;
    });

  if (isLocalOrInline) {
    return loadElement(url, false);
  }

  try {
    return await loadElement(url, true);
  } catch {
    // Fallback: fetch with CORS mode into an object URL so canvas export remains untainted
    const resp = await fetch(url, { mode: 'cors', credentials: 'omit' });
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status} while loading frame image`);
    }
    const blob = await resp.blob();
    const objUrl = URL.createObjectURL(blob);
    try {
      const img = await loadElement(objUrl, false);
      return img;
    } finally {
      // Keep object URL alive briefly only if needed; Image already decoded
      setTimeout(() => URL.revokeObjectURL(objUrl), 5000);
    }
  }
}

/**
 * Performs border flood-fill on a downsampled frame canvas to separate exterior
 * transparent corners from enclosed interior transparent cutouts, then builds
 * a dilated interior clip mask so supporter photos stay strictly inside the cutout.
 */
export function analyzeFrameCutout(
  frameImg: HTMLImageElement,
  maskSize = 512
): FrameCutoutAnalysis {
  const workCanvas = document.createElement('canvas');
  workCanvas.width = maskSize;
  workCanvas.height = maskSize;
  const workCtx = workCanvas.getContext('2d', { willReadFrequently: true });

  const maskCanvas = document.createElement('canvas');
  maskCanvas.width = maskSize;
  maskCanvas.height = maskSize;
  const maskCtx = maskCanvas.getContext('2d');

  if (!workCtx || !maskCtx) {
    return { bounds: FULL_FRAME_BOUNDS, maskCanvas };
  }

  workCtx.clearRect(0, 0, maskSize, maskSize);
  workCtx.drawImage(frameImg, 0, 0, maskSize, maskSize);
  const { data } = workCtx.getImageData(0, 0, maskSize, maskSize);

  const total = maskSize * maskSize;
  const exterior = new Uint8Array(total);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;

  const EXTERIOR_ALPHA_THRESHOLD = 200;
  const INTERIOR_ALPHA_THRESHOLD = 140;

  const tryEnqueueExterior = (idx: number) => {
    if (exterior[idx] === 1) return;
    if (data[idx * 4 + 3] < EXTERIOR_ALPHA_THRESHOLD) {
      exterior[idx] = 1;
      queue[tail++] = idx;
    }
  };

  // Seed flood-fill from all 4 outer edges
  for (let x = 0; x < maskSize; x++) {
    tryEnqueueExterior(x); // top row
    tryEnqueueExterior((maskSize - 1) * maskSize + x); // bottom row
  }
  for (let y = 1; y < maskSize - 1; y++) {
    tryEnqueueExterior(y * maskSize); // left col
    tryEnqueueExterior(y * maskSize + (maskSize - 1)); // right col
  }

  while (head < tail) {
    const curr = queue[head++];
    const x = curr % maskSize;
    const y = (curr - x) / maskSize;

    if (x > 0) tryEnqueueExterior(curr - 1);
    if (x < maskSize - 1) tryEnqueueExterior(curr + 1);
    if (y > 0) tryEnqueueExterior(curr - maskSize);
    if (y < maskSize - 1) tryEnqueueExterior(curr + maskSize);
  }

  // Find connected components of interior transparent pixels (not exterior & alpha < threshold)
  const visited = new Uint8Array(total);
  const compQueue = new Int32Array(total);
  let bestPixels: number[] = [];
  let bestMinX = maskSize;
  let bestMinY = maskSize;
  let bestMaxX = -1;
  let bestMaxY = -1;

  for (let idx = 0; idx < total; idx++) {
    if (exterior[idx] === 1 || visited[idx] === 1) continue;
    if (data[idx * 4 + 3] >= INTERIOR_ALPHA_THRESHOLD) continue;

    let cHead = 0;
    let cTail = 0;
    compQueue[cTail++] = idx;
    visited[idx] = 1;

    const currentPixels: number[] = [];
    let minX = maskSize;
    let minY = maskSize;
    let maxX = -1;
    let maxY = -1;

    while (cHead < cTail) {
      const p = compQueue[cHead++];
      currentPixels.push(p);

      const px = p % maskSize;
      const py = (p - px) / maskSize;
      if (px < minX) minX = px;
      if (px > maxX) maxX = px;
      if (py < minY) minY = py;
      if (py > maxY) maxY = py;

      if (px > 0) {
        const n = p - 1;
        if (!exterior[n] && !visited[n] && data[n * 4 + 3] < INTERIOR_ALPHA_THRESHOLD) {
          visited[n] = 1;
          compQueue[cTail++] = n;
        }
      }
      if (px < maskSize - 1) {
        const n = p + 1;
        if (!exterior[n] && !visited[n] && data[n * 4 + 3] < INTERIOR_ALPHA_THRESHOLD) {
          visited[n] = 1;
          compQueue[cTail++] = n;
        }
      }
      if (py > 0) {
        const n = p - maskSize;
        if (!exterior[n] && !visited[n] && data[n * 4 + 3] < INTERIOR_ALPHA_THRESHOLD) {
          visited[n] = 1;
          compQueue[cTail++] = n;
        }
      }
      if (py < maskSize - 1) {
        const n = p + maskSize;
        if (!exterior[n] && !visited[n] && data[n * 4 + 3] < INTERIOR_ALPHA_THRESHOLD) {
          visited[n] = 1;
          compQueue[cTail++] = n;
        }
      }
    }

    if (currentPixels.length > bestPixels.length) {
      bestPixels = currentPixels;
      bestMinX = minX;
      bestMinY = minY;
      bestMaxX = maxX;
      bestMaxY = maxY;
    }
  }

  // Fallback for open overlay frames without an enclosed transparent cutout
  if (bestPixels.length < total * 0.005) {
    maskCtx.fillStyle = '#ffffff';
    maskCtx.fillRect(0, 0, maskSize, maskSize);
    return { bounds: FULL_FRAME_BOUNDS, maskCanvas };
  }

  // Build interior mask and dilate slightly into opaque frame rim (never into exterior)
  let mask = new Uint8Array(total);
  for (let i = 0; i < bestPixels.length; i++) {
    mask[bestPixels[i]] = 1;
  }

  const dilationPasses = Math.max(3, Math.round(maskSize * 0.007));
  for (let pass = 0; pass < dilationPasses; pass++) {
    const next = new Uint8Array(mask);
    for (let y = 1; y < maskSize - 1; y++) {
      const row = y * maskSize;
      for (let x = 1; x < maskSize - 1; x++) {
        const idx = row + x;
        if (mask[idx] === 1 || exterior[idx] === 1) continue;
        if (
          mask[idx - 1] === 1 ||
          mask[idx + 1] === 1 ||
          mask[idx - maskSize] === 1 ||
          mask[idx + maskSize] === 1
        ) {
          next[idx] = 1;
        }
      }
    }
    mask = next;
  }

  const outImage = maskCtx.createImageData(maskSize, maskSize);
  const out = outImage.data;
  for (let i = 0; i < total; i++) {
    if (mask[i] === 1) {
      const o = i * 4;
      out[o] = 255;
      out[o + 1] = 255;
      out[o + 2] = 255;
      out[o + 3] = 255;
    }
  }
  maskCtx.putImageData(outImage, 0, 0);

  const normMinX = bestMinX / maskSize;
  const normMinY = bestMinY / maskSize;
  const normMaxX = (bestMaxX + 1) / maskSize;
  const normMaxY = (bestMaxY + 1) / maskSize;

  return {
    bounds: {
      minX: normMinX,
      minY: normMinY,
      maxX: normMaxX,
      maxY: normMaxY,
      width: Math.max(0.05, normMaxX - normMinX),
      height: Math.max(0.05, normMaxY - normMinY),
      centerX: (normMinX + normMaxX) / 2,
      centerY: (normMinY + normMaxY) / 2,
      hasEnclosedCutout: true,
    },
    maskCanvas,
  };
}
