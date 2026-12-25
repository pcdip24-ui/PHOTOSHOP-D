import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Move, RotateCcw } from 'lucide-react';

function isInteractiveTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return Boolean(
    target.closest('button, input, select, textarea, a, label, [data-no-drag="true"]')
  );
}

/**
 * Lightweight, 60fps pointer-drag hook for centered floating modal windows.
 * Updates DOM transform directly during drag so sliders/canvases never re-render while moving.
 */
export function useDraggableDialog() {
  const windowRef = useRef<HTMLDivElement>(null);
  const offsetRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const dragStateRef = useRef<{
    startX: number;
    startY: number;
    baseX: number;
    baseY: number;
    minDx: number;
    maxDx: number;
    minDy: number;
    maxDy: number;
  } | null>(null);
  const [dragging, setDragging] = useState(false);

  const applyTransform = useCallback((x: number, y: number) => {
    offsetRef.current = { x, y };
    if (windowRef.current) {
      windowRef.current.style.transform = `translate3d(${x}px, ${y}px, 0)`;
    }
  }, []);

  const resetPosition = useCallback(() => {
    applyTransform(0, 0);
  }, [applyTransform]);

  const onHeaderPointerDown = useCallback((e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0 || isInteractiveTarget(e.target)) return;
    const el = windowRef.current;
    if (!el) return;
    e.preventDefault();

    const rect = el.getBoundingClientRect();
    const cur = offsetRef.current;
    // Clamp so at least 80px horizontally and the top 42px title bar stay inside the viewport
    const minDx = cur.x - (rect.right - 80);
    const maxDx = cur.x + (window.innerWidth - rect.left - 80);
    const minDy = cur.y - rect.top + 4;
    const maxDy = cur.y + (window.innerHeight - rect.top - 42);

    dragStateRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      baseX: cur.x,
      baseY: cur.y,
      minDx,
      maxDx,
      minDy,
      maxDy,
    };
    setDragging(true);
  }, []);

  useEffect(() => {
    if (!dragging) return;
    const handleMove = (e: PointerEvent) => {
      const st = dragStateRef.current;
      if (!st) return;
      const nx = Math.max(st.minDx, Math.min(st.maxDx, st.baseX + (e.clientX - st.startX)));
      const ny = Math.max(st.minDy, Math.min(st.maxDy, st.baseY + (e.clientY - st.startY)));
      applyTransform(Math.round(nx), Math.round(ny));
    };
    const handleUp = () => {
      dragStateRef.current = null;
      setDragging(false);
    };
    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);
    };
  }, [applyTransform, dragging]);

  return {
    windowRef,
    dragging,
    resetPosition,
    headerProps: {
      onPointerDown: onHeaderPointerDown,
      onDoubleClick: (e: React.MouseEvent<HTMLElement>) => {
        if (!isInteractiveTarget(e.target)) resetPosition();
      },
      title: 'Drag to move window (double-click to center)',
    },
  };
}

interface DraggableModalShellProps {
  children: (api: {
    windowRef: React.RefObject<HTMLDivElement | null>;
    dragging: boolean;
    resetPosition: () => void;
    headerProps: {
      onPointerDown: (e: React.PointerEvent<HTMLElement>) => void;
      onDoubleClick: (e: React.MouseEvent<HTMLElement>) => void;
      title: string;
    };
  }) => React.ReactNode;
  backdropClassName?: string;
}

export const DraggableModalShell: React.FC<DraggableModalShellProps> = ({
  children,
  backdropClassName = 'bg-transparent pointer-events-none',
}) => {
  const api = useDraggableDialog();
  return (
    <div className={`fixed inset-0 z-50 ${backdropClassName} flex items-center justify-center p-4`}>
      <div className="pointer-events-auto max-w-full max-h-full flex items-center justify-center">
        {children(api)}
      </div>
    </div>
  );
};

export const DragGripIndicator: React.FC<{ onReset?: () => void }> = ({ onReset }) => (
  <span className="inline-flex items-center gap-1 text-[#6b7280]" aria-hidden="true">
    <Move className="w-3 h-3 opacity-70" />
    {onReset && (
      <button
        type="button"
        data-no-drag="true"
        onClick={onReset}
        title="Center Window"
        className="p-0.5 rounded hover:bg-[#323642] hover:text-white transition-colors"
      >
        <RotateCcw className="w-3 h-3" />
      </button>
    )}
  </span>
);

interface FloatingPanelBoxProps {
  x: number;
  y: number;
  width: number;
  zIndex: number;
  onMove: (x: number, y: number) => void;
  onResizeWidth?: (w: number) => void;
  onFocus: () => void;
  children: (headerProps: {
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => void;
  }) => React.ReactNode;
}

/**
 * Freely movable, fixed-position floating window container for undocked Photoshop panels & toolbars.
 */
export const FloatingPanelBox: React.FC<FloatingPanelBoxProps> = ({
  x,
  y,
  width,
  zIndex,
  onMove,
  onResizeWidth,
  onFocus,
  children,
}) => {
  const boxRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef<{
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    boxW: number;
  } | null>(null);
  const resizingRef = useRef<{ startX: number; origW: number } | null>(null);

  const onHeaderPointerDown = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      if (e.button !== 0 || isInteractiveTarget(e.target)) return;
      e.preventDefault();
      onFocus();
      const rect = boxRef.current?.getBoundingClientRect();
      draggingRef.current = {
        startX: e.clientX,
        startY: e.clientY,
        origX: x,
        origY: y,
        boxW: rect?.width ?? width,
      };
      let lastX = x;
      let lastY = y;

      const onPointerMove = (ev: PointerEvent) => {
        const st = draggingRef.current;
        if (!st) return;
        const nx = Math.round(Math.max(8 - st.boxW + 90, Math.min(window.innerWidth - 90, st.origX + (ev.clientX - st.startX))));
        const ny = Math.round(Math.max(4, Math.min(window.innerHeight - 40, st.origY + (ev.clientY - st.startY))));
        lastX = nx;
        lastY = ny;
        if (boxRef.current) {
          boxRef.current.style.left = `${nx}px`;
          boxRef.current.style.top = `${ny}px`;
        }
      };
      const onPointerUp = () => {
        const hadDrag = Boolean(draggingRef.current);
        draggingRef.current = null;
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerUp);
        window.removeEventListener('pointercancel', onPointerUp);
        if (hadDrag && (lastX !== x || lastY !== y)) {
          onMove(lastX, lastY);
        }
      };
      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', onPointerUp);
      window.addEventListener('pointercancel', onPointerUp);
    },
    [onFocus, onMove, width, x, y]
  );

  const onResizePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!onResizeWidth || e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      onFocus();
      resizingRef.current = { startX: e.clientX, origW: width };
      let lastW = width;

      const onPointerMove = (ev: PointerEvent) => {
        const st = resizingRef.current;
        if (!st) return;
        const nextW = Math.round(Math.max(240, Math.min(480, st.origW + (ev.clientX - st.startX))));
        lastW = nextW;
        if (boxRef.current) {
          boxRef.current.style.width = `${nextW}px`;
        }
      };
      const onPointerUp = () => {
        const hadResize = Boolean(resizingRef.current);
        resizingRef.current = null;
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerUp);
        window.removeEventListener('pointercancel', onPointerUp);
        if (hadResize && lastW !== width) {
          onResizeWidth(lastW);
        }
      };
      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', onPointerUp);
      window.addEventListener('pointercancel', onPointerUp);
    },
    [onFocus, onResizeWidth, width]
  );

  useEffect(() => {
    const onResize = () => {
      const el = boxRef.current;
      if (!el) return;
      const clampedX = Math.round(Math.max(8 - width + 90, Math.min(window.innerWidth - 90, x)));
      const clampedY = Math.round(Math.max(4, Math.min(window.innerHeight - 48, y)));
      if (clampedX !== x || clampedY !== y) {
        onMove(clampedX, clampedY);
      }
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [onMove, width, x, y]);

  return (
    <div
      ref={boxRef}
      onMouseDown={onFocus}
      style={{ left: x, top: y, width, zIndex }}
      className="fixed bg-[#1e2025] border border-[#3a3f4b] rounded-md shadow-2xl overflow-hidden select-none flex flex-col max-h-[78vh]"
    >
      {children({ onPointerDown: onHeaderPointerDown })}
      {onResizeWidth && (
        <div
          onPointerDown={onResizePointerDown}
          title="Drag to resize panel width"
          className="absolute top-0 right-0 bottom-0 w-1.5 cursor-col-resize hover:bg-[#3b82f6]/70 transition-colors"
        />
      )}
    </div>
  );
};
