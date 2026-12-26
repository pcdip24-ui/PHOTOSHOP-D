import { Layer } from './types';

export type LayerDropPosition = 'above' | 'below' | 'into';

/**
 * Pure function to reorder layers in Adobe Photoshop layer stack order.
 * `layers` array is stored bottom-to-top (index 0 is the bottom-most / background layer).
 * The UI renders layers reversed (index 0 is topmost, bottom row is bottom-most).
 *
 * - `position === 'above'`: Visually placed ABOVE targetLayer in the UI (higher stacking order).
 * - `position === 'below'`: Visually placed BELOW targetLayer in the UI (lower stacking order, can become bottom-most).
 * - `position === 'into'`: Placed INSIDE target group layer (assigns parentId = targetLayer.id).
 */
export function reorderLayers(
  layers: Layer[],
  dragLayerIds: string[],
  targetLayerId: string,
  position: LayerDropPosition
): Layer[] {
  if (!dragLayerIds || dragLayerIds.length === 0 || !targetLayerId) {
    return layers;
  }
  if (dragLayerIds.includes(targetLayerId)) {
    return layers;
  }

  const dragIdSet = new Set(dragLayerIds);
  const targetLayer = layers.find((l) => l.id === targetLayerId);
  if (!targetLayer) {
    return layers;
  }

  // Preserve the relative order of moving layers as they appear in the original stack
  const movingLayers = layers.filter((l) => dragIdSet.has(l.id));
  if (movingLayers.length === 0) {
    return layers;
  }

  // Remove moving layers from the base stack
  const remaining = layers.filter((l) => !dragIdSet.has(l.id));
  const targetIdx = remaining.findIndex((l) => l.id === targetLayerId);
  if (targetIdx === -1) {
    return layers;
  }

  // Determine target group parent ID
  let targetParentId: string | null = null;
  let insertIdx = targetIdx;

  if (position === 'into') {
    if (targetLayer.type === 'group') {
      targetParentId = targetLayer.id;
      // In bottom-to-top array, group children are stored immediately above the group or within it
      insertIdx = targetIdx + 1;
    } else {
      // If dropped onto a non-group, default to placing above
      targetParentId = targetLayer.parentId ?? null;
      insertIdx = targetIdx + 1;
    }
  } else if (position === 'above') {
    // In UI (reversed), 'above' target means higher in visual stack, so AFTER target in bottom-to-top array
    targetParentId = targetLayer.parentId ?? null;
    insertIdx = targetIdx + 1;
  } else {
    // 'below' in UI means lower in visual stack, so BEFORE target in bottom-to-top array
    targetParentId = targetLayer.parentId ?? null;
    insertIdx = targetIdx;
  }

  // If moving layer was dropped at root level or into a group, update its parentId
  const preparedMovingLayers = movingLayers.map((l) => {
    // If dragging out of a group onto a root-level layer, reset parentId to null
    return {
      ...l,
      parentId: targetParentId,
    };
  });

  const nextLayers = [...remaining];
  nextLayers.splice(insertIdx, 0, ...preparedMovingLayers);
  return nextLayers;
}
