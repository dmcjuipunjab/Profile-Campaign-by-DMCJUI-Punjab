import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Download, Eye, Maximize2, Upload, X } from 'lucide-react';
import {
  analyzeFrameCutout,
  loadCorsSafeImage,
  type FrameCutoutAnalysis,
} from '../lib/cutoutMask';
import { DEFAULT_FRAME_URL, type CampaignConfig } from '../types/campaign';

interface ProfileStudioProps {
  config: CampaignConfig;
  onDownloadComplete?: () => Promise<void> | void;
}

interface PhotoTransform {
  offsetX: number; // in 1000x1000 canvas units relative to cutout center
  offsetY: number;
  zoom: number; // 0.10 (10%) to 10.0 (1000%)
  baseScale: number; // cover-fit scale at zoom = 1 in 1000x1000 units
}

const LIVE_SIZE = 1000;
const EXPORT_SIZE = 2000;
const MIN_ZOOM = 0.1;
const MAX_ZOOM = 10.0;
const MAX_IMPORT_BYTES = 15 * 1024 * 1024;
const ALLOWED_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);

function clampZoom(z: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));
}

export function ProfileStudio({ config, onDownloadComplete }: ProfileStudioProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const photoLayerRef = useRef<HTMLCanvasElement | null>(null);
  const exportPhotoLayerRef = useRef<HTMLCanvasElement | null>(null);
  const isExportingRef = useRef(false);

  const [frameImage, setFrameImage] = useState<HTMLImageElement | null>(null);
  const [cutoutAnalysis, setCutoutAnalysis] = useState<FrameCutoutAnalysis | null>(null);
  const [frameError, setFrameError] = useState<string | null>(null);

  const [userPhoto, setUserPhoto] = useState<HTMLImageElement | null>(null);
  const [photoObjectUrl, setPhotoObjectUrl] = useState<string | null>(null);
  const [transform, setTransform] = useState<PhotoTransform>({
    offsetX: 0,
    offsetY: 0,
    zoom: 1,
    baseScale: 1,
  });

  const [isDragOver, setIsDragOver] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [isExporting, setIsExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [syncWarning, setSyncWarning] = useState<string | null>(null);
  const [previewDataUrl, setPreviewDataUrl] = useState<string | null>(null);

  // Active pointers for mouse drag, single-finger pan, and two-finger pinch
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchStateRef = useRef<{
    distance: number;
    midX: number;
    midY: number;
  } | null>(null);

  const computeBaseScale = useCallback(
    (img: HTMLImageElement, analysis: FrameCutoutAnalysis | null): number => {
      const bounds = analysis?.bounds;
      const boxW = LIVE_SIZE * (bounds ? bounds.width : 1);
      const boxH = LIVE_SIZE * (bounds ? bounds.height : 1);
      return Math.max(boxW / img.naturalWidth, boxH / img.naturalHeight);
    },
    []
  );

  // Load and analyze active PNG campaign frame
  useEffect(() => {
    let cancelled = false;
    const frameUrl = config.activeFrameUrl || DEFAULT_FRAME_URL;
    setFrameError(null);

    loadCorsSafeImage(frameUrl)
      .then((img) => {
        if (cancelled) return;
        const analysis = analyzeFrameCutout(img, 512);
        setFrameImage(img);
        setCutoutAnalysis(analysis);

        setUserPhoto((currentPhoto) => {
          if (currentPhoto) {
            const nextBase = computeBaseScale(currentPhoto, analysis);
            setTransform({
              offsetX: 0,
              offsetY: 0,
              zoom: 1,
              baseScale: nextBase,
            });
          }
          return currentPhoto;
        });
      })
      .catch(async () => {
        if (cancelled) return;
        if (frameUrl !== DEFAULT_FRAME_URL) {
          try {
            const fallbackImg = await loadCorsSafeImage(DEFAULT_FRAME_URL);
            if (cancelled) return;
            const analysis = analyzeFrameCutout(fallbackImg, 512);
            setFrameImage(fallbackImg);
            setCutoutAnalysis(analysis);
            return;
          } catch {
            // Fall through to error
          }
        }
        setFrameError('Unable to load campaign frame image.');
      });

    return () => {
      cancelled = true;
    };
  }, [config.activeFrameUrl, computeBaseScale]);

  // Revoke previous supporter photo object URL on replace/unmount
  useEffect(() => {
    return () => {
      if (photoObjectUrl) {
        URL.revokeObjectURL(photoObjectUrl);
      }
    };
  }, [photoObjectUrl]);

  const renderComposition = useCallback(
    (
      targetCanvas: HTMLCanvasElement,
      size: number,
      photoLayerCache: React.MutableRefObject<HTMLCanvasElement | null>,
      currentTransform: PhotoTransform
    ) => {
      const ctx = targetCanvas.getContext('2d');
      if (!ctx) return;

      if (targetCanvas.width !== size || targetCanvas.height !== size) {
        targetCanvas.width = size;
        targetCanvas.height = size;
      }

      ctx.clearRect(0, 0, size, size);
      const ratio = size / LIVE_SIZE;

      if (userPhoto) {
        if (!photoLayerCache.current) {
          photoLayerCache.current = document.createElement('canvas');
        }
        const photoLayer = photoLayerCache.current;
        if (photoLayer.width !== size || photoLayer.height !== size) {
          photoLayer.width = size;
          photoLayer.height = size;
        }
        const pCtx = photoLayer.getContext('2d');
        if (pCtx) {
          pCtx.clearRect(0, 0, size, size);
          pCtx.save();

          const bounds = cutoutAnalysis?.bounds;
          const anchorX = size * (bounds ? bounds.centerX : 0.5);
          const anchorY = size * (bounds ? bounds.centerY : 0.5);

          pCtx.translate(
            anchorX + currentTransform.offsetX * ratio,
            anchorY + currentTransform.offsetY * ratio
          );
          const effectiveScale =
            currentTransform.baseScale * currentTransform.zoom * ratio;
          pCtx.scale(effectiveScale, effectiveScale);
          pCtx.imageSmoothingEnabled = true;
          pCtx.imageSmoothingQuality = 'high';
          pCtx.drawImage(
            userPhoto,
            -userPhoto.naturalWidth / 2,
            -userPhoto.naturalHeight / 2
          );
          pCtx.restore();

          if (cutoutAnalysis?.bounds.hasEnclosedCutout) {
            pCtx.save();
            pCtx.globalCompositeOperation = 'destination-in';
            pCtx.imageSmoothingEnabled = true;
            pCtx.imageSmoothingQuality = 'high';
            pCtx.drawImage(cutoutAnalysis.maskCanvas, 0, 0, size, size);
            pCtx.restore();
          }

          ctx.drawImage(photoLayer, 0, 0, size, size);
        }
      }

      if (frameImage) {
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(frameImage, 0, 0, size, size);
      }
    },
    [userPhoto, frameImage, cutoutAnalysis]
  );

  // Redraw live 1000x1000 preview canvas whenever photo, frame, or transform updates
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    renderComposition(canvas, LIVE_SIZE, photoLayerRef, transform);
  }, [renderComposition, transform]);

  const handleImportFile = useCallback(
    (file: File | null | undefined) => {
      if (!file) return;
      setImportError(null);
      setExportError(null);

      const lower = file.name.toLowerCase();
      const validType =
        ALLOWED_TYPES.has(file.type) ||
        lower.endsWith('.png') ||
        lower.endsWith('.jpg') ||
        lower.endsWith('.jpeg') ||
        lower.endsWith('.webp');

      if (!validType) {
        setImportError('Please select a PNG, JPG, or WebP photo.');
        return;
      }
      if (file.size > MAX_IMPORT_BYTES) {
        setImportError('Photo must be 15 MB or smaller.');
        return;
      }

      const objUrl = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        const nextBase = computeBaseScale(img, cutoutAnalysis);
        setPhotoObjectUrl((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return objUrl;
        });
        setUserPhoto(img);
        setTransform({
          offsetX: 0,
          offsetY: 0,
          zoom: 1,
          baseScale: nextBase,
        });
      };
      img.onerror = () => {
        URL.revokeObjectURL(objUrl);
        setImportError('Unable to decode this image. Please try another file.');
      };
      img.src = objUrl;
    },
    [computeBaseScale, cutoutAnalysis]
  );

  const handleResetCenterFit = useCallback(() => {
    if (!userPhoto) return;
    const nextBase = computeBaseScale(userPhoto, cutoutAnalysis);
    setTransform({
      offsetX: 0,
      offsetY: 0,
      zoom: 1,
      baseScale: nextBase,
    });
  }, [userPhoto, computeBaseScale, cutoutAnalysis]);

  const applyZoomAtCanvasPoint = useCallback(
    (nextZoomRaw: number, canvasPointX: number, canvasPointY: number) => {
      setTransform((prev) => {
        const nextZoom = clampZoom(nextZoomRaw);
        if (nextZoom === prev.zoom) return prev;
        const scaleRatio = nextZoom / prev.zoom;

        const bounds = cutoutAnalysis?.bounds;
        const anchorX = LIVE_SIZE * (bounds ? bounds.centerX : 0.5);
        const anchorY = LIVE_SIZE * (bounds ? bounds.centerY : 0.5);

        const relX = canvasPointX - anchorX;
        const relY = canvasPointY - anchorY;

        return {
          ...prev,
          zoom: nextZoom,
          offsetX: relX - (relX - prev.offsetX) * scaleRatio,
          offsetY: relY - (relY - prev.offsetY) * scaleRatio,
        };
      });
    },
    [cutoutAnalysis]
  );

  const clientPointToCanvas = useCallback(
    (clientX: number, clientY: number): { x: number; y: number } => {
      const canvas = canvasRef.current;
      if (!canvas) return { x: LIVE_SIZE / 2, y: LIVE_SIZE / 2 };
      const rect = canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return { x: LIVE_SIZE / 2, y: LIVE_SIZE / 2 };
      return {
        x: ((clientX - rect.left) / rect.width) * LIVE_SIZE,
        y: ((clientY - rect.top) / rect.height) * LIVE_SIZE,
      };
    },
    []
  );

  // Non-passive wheel listener for smooth multiplicative trackpad/mouse zoom
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const handleWheel = (e: WheelEvent) => {
      if (!userPhoto) return;
      e.preventDefault();
      const clampedDelta = Math.max(-180, Math.min(180, e.deltaY));
      const factor = Math.exp(-clampedDelta * 0.0022);
      const pt = clientPointToCanvas(e.clientX, e.clientY);

      setTransform((prev) => {
        const nextZoom = clampZoom(prev.zoom * factor);
        if (nextZoom === prev.zoom) return prev;
        const scaleRatio = nextZoom / prev.zoom;
        const bounds = cutoutAnalysis?.bounds;
        const anchorX = LIVE_SIZE * (bounds ? bounds.centerX : 0.5);
        const anchorY = LIVE_SIZE * (bounds ? bounds.centerY : 0.5);
        const relX = pt.x - anchorX;
        const relY = pt.y - anchorY;

        return {
          ...prev,
          zoom: nextZoom,
          offsetX: relX - (relX - prev.offsetX) * scaleRatio,
          offsetY: relY - (relY - prev.offsetY) * scaleRatio,
        };
      });
    };

    canvas.addEventListener('wheel', handleWheel, { passive: false });
    return () => {
      canvas.removeEventListener('wheel', handleWheel);
    };
  }, [userPhoto, clientPointToCanvas, cutoutAnalysis]);

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!userPhoto) {
      fileInputRef.current?.click();
      return;
    }
    e.currentTarget.focus({ preventScroll: true });
    e.currentTarget.setPointerCapture(e.pointerId);
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointersRef.current.size === 2) {
      const pts = Array.from(pointersRef.current.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      pinchStateRef.current = {
        distance: Math.max(1, dist),
        midX: (pts[0].x + pts[1].x) / 2,
        midY: (pts[0].y + pts[1].y) / 2,
      };
    } else {
      pinchStateRef.current = null;
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!userPhoto || !pointersRef.current.has(e.pointerId)) return;
    const prevPos = pointersRef.current.get(e.pointerId)!;
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width) return;
    const cssToCanvas = LIVE_SIZE / rect.width;

    if (pointersRef.current.size === 1) {
      const dx = (e.clientX - prevPos.x) * cssToCanvas;
      const dy = (e.clientY - prevPos.y) * cssToCanvas;
      setTransform((prev) => ({
        ...prev,
        offsetX: prev.offsetX + dx,
        offsetY: prev.offsetY + dy,
      }));
    } else if (pointersRef.current.size === 2) {
      const pts = Array.from(pointersRef.current.values());
      const newDist = Math.max(1, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
      const newMidX = (pts[0].x + pts[1].x) / 2;
      const newMidY = (pts[0].y + pts[1].y) / 2;

      const prevPinch = pinchStateRef.current;
      if (prevPinch) {
        const pinchRatio = newDist / prevPinch.distance;
        const panDx = (newMidX - prevPinch.midX) * cssToCanvas;
        const panDy = (newMidY - prevPinch.midY) * cssToCanvas;
        const midCanvasPt = clientPointToCanvas(newMidX, newMidY);

        setTransform((prev) => {
          const nextZoom = clampZoom(prev.zoom * pinchRatio);
          const actualScaleRatio = nextZoom / prev.zoom;
          const bounds = cutoutAnalysis?.bounds;
          const anchorX = LIVE_SIZE * (bounds ? bounds.centerX : 0.5);
          const anchorY = LIVE_SIZE * (bounds ? bounds.centerY : 0.5);
          const relX = midCanvasPt.x - anchorX;
          const relY = midCanvasPt.y - anchorY;

          return {
            ...prev,
            zoom: nextZoom,
            offsetX: relX - (relX - prev.offsetX) * actualScaleRatio + panDx,
            offsetY: relY - (relY - prev.offsetY) * actualScaleRatio + panDy,
          };
        });
      }

      pinchStateRef.current = {
        distance: newDist,
        midX: newMidX,
        midY: newMidY,
      };
    }
  };

  const handlePointerUpOrCancel = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    pointersRef.current.delete(e.pointerId);
    if (pointersRef.current.size < 2) {
      pinchStateRef.current = null;
    }
  };

  const handleDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!userPhoto) return;
    const pt = clientPointToCanvas(e.clientX, e.clientY);
    const factor = e.shiftKey || e.altKey ? 0.72 : 1.4;
    applyZoomAtCanvasPoint(transform.zoom * factor, pt.x, pt.y);
  };

  const handleCanvasKeyDown = (e: React.KeyboardEvent<HTMLCanvasElement>) => {
    if (!userPhoto) {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        fileInputRef.current?.click();
      }
      return;
    }

    const step = e.shiftKey ? 24 : 6;
    const bounds = cutoutAnalysis?.bounds;
    const centerX = LIVE_SIZE * (bounds ? bounds.centerX : 0.5);
    const centerY = LIVE_SIZE * (bounds ? bounds.centerY : 0.5);

    switch (e.key) {
      case 'ArrowLeft':
        e.preventDefault();
        setTransform((p) => ({ ...p, offsetX: p.offsetX - step }));
        break;
      case 'ArrowRight':
        e.preventDefault();
        setTransform((p) => ({ ...p, offsetX: p.offsetX + step }));
        break;
      case 'ArrowUp':
        e.preventDefault();
        setTransform((p) => ({ ...p, offsetY: p.offsetY - step }));
        break;
      case 'ArrowDown':
        e.preventDefault();
        setTransform((p) => ({ ...p, offsetY: p.offsetY + step }));
        break;
      case '+':
      case '=':
        e.preventDefault();
        applyZoomAtCanvasPoint(transform.zoom * 1.12, centerX, centerY);
        break;
      case '-':
      case '_':
        e.preventDefault();
        applyZoomAtCanvasPoint(transform.zoom / 1.12, centerX, centerY);
        break;
      case '0':
        e.preventDefault();
        handleResetCenterFit();
        break;
    }
  };

  const handleOpenPreview = () => {
    if (!userPhoto || !frameImage) return;
    const previewCanvas = document.createElement('canvas');
    previewCanvas.width = LIVE_SIZE;
    previewCanvas.height = LIVE_SIZE;
    renderComposition(previewCanvas, LIVE_SIZE, photoLayerRef, transform);
    try {
      setPreviewDataUrl(previewCanvas.toDataURL('image/png'));
    } catch {
      setExportError('Unable to generate preview due to image CORS restrictions.');
    }
  };

  useEffect(() => {
    if (!previewDataUrl) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPreviewDataUrl(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [previewDataUrl]);

  const handleDownloadPng = async () => {
    if (!frameImage || !userPhoto || isExportingRef.current) return;
    isExportingRef.current = true;
    setIsExporting(true);
    setExportError(null);
    setSyncWarning(null);

    try {
      const exportCanvas = document.createElement('canvas');
      exportCanvas.width = EXPORT_SIZE;
      exportCanvas.height = EXPORT_SIZE;
      renderComposition(exportCanvas, EXPORT_SIZE, exportPhotoLayerRef, transform);

      const fileName = `dmc-jui-punjab-profile-${Date.now()}.png`;

      const blob = await new Promise<Blob | null>((resolve) => {
        try {
          exportCanvas.toBlob((b) => resolve(b), 'image/png');
        } catch {
          resolve(null);
        }
      });

      if (blob) {
        const blobUrl = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = blobUrl;
        link.download = fileName;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(blobUrl), 2500);
      } else {
        // Fallback to data URL conversion
        const dataUrl = exportCanvas.toDataURL('image/png');
        const link = document.createElement('a');
        link.href = dataUrl;
        link.download = fileName;
        document.body.appendChild(link);
        link.click();
        link.remove();
      }

      if (onDownloadComplete) {
        try {
          await onDownloadComplete();
        } catch (syncErr) {
          console.warn('Supporter counter sync failed after download:', syncErr);
          setSyncWarning(
            'Your photo downloaded, though the live Supporter counter could not sync right now.'
          );
        }
      }
    } catch (err) {
      console.error('Export PNG failed:', err);
      setExportError('Could not export PNG. Please verify your photo and try again.');
    } finally {
      isExportingRef.current = false;
      setIsExporting(false);
    }
  };

  return (
    <section
      id="studio"
      className="relative z-10 max-w-4xl mx-auto px-4 sm:px-6 pt-8 sm:pt-12 pb-14"
    >
      {/* Campaign Header */}
      <div className="text-center max-w-2xl mx-auto mb-7 sm:mb-9">
        <p className="text-xs sm:text-sm font-semibold uppercase tracking-[0.16em] text-[#B08D57]">
          {config.eyebrow}
        </p>
        <h1 className="mt-2.5 font-display font-extrabold text-2xl sm:text-4xl lg:text-[2.65rem] leading-[1.15] tracking-tight text-[#141D18] text-balance">
          <span className="block">{config.headlineLine1}</span>
          <span className="block text-[#064E3B] mt-1">{config.headlineLine2}</span>
        </h1>
        {config.meta ? (
          <p className="mt-2.5 text-sm text-[#141D18]/70">{config.meta}</p>
        ) : null}
      </div>

      {/* Centered Canvas Editor Card */}
      <div className="max-w-[580px] w-full mx-auto bg-white border border-[#E4E7E2] rounded-2xl shadow-sm p-4 sm:p-6">
        <input
          ref={fileInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            handleImportFile(file);
          }}
        />

        <div
          className={`relative rounded-xl overflow-hidden border transition-colors ${
            isDragOver
              ? 'border-[#064E3B] ring-2 ring-[#064E3B]/25'
              : 'border-[#E4E7E2]'
          }`}
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragOver(true);
          }}
          onDragLeave={() => setIsDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragOver(false);
            const file = e.dataTransfer.files?.[0];
            handleImportFile(file);
          }}
        >
          <canvas
            ref={canvasRef}
            width={LIVE_SIZE}
            height={LIVE_SIZE}
            tabIndex={0}
            role="application"
            aria-label="Interactive 1:1 campaign profile photo canvas. Drag to move, scroll or pinch to zoom, arrow keys to nudge, plus or minus to zoom, zero to reset."
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUpOrCancel}
            onPointerCancel={handlePointerUpOrCancel}
            onDoubleClick={handleDoubleClick}
            onKeyDown={handleCanvasKeyDown}
            className={`w-full aspect-square block bg-[#FAF9F6] select-none touch-none outline-none focus-visible:ring-2 focus-visible:ring-[#064E3B] ${
              userPhoto ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'
            }`}
          />

          {!userPhoto && !frameError ? (
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              aria-label="Import your photo into the campaign frame"
              style={
                cutoutAnalysis?.bounds.hasEnclosedCutout
                  ? {
                      left: `${cutoutAnalysis.bounds.minX * 100}%`,
                      top: `${cutoutAnalysis.bounds.minY * 100}%`,
                      width: `${cutoutAnalysis.bounds.width * 100}%`,
                      height: `${cutoutAnalysis.bounds.height * 100}%`,
                    }
                  : undefined
              }
              className={`${
                cutoutAnalysis?.bounds.hasEnclosedCutout
                  ? 'absolute flex flex-col items-center justify-center text-center p-3 rounded-xl bg-[#FAF9F6]/70 hover:bg-[#FAF9F6]/90'
                  : 'absolute inset-0 flex flex-col items-center justify-center text-center p-6 bg-[#FAF9F6]/45 hover:bg-[#FAF9F6]/65'
              } transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#064E3B]`}
            >
              <span className="w-10 h-10 sm:w-11 sm:h-11 rounded-full bg-[#064E3B] text-white flex items-center justify-center shadow-sm">
                <Upload className="w-5 h-5" />
              </span>
              <span className="mt-2.5 font-display text-xs sm:text-sm font-semibold text-[#141D18]">
                Tap or drop photo
              </span>
            </button>
          ) : null}

          {frameError ? (
            <div className="absolute inset-0 flex items-center justify-center bg-[#FAF9F6]/90 p-6 text-center">
              <p className="text-sm font-medium text-red-700">{frameError}</p>
            </div>
          ) : null}
        </div>

        {(importError || exportError) && (
          <p role="alert" className="mt-3 text-xs sm:text-sm font-medium text-red-700 text-center">
            {importError || exportError}
          </p>
        )}

        {syncWarning && (
          <p
            role="status"
            className="mt-3 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 text-center"
          >
            {syncWarning}
          </p>
        )}

        {/* Three-Button Row */}
        <div className="mt-4 grid grid-cols-3 gap-2 sm:gap-3">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3.5 py-2.5 rounded-xl border border-[#E4E7E2] bg-white hover:bg-[#FAF9F6] text-xs sm:text-sm font-medium text-[#141D18] transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#064E3B]"
          >
            <Upload className="w-4 h-4 text-[#064E3B] shrink-0" />
            <span className="truncate">{userPhoto ? 'Replace Photo' : 'Import Photo'}</span>
          </button>

          <button
            type="button"
            disabled={!userPhoto}
            onClick={handleResetCenterFit}
            className="inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3.5 py-2.5 rounded-xl border border-[#E4E7E2] bg-white hover:bg-[#FAF9F6] disabled:opacity-45 disabled:cursor-not-allowed text-xs sm:text-sm font-medium text-[#141D18] transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#064E3B]"
          >
            <Maximize2 className="w-4 h-4 text-[#064E3B] shrink-0" />
            <span className="truncate">Center &amp; Fit</span>
          </button>

          <button
            type="button"
            disabled={!userPhoto || !frameImage}
            onClick={handleOpenPreview}
            className="inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3.5 py-2.5 rounded-xl border border-[#E4E7E2] bg-white hover:bg-[#FAF9F6] disabled:opacity-45 disabled:cursor-not-allowed text-xs sm:text-sm font-medium text-[#141D18] transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#064E3B]"
          >
            <Eye className="w-4 h-4 text-[#064E3B] shrink-0" />
            <span className="truncate">Preview Final</span>
          </button>
        </div>

        {/* Primary Full-Width Download CTA */}
        <button
          type="button"
          disabled={!userPhoto || !frameImage || isExporting}
          onClick={handleDownloadPng}
          className="mt-3 w-full inline-flex items-center justify-center gap-2 py-3.5 px-6 rounded-xl bg-[#064E3B] hover:bg-[#053e2f] disabled:bg-[#064E3B]/45 disabled:cursor-not-allowed text-white font-display text-sm sm:text-base font-bold tracking-wide transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#064E3B] focus-visible:ring-offset-2"
        >
          <Download className="w-4 h-4 sm:w-5 sm:h-5 shrink-0" />
          <span>{isExporting ? 'EXPORTING PNG...' : 'DOWNLOAD IMAGE'}</span>
        </button>
      </div>

      {/* 1:1 Composition Preview Modal */}
      {previewDataUrl ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Final 1:1 profile preview"
          onClick={() => setPreviewDataUrl(null)}
          className="fixed inset-0 z-50 bg-[#141D18]/75 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="max-w-lg w-full bg-white border border-[#E4E7E2] rounded-2xl shadow-xl p-4 sm:p-5"
          >
            <div className="flex items-center justify-between gap-4 pb-3 border-b border-[#E4E7E2]">
              <h2 className="font-display text-base font-bold text-[#141D18]">
                Final Composition Preview
              </h2>
              <button
                type="button"
                aria-label="Close preview"
                onClick={() => setPreviewDataUrl(null)}
                className="p-1.5 rounded-lg text-[#141D18]/70 hover:text-[#141D18] hover:bg-[#FAF9F6] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#064E3B]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="mt-4 rounded-xl overflow-hidden border border-[#E4E7E2] bg-[#FAF9F6]">
              <img
                src={previewDataUrl}
                alt="Composed profile campaign preview"
                className="w-full aspect-square object-contain block"
              />
            </div>

            <div className="mt-4 flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setPreviewDataUrl(null)}
                className="px-4 py-2.5 rounded-xl border border-[#E4E7E2] text-sm font-medium text-[#141D18] hover:bg-[#FAF9F6] transition-colors"
              >
                Close
              </button>
              <button
                type="button"
                disabled={isExporting}
                onClick={async () => {
                  await handleDownloadPng();
                  setPreviewDataUrl(null);
                }}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#064E3B] hover:bg-[#053e2f] text-white text-sm font-semibold transition-colors"
              >
                <Download className="w-4 h-4" />
                <span>{isExporting ? 'Exporting...' : 'Download PNG'}</span>
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
