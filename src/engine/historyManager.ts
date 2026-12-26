import type { HistoryEntry, Layer, LayerStyles, PixelBuffer } from './types';

/**
 * Fast structural clone of LayerStyles — avoids slow JSON.parse(JSON.stringify(...))
 * which stalls main thread on documents with dozens/hundreds of layers.
 */
export function cloneStylesFast(styles: LayerStyles): LayerStyles {
  if (!styles) return {};
  const out: LayerStyles = {};
  if (styles.blendingOptions) {
    out.blendingOptions = {
      ...styles.blendingOptions,
      channels: { ...styles.blendingOptions.channels },
    };
  }
  if (styles.bevelEmboss) out.bevelEmboss = { ...styles.bevelEmboss };
  if (styles.stroke) out.stroke = { ...styles.stroke };
  if (styles.innerShadow) out.innerShadow = { ...styles.innerShadow };
  if (styles.innerGlow) out.innerGlow = { ...styles.innerGlow };
  if (styles.satin) out.satin = { ...styles.satin };
  if (styles.colorOverlay) out.colorOverlay = { ...styles.colorOverlay };
  if (styles.gradientOverlay) out.gradientOverlay = { ...styles.gradientOverlay };
  if (styles.patternOverlay) out.patternOverlay = { ...styles.patternOverlay };
  if (styles.outerGlow) out.outerGlow = { ...styles.outerGlow };
  if (styles.dropShadow) out.dropShadow = { ...styles.dropShadow };
  return out;
}

/**
 * Lightweight structural-sharing layer snapshot for History.
 * Shares immutable PixelBuffer references across unchanged history steps (O(1) RAM per layer)
 * and uses fast typed style cloning instead of JSON.parse/stringify.
 */
export function cloneLayersStructural(layers: Layer[]): Layer[] {
  const out = new Array<Layer>(layers.length);
  for (let i = 0; i < layers.length; i++) {
    const layer = layers[i];
    out[i] = {
      ...layer,
      transform: { ...layer.transform },
      vectorMask: layer.vectorMask ? layer.vectorMask.map((p) => ({ ...p })) : undefined,
      text: layer.text ? { ...layer.text } : undefined,
      shape: layer.shape
        ? {
            ...layer.shape,
            points: layer.shape.points ? layer.shape.points.map((p) => ({ ...p })) : undefined,
          }
        : undefined,
      adjustment: layer.adjustment
        ? {
            ...layer.adjustment,
            curvePoints: layer.adjustment.curvePoints?.map((p) => ({ ...p })),
          }
        : undefined,
      fill: layer.fill ? { ...layer.fill } : undefined,
      styles: cloneStylesFast(layer.styles),
    };
  }
  return out;
}

/**
 * Computes total unique ArrayBuffer bytes retained exclusively by history snapshots
 * (excluding buffers still referenced by live document layers).
 */
export function computeExclusiveHistoryBytes(
  liveLayers: Layer[],
  history: HistoryEntry[]
): number {
  const liveBuffers = new Set<ArrayBufferLike>();
  const markBuffers = (layers: Layer[], set: Set<ArrayBufferLike>) => {
    for (let i = 0; i < layers.length; i++) {
      const l = layers[i];
      if (l.pixels?.data?.buffer) set.add(l.pixels.data.buffer);
      if (l.mask?.data?.buffer) set.add(l.mask.data.buffer);
      if (l.smartSource?.pixels?.data?.buffer) set.add(l.smartSource.pixels.data.buffer);
    }
  };
  markBuffers(liveLayers, liveBuffers);

  const counted = new Set<ArrayBufferLike>();
  let bytes = 0;
  for (let h = 0; h < history.length; h++) {
    const layers = history[h].layers;
    for (let i = 0; i < layers.length; i++) {
      const l = layers[i];
      const bufs: Array<PixelBuffer | undefined> = [l.pixels, l.mask, l.smartSource?.pixels];
      for (const b of bufs) {
        if (!b?.data?.buffer) continue;
        const ab = b.data.buffer;
        if (liveBuffers.has(ab) || counted.has(ab)) continue;
        counted.add(ab);
        bytes += b.data.byteLength;
      }
    }
  }
  return bytes;
}

/**
 * Prunes oldest history entries automatically so history never exceeds either:
 *  - maxStates (user/profile state limit), OR
 *  - ramBudgetBytes (memory cap protecting 2GB-4GB RAM PCs from OOM crashes).
 * Always preserves at least 2 states (current + previous) so Undo always works.
 */
export function pruneHistoryToBudget(
  liveLayers: Layer[],
  history: HistoryEntry[],
  maxStates: number,
  ramBudgetBytes: number
): HistoryEntry[] {
  const safeMax = Math.max(2, Math.floor(maxStates));
  let pruned = history.length > safeMax ? history.slice(history.length - safeMax) : history;

  if (ramBudgetBytes > 0 && pruned.length > 2) {
    let exclusive = computeExclusiveHistoryBytes(liveLayers, pruned);
    while (exclusive > ramBudgetBytes && pruned.length > 2) {
      // Remove oldest snapshot so dead PixelBuffers can be garbage collected immediately
      pruned = pruned.slice(1);
      exclusive = computeExclusiveHistoryBytes(liveLayers, pruned);
    }
  }
  return pruned;
}

/**
 * Rapidly records a command-aware history snapshot with structural sharing
 * and automatic coalescing for repeated identical micro-edits (e.g. rapid nudges or slider drags).
 */
export function recordHistoryEntry(params: {
  liveLayers: Layer[];
  history: HistoryEntry[];
  historyIndex: number;
  label: string;
  activeLayerId: string | null;
  canvasWidth: number;
  canvasHeight: number;
  maxStates: number;
  ramBudgetBytes: number;
  now?: number;
  coalesceWindowMs?: number;
}): { history: HistoryEntry[]; historyIndex: number } {
  const {
    liveLayers,
    history,
    historyIndex,
    label,
    activeLayerId,
    canvasWidth,
    canvasHeight,
    maxStates,
    ramBudgetBytes,
  } = params;
  const now = params.now ?? Date.now();
  const coalesceMs = params.coalesceWindowMs ?? 350;

  const trimmed = history.slice(0, Math.max(0, historyIndex + 1));
  const last = trimmed[trimmed.length - 1];

  const entry: HistoryEntry = {
    id: `hist_${now}_${Math.random().toString(36).slice(2, 6)}`,
    label,
    timestamp: now,
    layers: cloneLayersStructural(liveLayers),
    activeLayerId,
    canvasWidth,
    canvasHeight,
  };

  // Coalesce burst micro-edits with the exact same label & active layer (e.g., rapid arrow nudges)
  const canCoalesce =
    Boolean(last) &&
    trimmed.length > 1 &&
    last.label === label &&
    last.activeLayerId === activeLayerId &&
    last.canvasWidth === canvasWidth &&
    last.canvasHeight === canvasHeight &&
    now - last.timestamp <= coalesceMs &&
    /^(Opacity|Fill Opacity|Blend|Nudge|Slider|Move|Edit Text|Layer Style)/i.test(label);

  const combined = canCoalesce ? [...trimmed.slice(0, -1), entry] : [...trimmed, entry];
  const nextHistory = pruneHistoryToBudget(liveLayers, combined, maxStates, ramBudgetBytes);
  return {
    history: nextHistory,
    historyIndex: nextHistory.length - 1,
  };
}
