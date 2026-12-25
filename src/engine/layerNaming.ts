import { Layer, ShapeKind, ToolId } from './types';

export function nextNumberedLayerName(baseLabel: string, existingLayers: ReadonlyArray<{ name: string }>): string {
  const escaped = baseLabel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`^${escaped}\\s+(\\d+)$`, 'i');
  const maxNum = existingLayers.reduce((max, l) => {
    const m = l.name.trim().match(re);
    return m ? Math.max(max, Number(m[1])) : max;
  }, 0);
  return `${baseLabel} ${maxNum + 1}`;
}

export function getShapeBaseLabel(
  toolOrKind: ToolId | ShapeKind,
  opts?: { customName?: string; sides?: number }
): string {
  if (toolOrKind === 'shape-ellipse' || toolOrKind === 'ellipse') {
    return 'Round Shape';
  }
  if (toolOrKind === 'shape-rect' || toolOrKind === 'rectangle') {
    return 'Square Shape';
  }
  if (toolOrKind === 'shape-rounded' || toolOrKind === 'rounded-rect') {
    return 'Rounded Shape';
  }
  if (toolOrKind === 'shape-polygon' || toolOrKind === 'polygon') {
    return opts?.sides === 3 ? 'Triangle Shape' : 'Polygon Shape';
  }
  if (toolOrKind === 'shape-line' || toolOrKind === 'line') {
    return 'Line Shape';
  }
  if (toolOrKind === 'star') {
    return 'Star Shape';
  }
  if (toolOrKind === 'arrow') {
    return 'Arrow Shape';
  }
  if (toolOrKind === 'shape-custom' || toolOrKind === 'custom') {
    const raw = (opts?.customName ?? '').trim();
    if (!raw) return 'Custom Shape';
    return /shape$/i.test(raw) ? raw : `${raw} Shape`;
  }
  return 'Shape';
}

export function getToolAutoLayerBaseName(toolId: ToolId): string | null {
  switch (toolId) {
    case 'brush':
      return 'Brush Paint';
    case 'pencil':
      return 'Pencil Drawing';
    case 'color-replace':
      return 'Color Replace';
    case 'mixer-brush':
      return 'Mixer Brush';
    case 'gradient':
      return 'Gradient Fill';
    case 'paint-bucket':
      return 'Paint Fill';
    case 'clone-stamp':
      return 'Clone Stamp';
    case 'pattern-stamp':
      return 'Pattern Stamp';
    case 'spot-heal':
    case 'heal-brush':
    case 'patch':
    case 'content-aware-remove':
    case 'red-eye':
      return 'Retouch Layer';
    case 'blur-tool':
    case 'sharpen-tool':
    case 'smudge-tool':
      return 'Detail Layer';
    case 'dodge':
    case 'burn':
    case 'sponge':
      return 'Exposure Layer';
    case 'eraser':
    case 'bg-eraser':
    case 'magic-eraser':
      return 'Eraser Layer';
    default:
      return null;
  }
}

export function isGenericAutoLayerName(name: string): boolean {
  return /^Layer\s+\d+$/i.test(name.trim());
}

/**
 * When a user draws/paints onto an untouched generic `Layer N` (created via + New Layer),
 * returns an automatic descriptive layer name based on the tool being used (e.g. `Brush Paint 1`),
 * while never overriding `Background`, custom-renamed layers, or shape/text layers.
 */
export function resolveAutoUpdatedLayerName(
  layer: Pick<Layer, 'id' | 'name' | 'type'>,
  toolId: ToolId,
  existingLayers: ReadonlyArray<Pick<Layer, 'id' | 'name'>>
): string | null {
  if (layer.type !== 'pixel') return null;
  if (!isGenericAutoLayerName(layer.name)) return null;
  const base = getToolAutoLayerBaseName(toolId);
  if (!base) return null;
  return nextNumberedLayerName(
    base,
    existingLayers.filter((l) => l.id !== layer.id)
  );
}
