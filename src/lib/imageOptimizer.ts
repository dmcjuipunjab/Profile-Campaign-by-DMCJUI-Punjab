export interface ValidatedPngFrame {
  file: File;
  width: number;
  height: number;
  sizeBytes: number;
  previewUrl: string;
}

export interface OptimizedGalleryJpeg {
  blob: Blob;
  previewUrl: string;
  width: number;
  height: number;
  sizeBytes: number;
  originalSizeBytes: number;
  qualityUsed: number;
}

const MAX_FRAME_BYTES = 15 * 1024 * 1024;
const MIN_FRAME_DIM = 200;
const MAX_FRAME_DIM = 8000;

const MAX_GALLERY_DIM = 1920;
const TARGET_GALLERY_MAX_BYTES = 900 * 1024;
const HARD_GALLERY_LIMIT_BYTES = 1_048_576; // 1 MB

function loadImageFromFile(file: File): Promise<{ img: HTMLImageElement; objectUrl: string }> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => resolve({ img, objectUrl });
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Could not decode image file. Please select a valid image.'));
    };
    img.src = objectUrl;
  });
}

function canvasToBlob(canvas: HTMLCanvasElement, mimeType: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error('Failed to encode canvas output.'));
          return;
        }
        resolve(blob);
      },
      mimeType,
      quality
    );
  });
}

/**
 * Validates that an uploaded campaign frame is a genuine PNG with RGBA alpha transparency,
 * dimensions between 200px and 8000px, and file size up to 15 MB.
 */
export async function validateTransparentPngFrame(file: File): Promise<ValidatedPngFrame> {
  if (file.type !== 'image/png' && !file.name.toLowerCase().endsWith('.png')) {
    throw new Error('Campaign frames must be PNG files.');
  }
  if (file.size === 0 || file.size > MAX_FRAME_BYTES) {
    throw new Error('Campaign frame PNG must be 15 MB or smaller.');
  }

  // Verify PNG magic signature
  const headerBuf = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  const pngSig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  const isPng = pngSig.every((byte, idx) => headerBuf[idx] === byte);
  if (!isPng) {
    throw new Error('Invalid PNG signature. Please upload a real transparent PNG.');
  }

  const { img, objectUrl } = await loadImageFromFile(file);
  const width = img.naturalWidth;
  const height = img.naturalHeight;

  if (
    width < MIN_FRAME_DIM ||
    height < MIN_FRAME_DIM ||
    width > MAX_FRAME_DIM ||
    height > MAX_FRAME_DIM
  ) {
    URL.revokeObjectURL(objectUrl);
    throw new Error(
      `Frame dimensions (${width}×${height}) must be between ${MIN_FRAME_DIM}px and ${MAX_FRAME_DIM}px.`
    );
  }

  // Verify RGBA alpha transparency exists in the frame
  const sampleSize = 256;
  const canvas = document.createElement('canvas');
  canvas.width = sampleSize;
  canvas.height = sampleSize;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    URL.revokeObjectURL(objectUrl);
    throw new Error('Canvas 2D context unavailable.');
  }

  ctx.clearRect(0, 0, sampleSize, sampleSize);
  ctx.drawImage(img, 0, 0, sampleSize, sampleSize);
  const pixels = ctx.getImageData(0, 0, sampleSize, sampleSize).data;

  let transparentPixels = 0;
  for (let i = 3; i < pixels.length; i += 4) {
    if (pixels[i] < 245) {
      transparentPixels++;
      if (transparentPixels >= 16) break;
    }
  }

  if (transparentPixels < 16) {
    URL.revokeObjectURL(objectUrl);
    throw new Error(
      'This PNG has no transparent cutout region. Please upload a PNG with an RGBA alpha cutout.'
    );
  }

  return {
    file,
    width,
    height,
    sizeBytes: file.size,
    previewUrl: objectUrl,
  };
}

/**
 * Smart Adaptive Background/Gallery Image Optimizer:
 * - Always exports strictly as JPEG (image/jpeg)
 * - Resizes intelligently up to 1920px max width or height preserving aspect ratio
 * - Compresses adaptively starting from 92% quality toward 300 KB–900 KB, never exceeding 1 MB
 */
export async function optimizeGalleryJpeg(file: File): Promise<OptimizedGalleryJpeg> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Please choose a valid image file.');
  }

  const { img, objectUrl } = await loadImageFromFile(file);
  try {
    const srcW = img.naturalWidth;
    const srcH = img.naturalHeight;
    if (!srcW || !srcH) {
      throw new Error('Image has invalid dimensions.');
    }

    const scaleToMax = (maxDim: number) => {
      const ratio = Math.min(1, maxDim / Math.max(srcW, srcH));
      return {
        w: Math.max(1, Math.round(srcW * ratio)),
        h: Math.max(1, Math.round(srcH * ratio)),
      };
    };

    let { w, h } = scaleToMax(MAX_GALLERY_DIM);

    const renderScaled = (targetW: number, targetH: number): HTMLCanvasElement => {
      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas 2D context unavailable.');
      ctx.fillStyle = '#141D18';
      ctx.fillRect(0, 0, targetW, targetH);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, targetW, targetH);
      return canvas;
    };

    const qualitySteps = [0.92, 0.89, 0.85, 0.80, 0.75, 0.68, 0.60, 0.52];
    let canvas = renderScaled(w, h);
    let finalBlob: Blob | null = null;
    let finalQuality = 0.92;

    for (const q of qualitySteps) {
      const candidate = await canvasToBlob(canvas, 'image/jpeg', q);
      finalBlob = candidate;
      finalQuality = q;
      if (candidate.size <= TARGET_GALLERY_MAX_BYTES) {
        break;
      }
    }

    // Safety fallback if ultra-noisy photo still exceeds 1 MB at 52% quality
    if (finalBlob && finalBlob.size > HARD_GALLERY_LIMIT_BYTES) {
      const fallbackDims = [1600, 1440, 1280];
      for (const maxDim of fallbackDims) {
        const scaled = scaleToMax(maxDim);
        w = scaled.w;
        h = scaled.h;
        canvas = renderScaled(w, h);
        for (const q of [0.84, 0.76, 0.68, 0.58]) {
          const candidate = await canvasToBlob(canvas, 'image/jpeg', q);
          finalBlob = candidate;
          finalQuality = q;
          if (candidate.size <= HARD_GALLERY_LIMIT_BYTES) {
            break;
          }
        }
        if (finalBlob.size <= HARD_GALLERY_LIMIT_BYTES) break;
      }
    }

    if (!finalBlob || finalBlob.size > HARD_GALLERY_LIMIT_BYTES) {
      throw new Error('Could not optimize image under the 1 MB limit. Try another photo.');
    }

    const previewUrl = URL.createObjectURL(finalBlob);

    return {
      blob: finalBlob,
      previewUrl,
      width: w,
      height: h,
      sizeBytes: finalBlob.size,
      originalSizeBytes: file.size,
      qualityUsed: Math.round(finalQuality * 100),
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
