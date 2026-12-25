import { Layer, LayerStyles } from './types';
import { hasActiveLayerStyles } from './layerStyles';

export type ArrowKey = 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown';

export interface NudgeDelta {
  dx: number;
  dy: number;
}

export function isArrowKey(key: string): key is ArrowKey {
  return key === 'ArrowLeft' || key === 'ArrowRight' || key === 'ArrowUp' || key === 'ArrowDown';
}

/**
 * Returns the pixel nudge vector for a keyboard arrow press.
 * Plain arrow = 1px step (fine positioning); Shift+Arrow = 10px step (fast positioning).
 */
export function computeNudgeDelta(key: string, shiftKey: boolean): NudgeDelta | null {
  if (!isArrowKey(key)) return null;
  const step = shiftKey ? 10 : 1;
  switch (key) {
    case 'ArrowLeft':
      return { dx: -step, dy: 0 };
    case 'ArrowRight':
      return { dx: step, dy: 0 };
    case 'ArrowUp':
      return { dx: 0, dy: -step };
    case 'ArrowDown':
      return { dx: 0, dy: step };
  }
}

export function accumulateNudgeDelta(
  current: NudgeDelta,
  delta: NudgeDelta
): NudgeDelta {
  return {
    dx: current.dx + delta.dx,
    dy: current.dy + delta.dy,
  };
}

export function computeLayerStylePadding(layer: Layer): number {
  const styles: LayerStyles = layer.styles ?? {};
  let pad = 24;

  if (styles.dropShadow?.enabled) {
    const d = styles.dropShadow.distance ?? 0;
    const b = styles.dropShadow.size ?? styles.dropShadow.blur ?? 0;
    const sp = styles.dropShadow.spread ?? 0;
    pad = Math.max(pad, Math.ceil(Math.abs(d) + b * 2 + sp + 12));
  }
  if (styles.outerGlow?.enabled) {
    const s = styles.outerGlow.size ?? styles.outerGlow.blur ?? 0;
    const sp = styles.outerGlow.spread ?? 0;
    pad = Math.max(pad, Math.ceil(s * 2 + sp + 12));
  }
  if (styles.stroke?.enabled) {
    const sz = styles.stroke.size ?? 0;
    pad = Math.max(pad, Math.ceil(sz + 10));
  }
  if (styles.bevelEmboss?.enabled) {
    const sz = styles.bevelEmboss.size ?? 0;
    const sf = styles.bevelEmboss.soften ?? 0;
    if (styles.bevelEmboss.style === 'outer-bevel' || styles.bevelEmboss.style === 'emboss') {
      pad = Math.max(pad, Math.ceil(sz * 2 + sf * 2 + 12));
    }
  }
  if (layer.type === 'text' && layer.text) {
    const t = layer.text;
    const outline = (t.outlineWidth ?? 0) * 2;
    const shBlur = (t.shadowBlur ?? 0) * 2;
    const shOff = Math.max(Math.abs(t.shadowOffsetX ?? 0), Math.abs(t.shadowOffsetY ?? 0));
    const fontPad = Math.ceil(Math.max(24, t.fontSize * 0.65));
    pad = Math.max(pad, Math.ceil(outline + shBlur + shOff + fontPad));
    if (t.warp && t.warp !== 'none') {
      pad = Math.max(pad, Math.ceil(t.fontSize * 1.6 + 48));
    } else if (Math.abs(t.warpH ?? 0) > 0.5 || Math.abs(t.warpV ?? 0) > 0.5) {
      pad = Math.max(pad, Math.ceil(t.fontSize * 1.2 + 32));
    }
  }
  if (layer.type === 'shape' && layer.shape) {
    pad = Math.max(pad, Math.ceil((layer.shape.strokeWidth ?? 0) * 2 + 16));
  }

  return pad;
}

/**
 * Determines whether a layer's cached offscreen canvas can be rendered in local
 * (untranslated) coordinates and simply blitted at (transform.x, transform.y).
 * This avoids re-rasterizing text/shapes and re-running expensive CPU layer styles
 * (drop shadows, bevels, glows, strokes) on every 1px nudge or drag frame.
 */
export function canUseTranslationInvariantCache(
  layer: Layer,
  options: {
    hasRasterMask: boolean;
    hasVectorMask: boolean;
    hasClipBase: boolean;
    needsUnderlying: boolean;
  }
): boolean {
  if (options.hasRasterMask || options.hasVectorMask || options.hasClipBase || options.needsUnderlying) {
    return false;
  }
  if (layer.type === 'fill' || layer.type === 'group' || layer.type === 'adjustment') {
    return false;
  }
  if (layer.type === 'text' && layer.text?.pathId) {
    return false;
  }
  if (layer.type === 'text' || layer.type === 'shape') {
    return true;
  }
  // Pixel / smart layers only benefit from the tight style cache when layer styles are active
  if ((layer.type === 'pixel' || layer.type === 'smart') && layer.pixels && hasActiveLayerStyles(layer.styles)) {
    return true;
  }
  return false;
}
