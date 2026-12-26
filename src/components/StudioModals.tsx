import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { PixelBuffer } from '../engine/types';
import {
  applyFilterToBuffer,
  applyLiquifyBrush,
  downscalePixelBuffer,
  FilterId,
  FilterParams,
  scaleFilterParamsForProxy,
  upscalePixelBuffer,
} from '../engine/filters';
import { applyCameraRaw, CameraRawParams } from '../engine/adjustments';
import { applyPortraitRetouch, PortraitRetouchParams } from '../engine/retouching';
import { clonePixelBuffer } from '../engine/compositor';
import { detectLowEndDevice } from '../engine/storage';
import { runCameraRawInWorker, runFilterInWorker, runPortraitRetouchInWorker } from '../engine/workerClient';
import { DragGripIndicator, useDraggableDialog } from './FloatingWindow';

function renderBufferToCanvas(buf: PixelBuffer, canvas: HTMLCanvasElement) {
  if (canvas.width !== buf.width) canvas.width = buf.width;
  if (canvas.height !== buf.height) canvas.height = buf.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.putImageData(new ImageData(new Uint8ClampedArray(buf.data), buf.width, buf.height), 0, 0);
}

const PREVIEW_MAX_SIDE = detectLowEndDevice() ? 320 : 420;
const FULL_REFINE_DELAY_MS = 140;

interface FilterModalProps {
  filterId: FilterId;
  source: PixelBuffer;
  onLivePreview?: (result: PixelBuffer | null) => void;
  onApply: (result: PixelBuffer, params: FilterParams) => void;
  onClose: () => void;
}

export const FilterModal: React.FC<FilterModalProps> = ({ filterId, source, onLivePreview, onApply, onClose }) => {
  const [params, setParams] = useState<FilterParams>({
    id: filterId,
    radius: filterId === 'oil-paint' || filterId === 'surface-blur' ? 3 : 5,
    amount: filterId === 'smart-sharpen' || filterId === 'unsharp-mask' ? 120 : 40,
    angle: filterId === 'twirl' ? 90 : 0,
    threshold: 20,
    wavelength: 28,
    amplitude: 12,
    levels: 6,
    cellSize: 12,
    monochrome: false,
    vignetteSize: 65,
    distortionK: -25,
    perspectiveX: 0,
    perspectiveY: 18,
  });
  const [previewOrig, setPreviewOrig] = useState(false);
  const [liveCanvas, setLiveCanvas] = useState(true);
  const [applying, setApplying] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const onLivePreviewRef = useRef(onLivePreview);
  onLivePreviewRef.current = onLivePreview;

  // Track active slider dragging so full-res refinement waits until pointer release
  const isScrubbingRef = useRef(false);
  const rafRef = useRef<number | null>(null);
  const refineTimerRef = useRef<number | null>(null);
  const refineSeqRef = useRef(0);
  const mountedRef = useRef(true);
  const lastFullResultRef = useRef<{ key: string; buf: PixelBuffer } | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      refineSeqRef.current++;
    };
  }, []);

  // Build pure-JS downscaled proxy once per source (no DOM canvas readback stall)
  const proxyInfo = useMemo(() => {
    const proxy = downscalePixelBuffer(source, PREVIEW_MAX_SIDE);
    const scale = source.width > 0 ? proxy.width / source.width : 1;
    return { proxy, scale, isDownscaled: proxy !== source };
  }, [source]);

  const paramsKey = useMemo(() => JSON.stringify(params), [params]);
  const paramsRef = useRef(params);
  paramsRef.current = params;
  const paramsKeyRef = useRef(paramsKey);
  paramsKeyRef.current = paramsKey;

  useEffect(() => {
    lastFullResultRef.current = null;
  }, [source]);

  const scheduleFullRefine = useCallback(() => {
    if (refineTimerRef.current !== null) {
      window.clearTimeout(refineTimerRef.current);
      refineTimerRef.current = null;
    }
    if (!onLivePreviewRef.current || !proxyInfo.isDownscaled) return;
    const key = paramsKeyRef.current;
    const snapParams = paramsRef.current;
    const seq = ++refineSeqRef.current;
    refineTimerRef.current = window.setTimeout(() => {
      refineTimerRef.current = null;
      if (!mountedRef.current || isScrubbingRef.current || paramsKeyRef.current !== key || refineSeqRef.current !== seq) return;
      void runFilterInWorker(
        source,
        snapParams,
        () => !mountedRef.current || paramsKeyRef.current !== key || refineSeqRef.current !== seq
      ).then((fullBuf) => {
        if (!fullBuf || !mountedRef.current || paramsKeyRef.current !== key || refineSeqRef.current !== seq) return;
        lastFullResultRef.current = { key, buf: fullBuf };
        onLivePreviewRef.current?.(fullBuf);
      });
    }, FULL_REFINE_DELAY_MS);
  }, [source, proxyInfo.isDownscaled]);

  const { windowRef, dragging, resetPosition, headerProps } = useDraggableDialog();

  // Two-phase preview: instant rAF proxy preview during slider drags, idle worker full-res refinement
  useEffect(() => {
    const showOrig = previewOrig || !liveCanvas;
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (refineTimerRef.current !== null) {
      window.clearTimeout(refineTimerRef.current);
      refineTimerRef.current = null;
    }

    if (showOrig) {
      refineSeqRef.current++;
      if (canvasRef.current) renderBufferToCanvas(proxyInfo.proxy, canvasRef.current);
      onLivePreviewRef.current?.(null);
      return;
    }

    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = null;
      const cached = lastFullResultRef.current;
      if (cached && cached.key === paramsKey) {
        if (canvasRef.current) {
          renderBufferToCanvas(downscalePixelBuffer(cached.buf, PREVIEW_MAX_SIDE), canvasRef.current);
        }
        onLivePreviewRef.current?.(cached.buf);
        return;
      }

      if (canvasRef.current) {
        const previewParams = scaleFilterParamsForProxy(params, proxyInfo.scale);
        renderBufferToCanvas(applyFilterToBuffer(proxyInfo.proxy, previewParams), canvasRef.current);
      }

      if (!onLivePreviewRef.current) return;

      if (!proxyInfo.isDownscaled) {
        const fullBuf = applyFilterToBuffer(source, params);
        lastFullResultRef.current = { key: paramsKey, buf: fullBuf };
        onLivePreviewRef.current(fullBuf);
      } else {
        // Compute super-fast proxy preview & upscale cleanly to match document dimensions
        const previewParams = scaleFilterParamsForProxy(params, proxyInfo.scale);
        const fastBuf = applyFilterToBuffer(proxyInfo.proxy, previewParams);
        const upscaled = upscalePixelBuffer(fastBuf, source.width, source.height);
        onLivePreviewRef.current(upscaled);
        if (!isScrubbingRef.current) {
          scheduleFullRefine();
        }
      }
    });

    return () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      if (refineTimerRef.current !== null) {
        window.clearTimeout(refineTimerRef.current);
        refineTimerRef.current = null;
      }
    };
  }, [params, paramsKey, previewOrig, liveCanvas, source, proxyInfo, scheduleFullRefine]);

  // Global release listener ensures full-res refinement fires even if pointer leaves slider
  useEffect(() => {
    const endScrub = () => {
      if (!isScrubbingRef.current) return;
      isScrubbingRef.current = false;
      if (!previewOrig && liveCanvas) {
        scheduleFullRefine();
      }
    };
    window.addEventListener('pointerup', endScrub);
    window.addEventListener('pointercancel', endScrub);
    return () => {
      window.removeEventListener('pointerup', endScrub);
      window.removeEventListener('pointercancel', endScrub);
    };
  }, [previewOrig, liveCanvas, scheduleFullRefine]);

  const scrubHandlers = {
    onPointerDown: () => {
      isScrubbingRef.current = true;
    },
    onPointerUp: () => {
      isScrubbingRef.current = false;
      if (!previewOrig && liveCanvas) scheduleFullRefine();
    },
  };

  const handleApply = async () => {
    if (applying) return;
    const cached = lastFullResultRef.current;
    if (cached && cached.key === paramsKey) {
      onApply(cached.buf, params);
      return;
    }
    setApplying(true);
    try {
      const finalBuf = await runFilterInWorker(source, params, () => !mountedRef.current);
      if (finalBuf && mountedRef.current) {
        onApply(finalBuf, params);
      }
    } finally {
      if (mountedRef.current) setApplying(false);
    }
  };

  const radiusMax =
    filterId === 'oil-paint' || filterId === 'median'
      ? 6
      : filterId === 'gaussian-blur' || filterId === 'motion-blur'
        ? 50
        : filterId === 'lens-blur'
          ? 30
          : 25;
  const radiusMin = filterId === 'gaussian-blur' || filterId === 'motion-blur' || filterId === 'lens-blur' ? 0 : 1;

  return (
    <div className="fixed inset-0 z-50 bg-transparent pointer-events-none flex items-center justify-end pr-6 p-4">
      <div
        ref={windowRef}
        className={`pointer-events-auto bg-[#1c1e24]/95 backdrop-blur-sm border border-[#454a57] rounded-lg shadow-2xl w-full ${
          onLivePreview ? 'max-w-[300px]' : 'max-w-3xl'
        } overflow-hidden text-[#e5e7eb]`}
      >
        <div
          {...headerProps}
          className={`px-4 py-2.5 bg-[#22252c] border-b border-[#2f333d] flex items-center justify-between select-none ${
            dragging ? 'cursor-grabbing' : 'cursor-grab'
          }`}
        >
          <h3 className="text-[13px] font-semibold capitalize">{filterId.replace(/-/g, ' ')}</h3>
          <div className="flex items-center gap-1.5">
            <DragGripIndicator onReset={resetPosition} />
            <button type="button" onClick={onClose} className="text-[#9ca3af] hover:text-white">
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
        <div className={onLivePreview ? 'p-3.5 space-y-3' : 'p-4 grid grid-cols-1 md:grid-cols-3 gap-4'}>
          {!onLivePreview && (
            <div className="md:col-span-2 bg-[#131518] border border-[#2b2e36] rounded flex items-center justify-center p-2 min-h-[280px] max-h-[380px] overflow-hidden">
              <canvas ref={canvasRef} className="max-w-full max-h-[350px] object-contain" />
            </div>
          )}
          <div className="space-y-3 text-[12px]">
            {['gaussian-blur', 'motion-blur', 'lens-blur', 'surface-blur', 'smart-sharpen', 'unsharp-mask', 'noise-reduction', 'median', 'high-pass', 'oil-paint'].includes(filterId) && (
              <label className="block space-y-1">
                <div className="flex justify-between"><span>Radius</span><span className="font-mono">{params.radius}px</span></div>
                <input
                  type="range"
                  min={radiusMin}
                  max={radiusMax}
                  value={params.radius}
                  {...scrubHandlers}
                  onChange={(e) => setParams({ ...params, radius: Number(e.target.value) })}
                  className="w-full accent-[#3b82f6]"
                />
              </label>
            )}
            {['radial-blur', 'smart-sharpen', 'unsharp-mask', 'add-noise', 'pinch', 'emboss', 'vignette', 'film-grain'].includes(filterId) && (
              <label className="block space-y-1">
                <div className="flex justify-between"><span>Amount</span><span className="font-mono">{params.amount}%</span></div>
                <input
                  type="range"
                  min={filterId === 'pinch' ? -80 : filterId === 'radial-blur' ? 0 : 1}
                  max={filterId === 'smart-sharpen' || filterId === 'unsharp-mask' ? 300 : 100}
                  value={params.amount}
                  {...scrubHandlers}
                  onChange={(e) => setParams({ ...params, amount: Number(e.target.value) })}
                  className="w-full accent-[#3b82f6]"
                />
              </label>
            )}
            {['motion-blur', 'twirl'].includes(filterId) && (
              <label className="block space-y-1">
                <div className="flex justify-between"><span>Angle</span><span className="font-mono">{params.angle}°</span></div>
                <input
                  type="range"
                  min={-360}
                  max={360}
                  value={params.angle}
                  {...scrubHandlers}
                  onChange={(e) => setParams({ ...params, angle: Number(e.target.value) })}
                  className="w-full accent-[#3b82f6]"
                />
              </label>
            )}
            {['surface-blur', 'noise-reduction', 'smart-sharpen'].includes(filterId) && (
              <label className="block space-y-1">
                <div className="flex justify-between"><span>Threshold</span><span className="font-mono">{params.threshold}</span></div>
                <input
                  type="range"
                  min={1}
                  max={80}
                  value={params.threshold}
                  {...scrubHandlers}
                  onChange={(e) => setParams({ ...params, threshold: Number(e.target.value) })}
                  className="w-full accent-[#3b82f6]"
                />
              </label>
            )}
            {['wave', 'ripple'].includes(filterId) && (
              <>
                <label className="block space-y-1">
                  <div className="flex justify-between"><span>Wavelength</span><span className="font-mono">{params.wavelength}px</span></div>
                  <input
                    type="range"
                    min={6}
                    max={120}
                    value={params.wavelength}
                    {...scrubHandlers}
                    onChange={(e) => setParams({ ...params, wavelength: Number(e.target.value) })}
                    className="w-full accent-[#3b82f6]"
                  />
                </label>
                <label className="block space-y-1">
                  <div className="flex justify-between"><span>Amplitude</span><span className="font-mono">{params.amplitude}px</span></div>
                  <input
                    type="range"
                    min={0}
                    max={60}
                    value={params.amplitude}
                    {...scrubHandlers}
                    onChange={(e) => setParams({ ...params, amplitude: Number(e.target.value) })}
                    className="w-full accent-[#3b82f6]"
                  />
                </label>
              </>
            )}
            {filterId === 'pixelate' && (
              <label className="block space-y-1">
                <div className="flex justify-between"><span>Cell Size</span><span className="font-mono">{params.cellSize}px</span></div>
                <input
                  type="range"
                  min={2}
                  max={48}
                  value={params.cellSize}
                  {...scrubHandlers}
                  onChange={(e) => setParams({ ...params, cellSize: Number(e.target.value) })}
                  className="w-full accent-[#3b82f6]"
                />
              </label>
            )}
            {(filterId === 'posterize' || filterId === 'oil-paint') && (
              <label className="block space-y-1">
                <div className="flex justify-between"><span>Levels</span><span className="font-mono">{params.levels}</span></div>
                <input
                  type="range"
                  min={2}
                  max={24}
                  value={params.levels}
                  {...scrubHandlers}
                  onChange={(e) => setParams({ ...params, levels: Number(e.target.value) })}
                  className="w-full accent-[#3b82f6]"
                />
              </label>
            )}
            {filterId === 'lens-correction' && (
              <label className="block space-y-1">
                <div className="flex justify-between"><span>Distortion</span><span className="font-mono">{params.distortionK}</span></div>
                <input
                  type="range"
                  min={-80}
                  max={80}
                  value={params.distortionK}
                  {...scrubHandlers}
                  onChange={(e) => setParams({ ...params, distortionK: Number(e.target.value) })}
                  className="w-full accent-[#3b82f6]"
                />
              </label>
            )}
            {filterId === 'perspective-correction' && (
              <>
                <label className="block space-y-1">
                  <div className="flex justify-between"><span>Horizontal</span><span className="font-mono">{params.perspectiveX}</span></div>
                  <input
                    type="range"
                    min={-60}
                    max={60}
                    value={params.perspectiveX}
                    {...scrubHandlers}
                    onChange={(e) => setParams({ ...params, perspectiveX: Number(e.target.value) })}
                    className="w-full accent-[#3b82f6]"
                  />
                </label>
                <label className="block space-y-1">
                  <div className="flex justify-between"><span>Vertical</span><span className="font-mono">{params.perspectiveY}</span></div>
                  <input
                    type="range"
                    min={-60}
                    max={60}
                    value={params.perspectiveY}
                    {...scrubHandlers}
                    onChange={(e) => setParams({ ...params, perspectiveY: Number(e.target.value) })}
                    className="w-full accent-[#3b82f6]"
                  />
                </label>
              </>
            )}
            {filterId === 'vignette' && (
              <label className="block space-y-1">
                <div className="flex justify-between"><span>Midpoint</span><span className="font-mono">{params.vignetteSize}%</span></div>
                <input
                  type="range"
                  min={20}
                  max={95}
                  value={params.vignetteSize}
                  {...scrubHandlers}
                  onChange={(e) => setParams({ ...params, vignetteSize: Number(e.target.value) })}
                  className="w-full accent-[#3b82f6]"
                />
              </label>
            )}
            {filterId === 'add-noise' && (
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={Boolean(params.monochrome)} onChange={(e) => setParams({ ...params, monochrome: e.target.checked })} />
                <span>Monochromatic</span>
              </label>
            )}

            <div className="flex items-center justify-between gap-2">
              <label className="flex items-center gap-1.5 text-[11px] text-[#e5e7eb] cursor-pointer" title="Live preview directly on canvas">
                <input
                  type="checkbox"
                  checked={liveCanvas}
                  onChange={(e) => setLiveCanvas(e.target.checked)}
                  className="accent-[#3b82f6]"
                />
                <span>Live Preview</span>
              </label>
              <button
                type="button"
                onMouseDown={() => setPreviewOrig(true)}
                onMouseUp={() => setPreviewOrig(false)}
                onMouseLeave={() => setPreviewOrig(false)}
                className="px-2 py-1 rounded bg-[#272a33] hover:bg-[#323642] text-[10.5px]"
              >
                Hold Original
              </button>
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-[#2b2e36]">
              <button type="button" onClick={onClose} className="px-3 py-1.5 rounded bg-[#272a33] hover:bg-[#323642]">Cancel</button>
              <button
                type="button"
                disabled={applying}
                onClick={() => void handleApply()}
                className="px-4 py-1.5 rounded bg-[#2563eb] hover:bg-[#1d4ed8] text-white font-medium disabled:opacity-50"
              >
                {applying ? 'Applying...' : 'Apply'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

interface LiquifyModalProps {
  source: PixelBuffer;
  onApply: (result: PixelBuffer) => void;
  onClose: () => void;
}

export const LiquifyModal: React.FC<LiquifyModalProps> = ({ source, onApply, onClose }) => {
  const workBufRef = useRef<PixelBuffer>(clonePixelBuffer(source));
  const [mode, setMode] = useState<'push' | 'bloat' | 'pucker' | 'twirl'>('push');
  const [radius, setRadius] = useState(45);
  const [strength, setStrength] = useState(0.55);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const draggingRef = useRef(false);
  const lastPosRef = useRef<{ x: number; y: number } | null>(null);
  const pendingStrokeRef = useRef<{ x: number; y: number; dx: number; dy: number } | null>(null);
  const rafRef = useRef<number | null>(null);
  const { windowRef, dragging, resetPosition, headerProps } = useDraggableDialog();

  useEffect(() => {
    workBufRef.current = clonePixelBuffer(source);
    if (canvasRef.current) renderBufferToCanvas(workBufRef.current, canvasRef.current);
  }, [source]);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) window.cancelAnimationFrame(rafRef.current);
    };
  }, []);

  const toCanvasCoords = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const buf = workBufRef.current;
    return {
      x: ((e.clientX - rect.left) / rect.width) * buf.width,
      y: ((e.clientY - rect.top) / rect.height) * buf.height,
    };
  };

  const flushLiquify = useCallback(() => {
    rafRef.current = null;
    const stroke = pendingStrokeRef.current;
    if (!stroke) return;
    pendingStrokeRef.current = null;
    const next = applyLiquifyBrush(workBufRef.current, stroke.x, stroke.y, stroke.dx, stroke.dy, radius, mode, strength);
    workBufRef.current = next;
    const canvas = canvasRef.current;
    if (canvas) {
      const ctx = canvas.getContext('2d');
      if (ctx) {
        const minX = Math.max(0, Math.floor(stroke.x - radius - 2));
        const minY = Math.max(0, Math.floor(stroke.y - radius - 2));
        const maxX = Math.min(next.width, Math.ceil(stroke.x + radius + 2));
        const maxY = Math.min(next.height, Math.ceil(stroke.y + radius + 2));
        if (maxX > minX && maxY > minY) {
          const imgData = new ImageData(new Uint8ClampedArray(next.data), next.width, next.height);
          ctx.putImageData(imgData, 0, 0, minX, minY, maxX - minX, maxY - minY);
        }
      }
    }
  }, [radius, mode, strength]);

  return (
    <div className="fixed inset-0 z-50 bg-transparent pointer-events-none flex items-center justify-center p-4">
      <div
        ref={windowRef}
        className="pointer-events-auto bg-[#1c1e24]/95 backdrop-blur-sm border border-[#454a57] rounded-lg shadow-2xl w-full max-w-4xl overflow-hidden text-[#e5e7eb]"
      >
        <div
          {...headerProps}
          className={`px-4 py-2.5 bg-[#22252c] border-b border-[#2f333d] flex items-center justify-between select-none ${
            dragging ? 'cursor-grabbing' : 'cursor-grab'
          }`}
        >
          <h3 className="text-[13px] font-semibold">Liquify Warping Studio</h3>
          <div className="flex items-center gap-1.5">
            <DragGripIndicator onReset={resetPosition} />
            <button type="button" onClick={onClose} className="text-[#9ca3af] hover:text-white"><X className="w-4 h-4" /></button>
          </div>
        </div>
        <div className="p-4 flex gap-4">
          <div className="flex-1 bg-[#131518] border border-[#2b2e36] rounded flex items-center justify-center p-2 max-h-[460px] overflow-hidden">
            <canvas
              ref={canvasRef}
              onPointerDown={(e) => {
                draggingRef.current = true;
                lastPosRef.current = toCanvasCoords(e);
              }}
              onPointerMove={(e) => {
                if (!draggingRef.current || !lastPosRef.current) return;
                const pt = toCanvasCoords(e);
                const dx = pt.x - lastPosRef.current.x;
                const dy = pt.y - lastPosRef.current.y;
                lastPosRef.current = pt;
                if (pendingStrokeRef.current) {
                  pendingStrokeRef.current.x = pt.x;
                  pendingStrokeRef.current.y = pt.y;
                  pendingStrokeRef.current.dx += dx;
                  pendingStrokeRef.current.dy += dy;
                } else {
                  pendingStrokeRef.current = { x: pt.x, y: pt.y, dx, dy };
                }
                if (rafRef.current === null) {
                  rafRef.current = window.requestAnimationFrame(flushLiquify);
                }
              }}
              onPointerUp={() => {
                draggingRef.current = false;
                pendingStrokeRef.current = null;
              }}
              onPointerLeave={() => {
                draggingRef.current = false;
                pendingStrokeRef.current = null;
              }}
              className="max-w-full max-h-[430px] cursor-crosshair"
            />
          </div>
          <div className="w-56 space-y-3 text-[12px]">
            <div className="grid grid-cols-2 gap-1.5">
              {(['push', 'bloat', 'pucker', 'twirl'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMode(m)}
                  className={`py-1.5 rounded capitalize border ${mode === m ? 'bg-[#2563eb] border-[#3b82f6] text-white' : 'bg-[#181a1f] border-[#2c303a]'}`}
                >
                  {m}
                </button>
              ))}
            </div>
            <label className="block space-y-1">
              <div className="flex justify-between"><span>Brush Size</span><span className="font-mono">{radius}px</span></div>
              <input type="range" min={10} max={160} value={radius} onChange={(e) => setRadius(Number(e.target.value))} className="w-full accent-[#3b82f6]" />
            </label>
            <label className="block space-y-1">
              <div className="flex justify-between"><span>Pressure</span><span className="font-mono">{Math.round(strength * 100)}%</span></div>
              <input type="range" min={10} max={100} value={Math.round(strength * 100)} onChange={(e) => setStrength(Number(e.target.value) / 100)} className="w-full accent-[#3b82f6]" />
            </label>
            <button
              type="button"
              onClick={() => {
                workBufRef.current = clonePixelBuffer(source);
                if (canvasRef.current) renderBufferToCanvas(workBufRef.current, canvasRef.current);
              }}
              className="w-full py-1.5 rounded bg-[#272a33] hover:bg-[#323642]"
            >
              Reset Mesh
            </button>
            <div className="flex justify-end gap-2 pt-4 border-t border-[#2b2e36]">
              <button type="button" onClick={onClose} className="px-3 py-1.5 rounded bg-[#272a33]">Cancel</button>
              <button type="button" onClick={() => onApply(clonePixelBuffer(workBufRef.current))} className="px-4 py-1.5 rounded bg-[#2563eb] text-white font-medium">Apply</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

interface CameraRawModalProps {
  source: PixelBuffer;
  onLivePreview?: (result: PixelBuffer | null) => void;
  onApply: (result: PixelBuffer) => void;
  onClose: () => void;
}

export const CameraRawModal: React.FC<CameraRawModalProps> = ({ source, onLivePreview, onApply, onClose }) => {
  const [p, setP] = useState<CameraRawParams>({
    temperature: 0, tint: 0, exposure: 0, contrast: 0,
    highlights: 0, shadows: 0, clarity: 0, vibrance: 0, saturation: 0, dehaze: 0,
  });
  const [liveCanvas, setLiveCanvas] = useState(true);
  const [applying, setApplying] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const onLivePreviewRef = useRef(onLivePreview);
  onLivePreviewRef.current = onLivePreview;
  const isScrubbingRef = useRef(false);
  const rafRef = useRef<number | null>(null);
  const refineTimerRef = useRef<number | null>(null);
  const refineSeqRef = useRef(0);
  const mountedRef = useRef(true);
  const lastFullRef = useRef<{ key: string; buf: PixelBuffer } | null>(null);
  const { windowRef, dragging, resetPosition, headerProps } = useDraggableDialog();

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      refineSeqRef.current++;
    };
  }, []);

  const proxyInfo = useMemo(() => {
    const proxy = downscalePixelBuffer(source, PREVIEW_MAX_SIDE);
    return { proxy, isDownscaled: proxy !== source };
  }, [source]);

  const paramsKey = useMemo(() => JSON.stringify(p), [p]);
  const paramsRef = useRef(p);
  paramsRef.current = p;
  const paramsKeyRef = useRef(paramsKey);
  paramsKeyRef.current = paramsKey;

  useEffect(() => {
    lastFullRef.current = null;
  }, [source]);

  const scheduleFullRefine = useCallback(() => {
    if (refineTimerRef.current !== null) {
      window.clearTimeout(refineTimerRef.current);
      refineTimerRef.current = null;
    }
    if (!onLivePreviewRef.current || !proxyInfo.isDownscaled) return;
    const key = paramsKeyRef.current;
    const snap = paramsRef.current;
    const seq = ++refineSeqRef.current;
    refineTimerRef.current = window.setTimeout(() => {
      refineTimerRef.current = null;
      if (!mountedRef.current || isScrubbingRef.current || paramsKeyRef.current !== key || refineSeqRef.current !== seq) return;
      void runCameraRawInWorker(
        source,
        snap,
        () => !mountedRef.current || paramsKeyRef.current !== key || refineSeqRef.current !== seq
      ).then((fullBuf) => {
        if (!fullBuf || !mountedRef.current || paramsKeyRef.current !== key || refineSeqRef.current !== seq) return;
        lastFullRef.current = { key, buf: fullBuf };
        onLivePreviewRef.current?.(fullBuf);
      });
    }, FULL_REFINE_DELAY_MS);
  }, [source, proxyInfo.isDownscaled]);

  useEffect(() => {
    if (rafRef.current !== null) window.cancelAnimationFrame(rafRef.current);
    if (refineTimerRef.current !== null) window.clearTimeout(refineTimerRef.current);

    if (!liveCanvas) {
      if (canvasRef.current) renderBufferToCanvas(proxyInfo.proxy, canvasRef.current);
      onLivePreviewRef.current?.(null);
      return;
    }

    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = null;
      const cached = lastFullRef.current;
      if (cached && cached.key === paramsKey) {
        if (canvasRef.current) renderBufferToCanvas(downscalePixelBuffer(cached.buf, PREVIEW_MAX_SIDE), canvasRef.current);
        onLivePreviewRef.current?.(cached.buf);
        return;
      }
      const fastBuf = applyCameraRaw(proxyInfo.proxy, p);
      if (canvasRef.current) renderBufferToCanvas(fastBuf, canvasRef.current);
      if (!onLivePreviewRef.current) return;
      if (!proxyInfo.isDownscaled) {
        lastFullRef.current = { key: paramsKey, buf: fastBuf };
        onLivePreviewRef.current(fastBuf);
      } else {
        onLivePreviewRef.current(upscalePixelBuffer(fastBuf, source.width, source.height));
        if (!isScrubbingRef.current) scheduleFullRefine();
      }
    });

    return () => {
      if (rafRef.current !== null) window.cancelAnimationFrame(rafRef.current);
      if (refineTimerRef.current !== null) window.clearTimeout(refineTimerRef.current);
    };
  }, [source, p, paramsKey, liveCanvas, proxyInfo, scheduleFullRefine]);

  useEffect(() => {
    const endScrub = () => {
      if (!isScrubbingRef.current) return;
      isScrubbingRef.current = false;
      if (liveCanvas) scheduleFullRefine();
    };
    window.addEventListener('pointerup', endScrub);
    window.addEventListener('pointercancel', endScrub);
    return () => {
      window.removeEventListener('pointerup', endScrub);
      window.removeEventListener('pointercancel', endScrub);
    };
  }, [liveCanvas, scheduleFullRefine]);

  const sliders: Array<{ key: keyof CameraRawParams; label: string; min: number; max: number; step?: number }> = [
    { key: 'temperature', label: 'Temperature', min: -100, max: 100 },
    { key: 'tint', label: 'Tint', min: -100, max: 100 },
    { key: 'exposure', label: 'Exposure', min: -2.5, max: 2.5, step: 0.1 },
    { key: 'contrast', label: 'Contrast', min: -100, max: 100 },
    { key: 'highlights', label: 'Highlights', min: -100, max: 100 },
    { key: 'shadows', label: 'Shadows', min: -100, max: 100 },
    { key: 'clarity', label: 'Clarity', min: -100, max: 100 },
    { key: 'dehaze', label: 'Dehaze', min: -100, max: 100 },
    { key: 'vibrance', label: 'Vibrance', min: -100, max: 100 },
    { key: 'saturation', label: 'Saturation', min: -100, max: 100 },
  ];

  return (
    <div className="fixed inset-0 z-50 bg-transparent pointer-events-none flex items-center justify-end pr-6 p-4">
      <div
        ref={windowRef}
        className={`pointer-events-auto bg-[#1c1e24]/95 backdrop-blur-sm border border-[#454a57] rounded-lg shadow-2xl w-full ${
          onLivePreview ? 'max-w-[300px]' : 'max-w-4xl'
        } overflow-hidden text-[#e5e7eb]`}
      >
        <div
          {...headerProps}
          className={`px-4 py-2.5 bg-[#22252c] border-b border-[#2f333d] flex items-center justify-between select-none ${
            dragging ? 'cursor-grabbing' : 'cursor-grab'
          }`}
        >
          <h3 className="text-[13px] font-semibold">Camera RAW Studio</h3>
          <div className="flex items-center gap-1.5">
            <DragGripIndicator onReset={resetPosition} />
            <button type="button" onClick={onClose} className="text-[#9ca3af] hover:text-white"><X className="w-4 h-4" /></button>
          </div>
        </div>
        <div className={onLivePreview ? 'p-3.5 space-y-2' : 'p-4 grid grid-cols-1 md:grid-cols-3 gap-4'}>
          {!onLivePreview && (
            <div className="md:col-span-2 bg-[#131518] border border-[#2b2e36] rounded flex items-center justify-center p-2 max-h-[420px]">
              <canvas ref={canvasRef} className="max-w-full max-h-[390px] object-contain" />
            </div>
          )}
          <div className="space-y-2 text-[11px] max-h-[460px] overflow-y-auto pr-1">
            {sliders.map((s) => (
              <label key={s.key} className="block space-y-0.5">
                <div className="flex justify-between">
                  <span className="text-[#cbd5e1]">{s.label}</span>
                  <span className="font-mono tabular-nums">{p[s.key]}</span>
                </div>
                <input
                  type="range"
                  min={s.min}
                  max={s.max}
                  step={s.step ?? 1}
                  value={p[s.key]}
                  onPointerDown={() => { isScrubbingRef.current = true; }}
                  onPointerUp={() => {
                    isScrubbingRef.current = false;
                    if (liveCanvas) scheduleFullRefine();
                  }}
                  onChange={(e) => setP({ ...p, [s.key]: Number(e.target.value) })}
                  className="w-full accent-[#3b82f6]"
                />
              </label>
            ))}
            <div className="flex items-center justify-between gap-2 pt-3 border-t border-[#2b2e36]">
              <label className="flex items-center gap-1.5 text-[11px] text-[#e5e7eb] cursor-pointer">
                <input type="checkbox" checked={liveCanvas} onChange={(e) => setLiveCanvas(e.target.checked)} className="accent-[#3b82f6]" />
                <span>Preview</span>
              </label>
              <div className="flex items-center gap-2">
                <button type="button" onClick={onClose} className="px-3 py-1.5 rounded bg-[#272a33]">Cancel</button>
                <button
                  type="button"
                  disabled={applying}
                  onClick={() => {
                    const cached = lastFullRef.current;
                    if (cached && cached.key === paramsKey) {
                      onApply(cached.buf);
                      return;
                    }
                    if (applying) return;
                    setApplying(true);
                    void runCameraRawInWorker(source, p, () => !mountedRef.current).then((res) => {
                      if (res && mountedRef.current) onApply(res);
                    }).finally(() => {
                      if (mountedRef.current) setApplying(false);
                    });
                  }}
                  className="px-4 py-1.5 rounded bg-[#2563eb] text-white font-medium disabled:opacity-50"
                >
                  {applying ? 'Applying...' : 'Apply'}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

interface PortraitModalProps {
  source: PixelBuffer;
  onLivePreview?: (result: PixelBuffer | null) => void;
  onApply: (result: PixelBuffer) => void;
  onClose: () => void;
}

export const PortraitRetouchModal: React.FC<PortraitModalProps> = ({ source, onLivePreview, onApply, onClose }) => {
  const [p, setP] = useState<PortraitRetouchParams>({
    skinSmoothing: 30,
    blemishRemoval: 20,
    wrinkleReduction: 15,
    teethWhitening: 0,
    eyeEnhancement: 25,
    faceLighting: 0,
    skinToneWarmth: 0,
  });
  const [liveCanvas, setLiveCanvas] = useState(true);
  const [applying, setApplying] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const onLivePreviewRef = useRef(onLivePreview);
  onLivePreviewRef.current = onLivePreview;
  const isScrubbingRef = useRef(false);
  const rafRef = useRef<number | null>(null);
  const refineTimerRef = useRef<number | null>(null);
  const refineSeqRef = useRef(0);
  const mountedRef = useRef(true);
  const lastFullRef = useRef<{ key: string; buf: PixelBuffer } | null>(null);
  const { windowRef, dragging, resetPosition, headerProps } = useDraggableDialog();

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      refineSeqRef.current++;
    };
  }, []);

  const proxyInfo = useMemo(() => {
    const proxy = downscalePixelBuffer(source, PREVIEW_MAX_SIDE);
    return { proxy, isDownscaled: proxy !== source };
  }, [source]);

  const paramsKey = useMemo(() => JSON.stringify(p), [p]);
  const paramsRef = useRef(p);
  paramsRef.current = p;
  const paramsKeyRef = useRef(paramsKey);
  paramsKeyRef.current = paramsKey;

  useEffect(() => {
    lastFullRef.current = null;
  }, [source]);

  const scheduleFullRefine = useCallback(() => {
    if (refineTimerRef.current !== null) {
      window.clearTimeout(refineTimerRef.current);
      refineTimerRef.current = null;
    }
    if (!onLivePreviewRef.current || !proxyInfo.isDownscaled) return;
    const key = paramsKeyRef.current;
    const snap = paramsRef.current;
    const seq = ++refineSeqRef.current;
    refineTimerRef.current = window.setTimeout(() => {
      refineTimerRef.current = null;
      if (!mountedRef.current || isScrubbingRef.current || paramsKeyRef.current !== key || refineSeqRef.current !== seq) return;
      void runPortraitRetouchInWorker(
        source,
        snap,
        () => !mountedRef.current || paramsKeyRef.current !== key || refineSeqRef.current !== seq
      ).then((fullBuf) => {
        if (!fullBuf || !mountedRef.current || paramsKeyRef.current !== key || refineSeqRef.current !== seq) return;
        lastFullRef.current = { key, buf: fullBuf };
        onLivePreviewRef.current?.(fullBuf);
      });
    }, FULL_REFINE_DELAY_MS);
  }, [source, proxyInfo.isDownscaled]);

  useEffect(() => {
    if (rafRef.current !== null) window.cancelAnimationFrame(rafRef.current);
    if (refineTimerRef.current !== null) window.clearTimeout(refineTimerRef.current);

    if (!liveCanvas) {
      if (canvasRef.current) renderBufferToCanvas(proxyInfo.proxy, canvasRef.current);
      onLivePreviewRef.current?.(null);
      return;
    }

    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = null;
      const cached = lastFullRef.current;
      if (cached && cached.key === paramsKey) {
        if (canvasRef.current) renderBufferToCanvas(downscalePixelBuffer(cached.buf, PREVIEW_MAX_SIDE), canvasRef.current);
        onLivePreviewRef.current?.(cached.buf);
        return;
      }
      const fastBuf = applyPortraitRetouch(proxyInfo.proxy, p);
      if (canvasRef.current) renderBufferToCanvas(fastBuf, canvasRef.current);
      if (!onLivePreviewRef.current) return;
      if (!proxyInfo.isDownscaled) {
        lastFullRef.current = { key: paramsKey, buf: fastBuf };
        onLivePreviewRef.current(fastBuf);
      } else {
        onLivePreviewRef.current(upscalePixelBuffer(fastBuf, source.width, source.height));
        if (!isScrubbingRef.current) scheduleFullRefine();
      }
    });

    return () => {
      if (rafRef.current !== null) window.cancelAnimationFrame(rafRef.current);
      if (refineTimerRef.current !== null) window.clearTimeout(refineTimerRef.current);
    };
  }, [source, p, paramsKey, liveCanvas, proxyInfo, scheduleFullRefine]);

  useEffect(() => {
    const endScrub = () => {
      if (!isScrubbingRef.current) return;
      isScrubbingRef.current = false;
      if (liveCanvas) scheduleFullRefine();
    };
    window.addEventListener('pointerup', endScrub);
    window.addEventListener('pointercancel', endScrub);
    return () => {
      window.removeEventListener('pointerup', endScrub);
      window.removeEventListener('pointercancel', endScrub);
    };
  }, [liveCanvas, scheduleFullRefine]);

  return (
    <div className="fixed inset-0 z-50 bg-transparent pointer-events-none flex items-center justify-end pr-6 p-4">
      <div
        ref={windowRef}
        className={`pointer-events-auto bg-[#1c1e24]/95 backdrop-blur-sm border border-[#454a57] rounded-lg shadow-2xl w-full ${
          onLivePreview ? 'max-w-[300px]' : 'max-w-4xl'
        } overflow-hidden text-[#e5e7eb]`}
      >
        <div
          {...headerProps}
          className={`px-4 py-2.5 bg-[#22252c] border-b border-[#2f333d] flex items-center justify-between select-none ${
            dragging ? 'cursor-grabbing' : 'cursor-grab'
          }`}
        >
          <h3 className="text-[13px] font-semibold">Portrait & Skin Retouching Studio</h3>
          <div className="flex items-center gap-1.5">
            <DragGripIndicator onReset={resetPosition} />
            <button type="button" onClick={onClose} className="text-[#9ca3af] hover:text-white"><X className="w-4 h-4" /></button>
          </div>
        </div>
        <div className={onLivePreview ? 'p-3.5 space-y-2.5' : 'p-4 grid grid-cols-1 md:grid-cols-3 gap-4'}>
          {!onLivePreview && (
            <div className="md:col-span-2 bg-[#131518] border border-[#2b2e36] rounded flex items-center justify-center p-2 max-h-[420px]">
              <canvas ref={canvasRef} className="max-w-full max-h-[390px] object-contain" />
            </div>
          )}
          <div className="space-y-2.5 text-[11px]">
            {(
              [
                ['skinSmoothing', 'Skin Smoothing (Pore-Safe)', 0, 100],
                ['blemishRemoval', 'Blemish Reduction', 0, 100],
                ['wrinkleReduction', 'Wrinkle Softening', 0, 100],
                ['teethWhitening', 'Teeth Whitening', 0, 100],
                ['eyeEnhancement', 'Eye Clarity Boost', 0, 100],
                ['faceLighting', 'Face Lighting', -50, 50],
                ['skinToneWarmth', 'Skin Tone Warmth', -50, 50],
              ] as Array<[keyof PortraitRetouchParams, string, number, number]>
            ).map(([k, label, min, max]) => (
              <label key={k} className="block space-y-0.5">
                <div className="flex justify-between">
                  <span>{label}</span>
                  <span className="font-mono tabular-nums">{p[k]}</span>
                </div>
                <input
                  type="range"
                  min={min}
                  max={max}
                  value={p[k]}
                  onPointerDown={() => { isScrubbingRef.current = true; }}
                  onPointerUp={() => {
                    isScrubbingRef.current = false;
                    if (liveCanvas) scheduleFullRefine();
                  }}
                  onChange={(e) => setP({ ...p, [k]: Number(e.target.value) })}
                  className="w-full accent-[#3b82f6]"
                />
              </label>
            ))}
            <div className="flex items-center justify-between gap-2 pt-3 border-t border-[#2b2e36]">
              <label className="flex items-center gap-1.5 text-[11px] text-[#e5e7eb] cursor-pointer">
                <input type="checkbox" checked={liveCanvas} onChange={(e) => setLiveCanvas(e.target.checked)} className="accent-[#3b82f6]" />
                <span>Preview</span>
              </label>
              <div className="flex items-center gap-2">
                <button type="button" onClick={onClose} className="px-3 py-1.5 rounded bg-[#272a33]">Cancel</button>
                <button
                  type="button"
                  disabled={applying}
                  onClick={() => {
                    const cached = lastFullRef.current;
                    if (cached && cached.key === paramsKey) {
                      onApply(cached.buf);
                      return;
                    }
                    if (applying) return;
                    setApplying(true);
                    void runPortraitRetouchInWorker(source, p, () => !mountedRef.current).then((res) => {
                      if (res && mountedRef.current) onApply(res);
                    }).finally(() => {
                      if (mountedRef.current) setApplying(false);
                    });
                  }}
                  className="px-4 py-1.5 rounded bg-[#2563eb] text-white font-medium disabled:opacity-50"
                >
                  {applying ? 'Applying...' : 'Apply'}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
