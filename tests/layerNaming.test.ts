import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getShapeBaseLabel,
  getToolAutoLayerBaseName,
  nextNumberedLayerName,
  resolveAutoUpdatedLayerName,
} from '../src/engine/layerNaming';

test('getShapeBaseLabel maps Photoshop shapes to readable layer names', () => {
  assert.equal(getShapeBaseLabel('shape-ellipse'), 'Round Shape');
  assert.equal(getShapeBaseLabel('shape-rect'), 'Square Shape');
  assert.equal(getShapeBaseLabel('shape-rounded'), 'Rounded Shape');
  assert.equal(getShapeBaseLabel('shape-polygon', { sides: 3 }), 'Triangle Shape');
  assert.equal(getShapeBaseLabel('shape-polygon', { sides: 6 }), 'Polygon Shape');
  assert.equal(getShapeBaseLabel('shape-line'), 'Line Shape');
  assert.equal(getShapeBaseLabel('shape-custom', { customName: '5-Point Star' }), '5-Point Star Shape');
  assert.equal(getShapeBaseLabel('shape-custom', { customName: 'Heart Shape' }), 'Heart Shape');
});

test('nextNumberedLayerName increments cleanly without collisions', () => {
  const existing = [{ name: 'Background' }, { name: 'Round Shape 1' }, { name: 'Round Shape 2' }];
  assert.equal(nextNumberedLayerName('Round Shape', existing), 'Round Shape 3');
  assert.equal(nextNumberedLayerName('Square Shape', existing), 'Square Shape 1');
});

test('resolveAutoUpdatedLayerName renames generic Layer N on paint/fill tools without overwriting custom or Background names', () => {
  const layers = [
    { id: 'bg', name: 'Background', type: 'pixel' as const },
    { id: 'l2', name: 'Layer 2', type: 'pixel' as const },
    { id: 'l3', name: 'Hero Portrait', type: 'pixel' as const },
  ];
  assert.equal(resolveAutoUpdatedLayerName(layers[0], 'brush', layers), null);
  assert.equal(resolveAutoUpdatedLayerName(layers[1], 'brush', layers), 'Brush Paint 1');
  assert.equal(resolveAutoUpdatedLayerName(layers[1], 'gradient', layers), 'Gradient Fill 1');
  assert.equal(resolveAutoUpdatedLayerName(layers[1], 'paint-bucket', layers), 'Paint Fill 1');
  assert.equal(resolveAutoUpdatedLayerName(layers[2], 'brush', layers), null);
  assert.equal(getToolAutoLayerBaseName('clone-stamp'), 'Clone Stamp');
});
