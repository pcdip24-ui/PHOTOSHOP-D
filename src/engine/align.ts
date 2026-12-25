import { getLayerBounds } from './compositor';
import { DocumentState, Layer } from './types';

export type AlignMode =
  | 'left'
  | 'center-h'
  | 'right'
  | 'top'
  | 'center-v'
  | 'bottom'
  | 'distribute-h'
  | 'distribute-v';

export type AlignReferenceMode = 'auto' | 'selection' | 'canvas';

export interface AlignResult {
  doc: DocumentState;
  changed: boolean;
  notice?: string;
}

function roundCoord(v: number): number {
  return Math.round(v * 100) / 100;
}

function isAlignableLayer(layer: Layer): boolean {
  if (!layer.visible || layer.locked || layer.lockedPosition) return false;
  if (layer.type === 'adjustment') return false;
  return true;
}

function isFullBleedBackground(
  bounds: { x: number; y: number; width: number; height: number },
  docWidth: number,
  docHeight: number
): boolean {
  return (
    bounds.x <= 1 &&
    bounds.y <= 1 &&
    bounds.width >= docWidth - 2 &&
    bounds.height >= docHeight - 2
  );
}

export function alignLayersInDocument(
  doc: DocumentState,
  mode: AlignMode,
  selectedLayerIds: string[] = [],
  referenceMode: AlignReferenceMode = 'auto'
): AlignResult {
  const candidateIdSet = new Set(
    selectedLayerIds.length > 0
      ? selectedLayerIds
      : doc.activeLayerId
      ? [doc.activeLayerId]
      : []
  );

  if (mode === 'distribute-h' || mode === 'distribute-v') {
    const selectedDistribute = doc.layers.filter(
      (l) => candidateIdSet.has(l.id) && l.type !== 'group' && isAlignableLayer(l)
    );

    let targets = selectedDistribute;
    if (targets.length < 3) {
      const allContent = doc.layers.filter((l) => {
        if (l.type === 'group' || !isAlignableLayer(l)) return false;
        const b = getLayerBounds(l, doc.width, doc.height);
        return !isFullBleedBackground(b, doc.width, doc.height);
      });
      targets = allContent.length >= 3
        ? allContent
        : doc.layers.filter((l) => l.type !== 'group' && isAlignableLayer(l));
    }

    if (targets.length < 3) {
      return {
        doc,
        changed: false,
        notice: 'Select 3 or more visible unlocked layers to distribute evenly',
      };
    }

    const entries = targets.map((layer) => {
      const bounds = getLayerBounds(layer, doc.width, doc.height);
      return {
        layer,
        bounds,
        centerX: bounds.x + bounds.width / 2,
        centerY: bounds.y + bounds.height / 2,
      };
    });

    const isHoriz = mode === 'distribute-h';
    entries.sort((a, b) => (isHoriz ? a.centerX - b.centerX : a.centerY - b.centerY));

    const firstCenter = isHoriz ? entries[0].centerX : entries[0].centerY;
    const lastCenter = isHoriz
      ? entries[entries.length - 1].centerX
      : entries[entries.length - 1].centerY;
    const span = lastCenter - firstCenter;
    const step = span / (entries.length - 1);

    const deltas = new Map<string, { dx: number; dy: number }>();
    entries.forEach((entry, idx) => {
      if (idx === 0 || idx === entries.length - 1) return;
      const targetCenter = firstCenter + idx * step;
      if (isHoriz) {
        deltas.set(entry.layer.id, { dx: targetCenter - entry.centerX, dy: 0 });
      } else {
        deltas.set(entry.layer.id, { dx: 0, dy: targetCenter - entry.centerY });
      }
    });

    const nextLayers = doc.layers.map((l) => {
      const delta = deltas.get(l.id);
      if (!delta || (Math.abs(delta.dx) < 1e-4 && Math.abs(delta.dy) < 1e-4)) return l;
      return {
        ...l,
        transform: {
          ...l.transform,
          x: roundCoord(l.transform.x + delta.dx),
          y: roundCoord(l.transform.y + delta.dy),
        },
      };
    });

    return {
      doc: { ...doc, layers: nextLayers },
      changed: true,
    };
  }

  let targets = doc.layers.filter((l) => candidateIdSet.has(l.id) && isAlignableLayer(l));
  if (targets.length === 0 && doc.activeLayerId) {
    const active = doc.layers.find((l) => l.id === doc.activeLayerId);
    if (active && !active.locked && !active.lockedPosition) {
      targets = [active];
    }
  }
  if (targets.length === 0) {
    return {
      doc,
      changed: false,
      notice: 'Unlock layer or select an unlocked layer to align',
    };
  }

  const targetBounds = targets.map((l) => ({
    id: l.id,
    bounds: getLayerBounds(l, doc.width, doc.height),
  }));

  const canvasRect = { x: 0, y: 0, width: doc.width, height: doc.height };
  let refRect = canvasRect;

  if (referenceMode === 'selection') {
    if (doc.selection?.bounds) {
      refRect = doc.selection.bounds;
    } else if (targetBounds.length >= 2) {
      refRect = computeUnionBounds(targetBounds.map((t) => t.bounds));
    }
  } else if (referenceMode === 'auto') {
    if (doc.selection?.bounds) {
      refRect = doc.selection.bounds;
    } else if (targetBounds.length >= 2) {
      refRect = computeUnionBounds(targetBounds.map((t) => t.bounds));
    }
  }

  const deltaMap = new Map<string, { dx: number; dy: number }>();
  for (const { id, bounds: b } of targetBounds) {
    let dx = 0;
    let dy = 0;
    if (mode === 'left') dx = refRect.x - b.x;
    else if (mode === 'center-h') dx = refRect.x + refRect.width / 2 - (b.x + b.width / 2);
    else if (mode === 'right') dx = refRect.x + refRect.width - (b.x + b.width);
    else if (mode === 'top') dy = refRect.y - b.y;
    else if (mode === 'center-v') dy = refRect.y + refRect.height / 2 - (b.y + b.height / 2);
    else if (mode === 'bottom') dy = refRect.y + refRect.height - (b.y + b.height);
    deltaMap.set(id, { dx, dy });
  }

  let changed = false;
  const nextLayers = doc.layers.map((l) => {
    const d = deltaMap.get(l.id);
    if (!d || (Math.abs(d.dx) < 1e-4 && Math.abs(d.dy) < 1e-4)) return l;
    changed = true;
    return {
      ...l,
      transform: {
        ...l.transform,
        x: roundCoord(l.transform.x + d.dx),
        y: roundCoord(l.transform.y + d.dy),
      },
    };
  });

  return {
    doc: changed ? { ...doc, layers: nextLayers } : doc,
    changed,
  };
}

function computeUnionBounds(
  rects: Array<{ x: number; y: number; width: number; height: number }>
): { x: number; y: number; width: number; height: number } {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const r of rects) {
    if (r.x < minX) minX = r.x;
    if (r.y < minY) minY = r.y;
    if (r.x + r.width > maxX) maxX = r.x + r.width;
    if (r.y + r.height > maxY) maxY = r.y + r.height;
  }
  return {
    x: minX,
    y: minY,
    width: Math.max(1, maxX - minX),
    height: Math.max(1, maxY - minY),
  };
}
