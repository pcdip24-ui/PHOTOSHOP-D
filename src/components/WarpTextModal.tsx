import React, { useEffect, useRef, useState } from 'react';
import { TextData, TextWarpType } from '../engine/types';
import { TEXT_WARP_STYLES } from '../engine/textWarp';
import { DragGripIndicator, useDraggableDialog } from './FloatingWindow';

interface WarpTextModalProps {
  initial: Pick<TextData, 'warp' | 'warpAxis' | 'warpBend' | 'warpH' | 'warpV'>;
  onLivePreview: (patch: Pick<TextData, 'warp' | 'warpAxis' | 'warpBend' | 'warpH' | 'warpV'>) => void;
  onCancel: () => void;
  onApply: (patch: Pick<TextData, 'warp' | 'warpAxis' | 'warpBend' | 'warpH' | 'warpV'>) => void;
}

const WARP_ICONS: Record<TextWarpType, string> = {
  none: 'M3 12 H21',
  arc: 'M3 15 Q12 5 21 15',
  'arc-lower': 'M3 8 H21 M3 13 Q12 20 21 13',
  'arc-upper': 'M3 11 Q12 4 21 11 M3 16 H21',
  arch: 'M3 15 Q12 6 21 15 M3 18 Q12 10 21 18',
  bulge: 'M3 10 Q12 4 21 10 M3 14 Q12 20 21 14',
  'shell-lower': 'M5 8 H19 M3 14 Q12 21 21 14',
  'shell-upper': 'M3 10 Q12 3 21 10 M5 16 H19',
  flag: 'M3 12 Q7.5 6 12 12 T21 12',
  wave: 'M3 12 Q7.5 17 12 12 T21 12',
  fish: 'M3 8 Q10 4 17 12 L21 8 V16 L17 12 Q10 20 3 16 Z',
  rise: 'M3 17 C9 17, 15 7, 21 7',
  fisheye: 'M3 10 Q12 4 21 10 M3 14 Q12 20 21 14 M12 5 Q16 12 12 19',
  inflate: 'M4 8 Q12 3 20 8 Q23 12 20 16 Q12 21 4 16 Q1 12 4 8',
  squeeze: 'M3 6 Q12 11 21 6 M3 18 Q12 13 21 18',
  twist: 'M4 15 C8 6, 16 18, 20 9',
  custom: 'M3 14 C7 6, 11 20, 15 8 C18 16, 21 10, 21 10',
};

export const WarpTextModal: React.FC<WarpTextModalProps> = ({
  initial,
  onLivePreview,
  onCancel,
  onApply,
}) => {
  const initialRef = useRef(initial);
  const onLivePreviewRef = useRef(onLivePreview);
  onLivePreviewRef.current = onLivePreview;

  const [warp, setWarp] = useState<TextWarpType>(initial.warp ?? 'none');
  const [warpAxis, setWarpAxis] = useState<'horizontal' | 'vertical'>(initial.warpAxis ?? 'horizontal');
  const [warpBend, setWarpBend] = useState<number>(initial.warpBend ?? 50);
  const [warpH, setWarpH] = useState<number>(initial.warpH ?? 0);
  const [warpV, setWarpV] = useState<number>(initial.warpV ?? 0);
  const [previewEnabled, setPreviewEnabled] = useState<boolean>(true);
  const { windowRef, dragging, resetPosition, headerProps } = useDraggableDialog();
  const mountedRef = useRef(false);
  const previewRafRef = useRef<number | null>(null);

  useEffect(() => {
    if (!mountedRef.current) {
      mountedRef.current = true;
      return;
    }
    if (previewRafRef.current !== null) {
      window.cancelAnimationFrame(previewRafRef.current);
    }
    previewRafRef.current = window.requestAnimationFrame(() => {
      previewRafRef.current = null;
      if (previewEnabled) {
        onLivePreviewRef.current({ warp, warpAxis, warpBend, warpH, warpV });
      } else {
        const init = initialRef.current;
        onLivePreviewRef.current({
          warp: init.warp ?? 'none',
          warpAxis: init.warpAxis ?? 'horizontal',
          warpBend: init.warpBend ?? 50,
          warpH: init.warpH ?? 0,
          warpV: init.warpV ?? 0,
        });
      }
    });
    return () => {
      if (previewRafRef.current !== null) {
        window.cancelAnimationFrame(previewRafRef.current);
        previewRafRef.current = null;
      }
    };
  }, [warp, warpAxis, warpBend, warpH, warpV, previewEnabled]);

  const disabledSliders = warp === 'none' && warpH === 0 && warpV === 0;

  return (
    <div className="fixed inset-0 z-50 bg-transparent pointer-events-none flex items-center justify-end pr-6 p-4 select-none">
      <div
        ref={windowRef}
        className="pointer-events-auto bg-[#1e2026]/95 backdrop-blur-sm border border-[#454a57] rounded-lg shadow-2xl w-[332px] text-[12px] text-[#e5e7eb] overflow-hidden"
      >
        <div
          {...headerProps}
          className={`px-4 py-2.5 bg-[#252830] border-b border-[#323640] flex items-center justify-between ${
            dragging ? 'cursor-grabbing' : 'cursor-grab'
          }`}
        >
          <div className="flex items-center gap-2">
            <svg width="18" height="18" viewBox="0 0 24 24" className="text-[#38bdf8]" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d={WARP_ICONS[warp]} />
            </svg>
            <h3 className="font-semibold text-[13px] text-white">Warp Text</h3>
          </div>
          <div className="flex items-center gap-1.5">
            <DragGripIndicator onReset={resetPosition} />
            <button
              type="button"
              onClick={onCancel}
              className="text-[#9ca3af] hover:text-white text-sm px-1"
              title="Close"
            >
              ✕
            </button>
          </div>
        </div>

        <div className="p-4 space-y-3.5">
          {/* Style Select */}
          <div className="flex items-center justify-between gap-3">
            <span className="text-[#cbd5e1] w-20 shrink-0">Style:</span>
            <select
              value={warp}
              onChange={(e) => {
                const next = e.target.value as TextWarpType;
                setWarp(next);
                if (next !== 'none' && warpBend === 0) {
                  setWarpBend(50);
                }
              }}
              className="flex-1 bg-[#14161a] border border-[#323640] rounded px-2 py-1.5 text-[12px] text-white"
            >
              {TEXT_WARP_STYLES.map((st) => (
                <option key={st.id} value={st.id}>
                  {st.label}
                </option>
              ))}
            </select>
          </div>

          {/* Orientation Radio */}
          <div className="flex items-center gap-4 pl-[92px]">
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input
                type="radio"
                name="warpAxis"
                checked={warpAxis === 'horizontal'}
                onChange={() => setWarpAxis('horizontal')}
                disabled={warp === 'none'}
                className="accent-[#3b82f6]"
              />
              <span className={warp === 'none' ? 'text-[#6b7280]' : 'text-[#e5e7eb]'}>Horizontal</span>
            </label>
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input
                type="radio"
                name="warpAxis"
                checked={warpAxis === 'vertical'}
                onChange={() => setWarpAxis('vertical')}
                disabled={warp === 'none'}
                className="accent-[#3b82f6]"
              />
              <span className={warp === 'none' ? 'text-[#6b7280]' : 'text-[#e5e7eb]'}>Vertical</span>
            </label>
          </div>

          {/* Bend */}
          <div className="space-y-1 pt-1">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-[#9ca3af]">Bend:</span>
              <div className="flex items-center gap-1">
                <input
                  type="number"
                  min={-100}
                  max={100}
                  value={warpBend}
                  disabled={warp === 'none'}
                  onChange={(e) => setWarpBend(Math.max(-100, Math.min(100, Number(e.target.value) || 0)))}
                  className="w-14 bg-[#14161a] border border-[#323640] rounded px-1.5 py-0.5 text-right font-mono tabular-nums disabled:opacity-45"
                />
                <span className="text-[#6b7280]">%</span>
              </div>
            </div>
            <input
              type="range"
              min={-100}
              max={100}
              value={warpBend}
              disabled={warp === 'none'}
              onChange={(e) => setWarpBend(Number(e.target.value))}
              className="w-full accent-[#3b82f6] disabled:opacity-40"
            />
          </div>

          {/* Horizontal Distortion */}
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-[#9ca3af]">Horizontal Distortion:</span>
              <div className="flex items-center gap-1">
                <input
                  type="number"
                  min={-100}
                  max={100}
                  value={warpH}
                  disabled={disabledSliders}
                  onChange={(e) => setWarpH(Math.max(-100, Math.min(100, Number(e.target.value) || 0)))}
                  className="w-14 bg-[#14161a] border border-[#323640] rounded px-1.5 py-0.5 text-right font-mono tabular-nums disabled:opacity-45"
                />
                <span className="text-[#6b7280]">%</span>
              </div>
            </div>
            <input
              type="range"
              min={-100}
              max={100}
              value={warpH}
              disabled={disabledSliders}
              onChange={(e) => setWarpH(Number(e.target.value))}
              className="w-full accent-[#3b82f6] disabled:opacity-40"
            />
          </div>

          {/* Vertical Distortion */}
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-[#9ca3af]">Vertical Distortion:</span>
              <div className="flex items-center gap-1">
                <input
                  type="number"
                  min={-100}
                  max={100}
                  value={warpV}
                  disabled={disabledSliders}
                  onChange={(e) => setWarpV(Math.max(-100, Math.min(100, Number(e.target.value) || 0)))}
                  className="w-14 bg-[#14161a] border border-[#323640] rounded px-1.5 py-0.5 text-right font-mono tabular-nums disabled:opacity-45"
                />
                <span className="text-[#6b7280]">%</span>
              </div>
            </div>
            <input
              type="range"
              min={-100}
              max={100}
              value={warpV}
              disabled={disabledSliders}
              onChange={(e) => setWarpV(Number(e.target.value))}
              className="w-full accent-[#3b82f6] disabled:opacity-40"
            />
          </div>
        </div>

        <div className="px-4 py-2.5 bg-[#191b20] border-t border-[#2e323b] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <label className="flex items-center gap-1.5 text-[11px] text-[#e5e7eb] cursor-pointer" title="Show live warp directly on canvas text">
              <input
                type="checkbox"
                checked={previewEnabled}
                onChange={(e) => setPreviewEnabled(e.target.checked)}
                className="accent-[#3b82f6]"
              />
              <span>Preview</span>
            </label>
            <button
              type="button"
              onClick={() => {
                setWarp('none');
                setWarpAxis('horizontal');
                setWarpBend(50);
                setWarpH(0);
                setWarpV(0);
              }}
              className="px-2 py-1 rounded bg-[#272a33] hover:bg-[#323642] text-[#d1d5db] text-[11px]"
            >
              Reset
            </button>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onCancel}
              className="px-3 py-1 rounded bg-[#272a33] hover:bg-[#323642] text-[#e5e7eb]"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => onApply({ warp, warpAxis, warpBend, warpH, warpV })}
              className="px-3.5 py-1 rounded bg-[#2563eb] hover:bg-[#1d4ed8] text-white font-medium"
            >
              OK
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
